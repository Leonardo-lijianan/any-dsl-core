import { dirname, resolve } from 'node:path';
import type { ValidateFunction } from 'ajv';
import { AdcCoreError } from '../core-error.js';
import type { LoadedYamlBundle, LoadResult } from '../types/loader.js';
import { loadSpecGraph } from './spec-graph-loader.js';
import { listYamlFiles, loadYamlFile } from './yaml-file-loader.js';

async function listAdcSpecFiles(directory: string): Promise<string[]> {
  return listYamlFiles(directory, /\.adc\.yaml$/);
}

async function loadSpecFile(filePath: string): Promise<LoadedYamlBundle | null> {
  try {
    return await loadYamlFile(filePath);
  } catch (error) {
    const cause = error instanceof AdcCoreError ? error.cause : undefined;
    if ((cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null;
    throw error;
  }
}

async function loadSpecs(
  entryPath: string,
  options: { mappings: Record<string, string>; specDirs: string[] },
  validateAdc: ValidateFunction,
): Promise<LoadResult> {
  const source = {
    load: loadSpecFile,
    list: async (): Promise<string[]> => {
      const files: string[] = [];
      for (const directory of options.specDirs) {
        files.push(...(await listAdcSpecFiles(directory)));
      }
      return [...new Set(files)].sort();
    },
  };
  return loadSpecGraph(entryPath, options, validateAdc, source);
}

function configDirectory(path: string): string {
  return dirname(resolve(path));
}

export { configDirectory, loadSpecs };
