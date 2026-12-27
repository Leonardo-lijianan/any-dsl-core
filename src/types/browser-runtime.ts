import type { Issue } from './issue.js';
import type { LoadResult, ValidationDocument } from './loader.js';

interface AdcBrowserSourceFile {
  fileName: string;
  source: string;
}

interface AdcBrowserRuntimeOptions {
  specs: readonly AdcBrowserSourceFile[];
  config?: AdcBrowserSourceFile;
  mappings?: Record<string, string>;
}

interface AdcBrowserRuntime {
  loadSpecs(entryFileName: string): Promise<LoadResult>;
  validateDocuments(
    documents: ValidationDocument[],
    loaded: LoadResult,
    targetDocuments?: ValidationDocument[],
  ): Issue[];
}

export type { AdcBrowserRuntime, AdcBrowserRuntimeOptions, AdcBrowserSourceFile };
