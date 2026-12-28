import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const binPath = fileURLToPath(new URL('../bin/adc-init-lsp.mjs', import.meta.url));

async function workspace() {
  return mkdtemp(join(tmpdir(), 'adc-lsp-'));
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

function schemaPath(settings) {
  return Object.keys(settings['yaml.schemas']).find((key) =>
    key.endsWith('/assets/schemas/adc.schema.yaml'),
  );
}

test('adc-init-lsp writes schema mappings for VS Code and Zed', async () => {
  const directory = await workspace();
  try {
    await run(process.execPath, [binPath, directory]);
    const vscode = await readJson(join(directory, '.vscode', 'settings.json'));
    assert.equal(vscode['yaml.schemaStore.enable'], false);
    const vscodeSchemas = vscode['yaml.schemas'];
    assert.equal(Object.keys(vscodeSchemas).length, 2);
    const adcPath = schemaPath(vscode);
    assert.ok(adcPath);
    assert.deepEqual(vscodeSchemas[adcPath], ['**/*.adc.yaml']);
    const configPath = Object.keys(vscodeSchemas).find((key) =>
      key.endsWith('/assets/schemas/adc.config.schema.yaml'),
    );
    assert.ok(configPath);
    assert.deepEqual(vscodeSchemas[configPath], ['**/adc.config.yaml']);

    const zed = await readJson(join(directory, '.zed', 'settings.json'));
    const yaml = zed.lsp['yaml-language-server'].settings.yaml;
    assert.equal(yaml.schemaStore.enable, false);
    assert.equal(Object.keys(yaml.schemas).length, 2);
    assert.deepEqual(yaml.schemas[adcPath], ['**/*.adc.yaml']);
    assert.deepEqual(yaml.schemas[configPath], ['**/adc.config.yaml']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('adc-init-lsp replaces stale mappings, preserves unrelated settings, and is idempotent', async () => {
  const directory = await workspace();
  try {
    await mkdir(join(directory, '.vscode'));
    await mkdir(join(directory, '.zed'));
    await writeFile(
      join(directory, '.vscode', 'settings.json'),
      JSON.stringify({
        'editor.tabSize': 4,
        'yaml.schemaStore.enable': true,
        'yaml.schemas': {
          './custom.schema.json': ['**/custom.yaml'],
          './old/any-dsl-core/assets/schemas/adc.schema.yaml': ['**/*.adc.yaml'],
          './old/any-dsl-core/assets/schemas/adc.config.schema.yaml': ['**/adc.config.yaml'],
        },
      }),
    );
    await writeFile(
      join(directory, '.zed', 'settings.json'),
      JSON.stringify({
        theme: 'One Dark',
        lsp: {
          'yaml-language-server': {
            settings: {
              yaml: {
                schemaStore: { enable: true },
                schemas: {
                  './custom.schema.json': ['**/custom.yaml'],
                  'any-dsl-core/assets/schemas/adc.schema.yaml': ['**/*.adc.yaml'],
                  './old/any-dsl-core/assets/schemas/adc.config.schema.yaml': [
                    '**/adc.config.yaml',
                  ],
                },
              },
            },
          },
        },
      }),
    );

    await run(process.execPath, [binPath, directory]);
    const vscode = await readJson(join(directory, '.vscode', 'settings.json'));
    assert.equal(vscode['editor.tabSize'], 4);
    assert.equal(vscode['yaml.schemaStore.enable'], true);
    assert.deepEqual(vscode['yaml.schemas']['./custom.schema.json'], ['**/custom.yaml']);
    assert.equal(
      Object.hasOwn(
        vscode['yaml.schemas'],
        './old/any-dsl-core/assets/schemas/adc.schema.yaml',
      ),
      false,
    );
    assert.equal(Object.keys(vscode['yaml.schemas']).length, 3);

    const zed = await readJson(join(directory, '.zed', 'settings.json'));
    const yaml = zed.lsp['yaml-language-server'].settings.yaml;
    assert.equal(zed.theme, 'One Dark');
    assert.equal(yaml.schemaStore.enable, true);
    assert.deepEqual(yaml.schemas['./custom.schema.json'], ['**/custom.yaml']);
    assert.equal(
      Object.hasOwn(yaml.schemas, 'any-dsl-core/assets/schemas/adc.schema.yaml'),
      false,
    );
    assert.equal(Object.keys(yaml.schemas).length, 3);

    const vscodeBefore = await readFile(join(directory, '.vscode', 'settings.json'), 'utf8');
    const zedBefore = await readFile(join(directory, '.zed', 'settings.json'), 'utf8');
    await run(process.execPath, [binPath, directory]);
    assert.equal(await readFile(join(directory, '.vscode', 'settings.json'), 'utf8'), vscodeBefore);
    assert.equal(await readFile(join(directory, '.zed', 'settings.json'), 'utf8'), zedBefore);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('adc-init-lsp leaves both files untouched when either contains invalid JSON', async () => {
  const directory = await workspace();
  try {
    await mkdir(join(directory, '.vscode'));
    await mkdir(join(directory, '.zed'));
    const vscodePath = join(directory, '.vscode', 'settings.json');
    const zedPath = join(directory, '.zed', 'settings.json');
    await writeFile(vscodePath, '{ broken', 'utf8');
    await writeFile(zedPath, '{"keep": true}\n', 'utf8');

    await assert.rejects(run(process.execPath, [binPath, directory]), (error) => {
      assert.match(error.stderr, /Invalid JSON in .*settings\.json/);
      return true;
    });
    assert.equal(await readFile(vscodePath, 'utf8'), '{ broken');
    assert.equal(await readFile(zedPath, 'utf8'), '{"keep": true}\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
