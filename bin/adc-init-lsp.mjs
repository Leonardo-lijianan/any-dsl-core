#!/usr/bin/env node
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const usage = `Usage: adc-init-lsp [workspace-dir]

Writes YAML language-server schema settings for *.adc.yaml and adc.config.yaml into:
  .vscode/settings.json
  .zed/settings.json

Existing settings are preserved; schema mappings for this package are added or replaced.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage);
  process.exit(0);
}
if (args.length > 1) {
  console.error(usage);
  process.exit(2);
}

const workspaceRoot = resolve(args[0] ?? process.cwd());
const workspaceInfo = await stat(workspaceRoot).catch(() => null);
if (!workspaceInfo?.isDirectory()) {
  console.error(`Workspace is not a directory: ${workspaceRoot}`);
  process.exit(2);
}

const schemaDirectory = join(packageRoot, 'assets', 'schemas');
const vscodePath = join(workspaceRoot, '.vscode', 'settings.json');
const zedPath = join(workspaceRoot, '.zed', 'settings.json');

function asRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return value;
}

function ensureRecord(parent, key, label) {
  if (parent[key] === undefined) parent[key] = {};
  return asRecord(parent[key], label);
}

function serialize(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function readJson(file) {
  const source = await readFile(file, 'utf8');
  try {
    return JSON.parse(source);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${file}: ${reason}`);
  }
}

async function readExisting(file) {
  try {
    return await readJson(file);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function schemaLocation(fileName) {
  const absolute = join(schemaDirectory, fileName);
  let path = relative(workspaceRoot, absolute).split(sep).join('/');
  if (!path.startsWith('.') && !path.startsWith('/') && !/^[A-Za-z]:\//.test(path)) {
    path = `./${path}`;
  }
  return path;
}

function mapSchemas(templateSchemas) {
  return Object.fromEntries(
    Object.entries(templateSchemas).map(([schemaFile, patterns]) => [
      schemaLocation(basename(schemaFile)),
      patterns,
    ]),
  );
}

const vscodeTemplate = asRecord(
  await readJson(join(packageRoot, 'lsp', '.vscode', 'settings.json')),
  'VS Code template',
);
const vscodeTemplateSchemas = asRecord(
  vscodeTemplate['yaml.schemas'],
  'VS Code template yaml.schemas',
);
const zedTemplate = asRecord(
  await readJson(join(packageRoot, 'lsp', '.zed', 'settings.json')),
  'Zed template',
);
const zedTemplateYaml = asRecord(
  asRecord(
    asRecord(
      asRecord(zedTemplate.lsp, 'Zed template lsp')['yaml-language-server'],
      'Zed template yaml-language-server',
    ).settings,
    'Zed template yaml-language-server settings',
  ).yaml,
  'Zed template yaml',
);
const zedTemplateSchemas = asRecord(zedTemplateYaml.schemas, 'Zed template yaml.schemas');

const managedSchemaFiles = new Set(
  [...Object.keys(vscodeTemplateSchemas), ...Object.keys(zedTemplateSchemas)].map((file) =>
    basename(file.replace(/\\/g, '/')),
  ),
);

function withoutManagedSchemas(schemas) {
  return Object.fromEntries(
    Object.entries(schemas).filter(([key]) => {
      const normalized = key.replace(/\\/g, '/');
      return !(
        managedSchemaFiles.has(basename(normalized)) && normalized.includes('any-dsl-core/')
      );
    }),
  );
}

function prepareVscode(existing) {
  const settings = existing === null ? {} : asRecord(existing, `${vscodePath}: settings`);
  const currentSchemas =
    settings['yaml.schemas'] === undefined
      ? {}
      : asRecord(settings['yaml.schemas'], `${vscodePath}: yaml.schemas`);
  settings['yaml.schemas'] = {
    ...withoutManagedSchemas(currentSchemas),
    ...mapSchemas(vscodeTemplateSchemas),
  };
  if (!Object.hasOwn(settings, 'yaml.schemaStore.enable')) {
    settings['yaml.schemaStore.enable'] = vscodeTemplate['yaml.schemaStore.enable'];
  }
  return serialize(settings);
}

function prepareZed(existing) {
  const settings = existing === null ? {} : asRecord(existing, `${zedPath}: settings`);
  const lsp = ensureRecord(settings, 'lsp', `${zedPath}: lsp`);
  const server = ensureRecord(lsp, 'yaml-language-server', `${zedPath}: lsp.yaml-language-server`);
  const serverSettings = ensureRecord(server, 'settings', `${zedPath}: lsp.settings`);
  const yaml = ensureRecord(serverSettings, 'yaml', `${zedPath}: lsp.settings.yaml`);
  const schemaStore = ensureRecord(
    yaml,
    'schemaStore',
    `${zedPath}: lsp.settings.yaml.schemaStore`,
  );
  const currentSchemas =
    yaml.schemas === undefined
      ? {}
      : asRecord(yaml.schemas, `${zedPath}: lsp.settings.yaml.schemas`);
  yaml.schemas = {
    ...withoutManagedSchemas(currentSchemas),
    ...mapSchemas(zedTemplateSchemas),
  };
  if (!Object.hasOwn(schemaStore, 'enable')) {
    schemaStore.enable = zedTemplateYaml.schemaStore.enable;
  }
  return serialize(settings);
}

try {
  const vscodeExisting = await readExisting(vscodePath);
  const zedExisting = await readExisting(zedPath);
  const outputs = [
    { path: vscodePath, content: prepareVscode(vscodeExisting) },
    { path: zedPath, content: prepareZed(zedExisting) },
  ];
  for (const output of outputs) {
    await mkdir(dirname(output.path), { recursive: true });
    await writeFile(output.path, output.content, 'utf8');
    console.log(`Updated ${relative(workspaceRoot, output.path)}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
