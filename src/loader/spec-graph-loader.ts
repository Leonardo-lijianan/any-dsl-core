import type { ValidateFunction } from 'ajv';
import { validateSpecReferences } from '../checker/spec-reference-validator.js';
import { AdcCoreError } from '../core-error.js';
import { ajvErrorsToIssues, createIssue, yamlSyntaxIssues } from '../diagnostics/issue.js';
import { isRecord } from '../record.js';
import type { AdcSchema } from '../types/generated.js';
import type { LoadedYamlBundle, LoadResult } from '../types/loader.js';

interface SpecFileSource {
  load(fileName: string): Promise<LoadedYamlBundle | null>;
  list(): Promise<string[]>;
}

interface SpecGraphOptions {
  mappings: Record<string, string>;
}

/**
 * Environment-neutral ADC spec import graph loader. Hosts supply only file
 * enumeration and reading; traversal, validation, and duplicate/cycle
 * diagnostics are shared by the Node and browser runtimes.
 */
async function loadSpecGraph(
  entryFile: string,
  options: SpecGraphOptions,
  validateAdc: ValidateFunction,
  source: SpecFileSource,
): Promise<LoadResult> {
  const result: LoadResult = { specs: new Map(), files: new Map(), issues: [] };
  const bundleCache = new Map<string, LoadedYamlBundle | null>();
  const loadedBundles = new Map<string, LoadedYamlBundle>();
  const visitingFiles = new Set<string>();
  let scanIndex: Map<string, string[]> | undefined;

  const read = async (file: string): Promise<LoadedYamlBundle | null> => {
    const cached = bundleCache.get(file);
    if (cached !== undefined) return cached;
    const bundle = await source.load(file);
    bundleCache.set(file, bundle);
    return bundle;
  };

  const getSpecId = (bundle: LoadedYamlBundle): string | undefined => {
    if (bundle.doc.errors.length > 0 || !isRecord(bundle.value)) return undefined;
    return typeof bundle.value.id === 'string' ? bundle.value.id : undefined;
  };

  const getScanIndex = async (): Promise<Map<string, string[]>> => {
    if (scanIndex) return scanIndex;
    scanIndex = new Map();
    for (const file of await source.list()) {
      const bundle = await read(file);
      if (!bundle) continue;
      const id = getSpecId(bundle);
      if (!id) continue;
      const files = scanIndex.get(id) ?? [];
      if (!files.includes(file)) files.push(file);
      scanIndex.set(id, files);
    }
    return scanIndex;
  };

  const resolveImportId = async (
    importId: string,
  ): Promise<
    | { file: string }
    | { code: 'import-not-found'; message: string }
    | { code: 'duplicate-spec-id'; message: string }
  > => {
    const loadedFile = result.files.get(importId);
    if (loadedFile) return { file: loadedFile };

    const scannedFiles = (await getScanIndex()).get(importId) ?? [];
    const mappingFile = options.mappings[importId];
    const candidates = [...scannedFiles];
    if (mappingFile) {
      if (!scannedFiles.includes(mappingFile)) candidates.push(mappingFile);
      if (!(await read(mappingFile))) {
        return {
          code: 'import-not-found',
          message: `Mapped spec file does not exist: ${mappingFile}`,
        };
      }
    }
    if (candidates.length === 0) {
      return { code: 'import-not-found', message: `Unable to resolve import "${importId}"` };
    }
    if (candidates.length > 1) {
      return {
        code: 'duplicate-spec-id',
        message: `Spec id "${importId}" is declared by multiple files: ${candidates.join(', ')}`,
      };
    }
    return { file: candidates[0] as string };
  };

  const visit = async (file: string, expectedId?: string): Promise<void> => {
    if (visitingFiles.has(file)) {
      // Callers report cycles at the importing edge, where the pointer is known.
      return;
    }
    const bundle = await read(file);
    if (!bundle) {
      if (expectedId !== undefined) {
        result.issues.push(
          createIssue('import-not-found', `Mapped spec file does not exist: ${file}`, '/id'),
        );
      }
      return;
    }
    if (bundle.doc.errors.length > 0) {
      result.issues.push(...yamlSyntaxIssues(bundle, file));
      return;
    }
    if (!validateAdc(bundle.value)) {
      result.issues.push(...ajvErrorsToIssues(validateAdc.errors ?? [], bundle, file));
      return;
    }

    const spec = bundle.value as AdcSchema;
    if (expectedId !== undefined && spec.id !== expectedId) {
      result.issues.push(
        createIssue(
          'spec-id-mismatch',
          `Import "${expectedId}" resolved to a spec that declares id "${spec.id}"`,
          '/id',
          { file, bundle },
        ),
      );
      return;
    }
    const previousFile = result.files.get(spec.id);
    if (previousFile && previousFile !== file) {
      result.issues.push(
        createIssue(
          'duplicate-spec-id',
          `Spec id "${spec.id}" is already registered by ${previousFile}`,
          '/id',
          { file, bundle },
        ),
      );
      return;
    }
    if (result.specs.has(spec.id)) return;

    result.specs.set(spec.id, spec);
    result.files.set(spec.id, file);
    loadedBundles.set(spec.id, bundle);
    visitingFiles.add(file);

    for (const [index, importId] of (spec.imports ?? []).entries()) {
      const resolved = await resolveImportId(importId);
      if ('code' in resolved) {
        result.issues.push(
          createIssue(resolved.code, resolved.message, `/imports/${index}`, { file, bundle }),
        );
        continue;
      }
      if (visitingFiles.has(resolved.file)) {
        result.issues.push(
          createIssue(
            'import-cycle',
            `Import cycle detected through "${importId}"`,
            `/imports/${index}`,
            {
              file,
              bundle,
            },
          ),
        );
        continue;
      }
      await visit(resolved.file, importId);
    }

    visitingFiles.delete(file);
  };

  const entry = await read(entryFile);
  if (!entry) throw new AdcCoreError(`Spec file does not exist: ${entryFile}`);
  await visit(entryFile);
  result.issues.push(...validateSpecReferences(result.specs, result.files, loadedBundles));
  return result;
}

export type { SpecFileSource, SpecGraphOptions };
export { loadSpecGraph };
