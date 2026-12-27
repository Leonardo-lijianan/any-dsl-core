import { parseDocument } from 'yaml';
import type { LoadedYamlBundle } from '../types/loader.js';

function parseYamlSource<T = unknown>(source: string): LoadedYamlBundle<T> {
  const doc = parseDocument(source);
  const value = doc.errors.length > 0 ? undefined : (doc.toJS() as T);
  return { source, doc, value };
}

export { parseYamlSource };
