import type { AnySchema, ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { adcSchemaSource, configSchemaSource, coreSpecSource } from './browser-assets.js';
import { validateDocuments } from './checker/document-validator.js';
import { AdcCoreError } from './core-error.js';
import { loadSpecGraph } from './loader/spec-graph-loader.js';
import { parseYamlSource } from './loader/yaml-source-loader.js';
import { isRecord } from './record.js';
import type {
  AdcBrowserRuntime,
  AdcBrowserRuntimeOptions,
  AdcBrowserSourceFile,
} from './types/browser-runtime.js';
import type { LoadedYamlBundle } from './types/loader.js';

const CORE_SPEC_FILE = '<bundled:adc:core>';

function compileSchema(source: string, label: string): ValidateFunction {
  const bundle = parseYamlSource<unknown>(source);
  if (bundle.doc.errors.length > 0) {
    throw new AdcCoreError(
      `Invalid bundled ${label}: ${bundle.doc.errors[0]?.message ?? 'unknown error'}`,
    );
  }
  if (!isRecord(bundle.value)) {
    throw new AdcCoreError(`Bundled ${label} must be a YAML object`);
  }

  try {
    return new Ajv2020({ allErrors: true, strict: false }).compile(bundle.value as AnySchema);
  } catch (cause) {
    throw new AdcCoreError(`Unable to compile bundled ${label}`, cause);
  }
}

function normalizeBrowserPath(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  const prefix = /^[A-Za-z]:\//.test(normalized)
    ? normalized.slice(0, 3)
    : normalized.startsWith('/')
      ? '/'
      : '';
  const parts = normalized.slice(prefix.length).split('/');
  const normalizedParts: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (normalizedParts.length > 0 && normalizedParts.at(-1) !== '..') normalizedParts.pop();
      else if (!prefix) normalizedParts.push(part);
      continue;
    }
    normalizedParts.push(part);
  }
  return `${prefix}${normalizedParts.join('/')}`;
}

function resolveBrowserPath(baseFileName: string, path: string): string {
  const normalizedPath = path.replaceAll('\\', '/');
  if (normalizedPath.startsWith('/') || /^[A-Za-z]:\//.test(normalizedPath)) {
    return normalizeBrowserPath(normalizedPath);
  }
  const normalizedBase = normalizeBrowserPath(baseFileName);
  const directory = normalizedBase.slice(0, normalizedBase.lastIndexOf('/') + 1);
  return normalizeBrowserPath(`${directory}${normalizedPath}`);
}

function createAdcBrowserRuntime(options: AdcBrowserRuntimeOptions): AdcBrowserRuntime {
  const validateAdc = compileSchema(adcSchemaSource, 'ADC schema');
  const validateConfig = compileSchema(configSchemaSource, 'ADC config schema');
  const configMappings: Record<string, string> = {};
  if (options.config) {
    const configBundle = parseYamlSource<unknown>(options.config.source);
    if (configBundle.doc.errors.length > 0) {
      throw new AdcCoreError(
        `Invalid YAML in ADC config ${options.config.fileName}: ${configBundle.doc.errors[0]?.message ?? 'unknown error'}`,
      );
    }
    if (!validateConfig(configBundle.value)) {
      const error = validateConfig.errors?.[0];
      throw new AdcCoreError(
        `ADC config does not match its schema: ${error?.instancePath || '/'} ${error?.message ?? ''}`,
      );
    }
    if (isRecord(configBundle.value) && isRecord(configBundle.value.mappings)) {
      for (const [id, fileName] of Object.entries(configBundle.value.mappings)) {
        if (typeof fileName === 'string') {
          configMappings[id] = resolveBrowserPath(options.config.fileName, fileName);
        }
      }
    }
  }

  const sources: AdcBrowserSourceFile[] = [
    { fileName: CORE_SPEC_FILE, source: coreSpecSource },
    ...options.specs,
  ];
  const sourceByFile = new Map<string, LoadedYamlBundle>();
  for (const sourceFile of sources) {
    const fileName = normalizeBrowserPath(sourceFile.fileName);
    if (sourceByFile.has(fileName)) {
      throw new AdcCoreError(`Duplicate browser spec source file: ${fileName}`);
    }
    sourceByFile.set(fileName, parseYamlSource(sourceFile.source));
  }
  const sourceFileNames = [...sourceByFile.keys()];
  const mappings = Object.fromEntries(
    Object.entries({ ...configMappings, ...(options.mappings ?? {}) }).map(([id, fileName]) => [
      id,
      normalizeBrowserPath(fileName),
    ]),
  );

  return {
    loadSpecs: (entryFileName) =>
      loadSpecGraph(normalizeBrowserPath(entryFileName), { mappings }, validateAdc, {
        load: async (fileName) => sourceByFile.get(fileName) ?? null,
        list: async () => sourceFileNames,
      }),
    validateDocuments: (documents, loaded, targetDocuments = documents) =>
      validateDocuments(documents, loaded, targetDocuments),
  };
}

export { createAdcBrowserRuntime };
