import type { ErrorObject } from 'ajv';
import type { Issue } from '../types/issue.js';
import type { LoadedYamlBundle } from '../types/loader.js';
import { getYamlPos, locatePosition, messageOf, pointerOf } from './yaml-source-location.js';

function ajvErrorsToIssues(errors: ErrorObject[], bundle: LoadedYamlBundle, file: string): Issue[] {
  return errors.map((error) => {
    const pointer = pointerOf(error);
    const position = locatePosition(
      bundle.doc,
      bundle.source,
      pointer,
      error.keyword === 'required'
        ? 'parent-end'
        : error.keyword === 'additionalProperties'
          ? 'key'
          : 'value',
    );
    return {
      severity: 'error',
      code: `schema-${error.keyword}`,
      message: messageOf(error),
      pointer,
      source: {
        file,
        ...(position ?? {}),
      },
    };
  });
}

function createIssue(
  code: string,
  message: string,
  pointer: string,
  source?: {
    file?: string | undefined;
    bundle?: LoadedYamlBundle | undefined;
  },
  severity: Issue['severity'] = 'error',
): Issue {
  const issueSource: Issue['source'] = source?.file ? { file: source.file } : undefined;
  if (issueSource && source?.bundle) {
    const position = locatePosition(
      source.bundle.doc,
      source.bundle.source,
      pointer,
      code === 'required' || code === 'schema-required'
        ? 'parent-end'
        : code === 'additional-property' || code === 'schema-additionalProperties'
          ? 'key'
          : 'value',
    );
    if (position) Object.assign(issueSource, position);
  }

  return {
    severity,
    code,
    message,
    pointer,
    ...(issueSource ? { source: issueSource } : {}),
  };
}

function yamlSyntaxIssues(bundle: LoadedYamlBundle, file: string): Issue[] {
  return bundle.doc.errors.map((error) => {
    const offset = error.pos?.[0] ?? 0;
    const position = getYamlPos(bundle.source, offset);
    return {
      severity: 'error',
      code: 'yaml-syntax',
      message: error.message,
      source: {
        file,
        line: position.line,
        column: position.column,
      },
    };
  });
}

export { ajvErrorsToIssues, createIssue, yamlSyntaxIssues };
