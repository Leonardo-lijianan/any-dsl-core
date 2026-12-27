import type { ErrorObject } from 'ajv';
import { isMap, isNode, isScalar } from 'yaml';
import type { YamlDocument } from '../types/aliases.js';

type ErrorParams = Record<string, unknown>;
type LocationMode = 'value' | 'key' | 'parent-end';
const stringify = JSON.stringify;

const ERROR_HINTS: Record<string, (params: ErrorParams) => string> = {
  additionalProperties: (params) => ` -> 多余属性: "${params.additionalProperty}"`,
  required: (params) => ` -> 缺失属性: "${params.missingProperty}"`,
  type: (params) => ` -> 期望类型: ${stringify(params.type)}`,
  enum: (params) => ` -> 允许值: ${stringify(params.allowedValues)}`,
  const: (params) => ` -> 期望值: ${stringify(params.allowedValue)}`,
  uniqueItems: (params) => ` -> 重复项位置: 第${params.i}个 和 第${params.j}个`,
  pattern: (params) => ` -> 需匹配正则: ${params.pattern}`,
  format: (params) => ` -> 期望格式: ${params.format}`,
  multipleOf: (params) => ` -> 必须是 ${params.multipleOf} 的倍数`,
  minimum: (params) => ` -> 需满足: ${params.comparison} ${params.limit}`,
  maximum: (params) => ` -> 需满足: ${params.comparison} ${params.limit}`,
  exclusiveMinimum: (params) => ` -> 需满足: ${params.comparison} ${params.limit}`,
  exclusiveMaximum: (params) => ` -> 需满足: ${params.comparison} ${params.limit}`,
  minLength: (params) => ` -> 长度限制: ${params.limit}`,
  maxLength: (params) => ` -> 长度限制: ${params.limit}`,
  minItems: (params) => ` -> 数组长度限制: ${params.limit}`,
  maxItems: (params) => ` -> 数组长度限制: ${params.limit}`,
  minProperties: (params) => ` -> 属性数量限制: ${params.limit}`,
  maxProperties: (params) => ` -> 属性数量限制: ${params.limit}`,
};

function getYamlPos(source: string, offset: number): { line: number; column: number } {
  if (offset < 0) return { line: 1, column: 1 };
  const before = source.slice(0, offset);
  const lines = before.split('\n');
  const line = lines.length;
  const column = (lines[lines.length - 1]?.length ?? 0) + 1;
  return { line, column };
}

function getYamlLine(source: string, offset: number): number {
  return getYamlPos(source, offset).line;
}

function escapePointerSegment(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

function pointerSegments(pointer: string): string[] {
  if (!pointer || pointer === '/') return [];
  return pointer
    .split('/')
    .slice(1)
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function pointerOf(err: ErrorObject): string {
  if (err.keyword === 'additionalProperties' && typeof err.params?.additionalProperty === 'string')
    return `${err.instancePath}/${escapePointerSegment(err.params.additionalProperty)}`;
  if (err.keyword === 'required' && typeof err.params?.missingProperty === 'string')
    return `${err.instancePath}/${escapePointerSegment(err.params.missingProperty)}`;
  return err.instancePath || '/';
}

function messageOf(err: ErrorObject): string {
  const hint = ERROR_HINTS[err.keyword];
  const suffix = hint
    ? hint(err.params ?? {})
    : Object.keys(err.params ?? {}).length > 0
      ? ` → ${JSON.stringify(err.params)}`
      : '';
  return `${err.message ?? err.keyword}${suffix}`;
}

function endPosition(source: string, node: unknown): { line: number; column: number } | undefined {
  if (!isNode(node) || node.range?.[1] == null) return undefined;
  let offset = node.range[1];
  while (offset > (node.range[0] ?? 0) && /\s/.test(source[offset - 1] ?? '')) offset--;
  return getYamlPos(source, offset);
}

function locatePosition(
  doc: YamlDocument,
  source: string,
  pointer: string,
  mode: LocationMode = 'value',
): { line: number; column: number } | undefined {
  const segments = pointerSegments(pointer);

  if (mode === 'key' && segments.length > 0) {
    const key = segments[segments.length - 1];
    const parent: unknown = doc.getIn(segments.slice(0, -1), true);
    if (isMap(parent)) {
      for (const item of parent.items) {
        const keyNode = item.key;
        if (isScalar(keyNode) && String(keyNode.value) === key && keyNode.range?.[0] != null) {
          return getYamlPos(source, keyNode.range[0]);
        }
      }
    }
  }

  if (mode === 'parent-end' && segments.length > 0) {
    for (let i = segments.length - 1; i >= 0; i--) {
      const parent: unknown = doc.getIn(segments.slice(0, i), true);
      const position = endPosition(source, parent);
      if (position) return position;
    }
  }

  const node: unknown = doc.getIn(segments, true);
  if (isNode(node) && node.range?.[0] != null) {
    return getYamlPos(source, node.range[0]);
  }

  // Missing node: fall back to the nearest real ancestor.
  for (let i = segments.length - 1; i > 0; i--) {
    const parent: unknown = doc.getIn(segments.slice(0, i), true);
    if (isNode(parent) && parent.range?.[0] != null) {
      return getYamlPos(source, parent.range[0]);
    }
  }
  const root: unknown = doc.contents;
  if (isNode(root) && root.range?.[0] != null) return getYamlPos(source, root.range[0]);
  return undefined;
}

function locateLine(
  doc: YamlDocument,
  source: string,
  pointer: string,
  atKey = false,
): number | '?' {
  return locatePosition(doc, source, pointer, atKey ? 'key' : 'value')?.line ?? '?';
}

export {
  escapePointerSegment,
  getYamlLine,
  getYamlPos,
  locateLine,
  locatePosition,
  messageOf,
  pointerOf,
};
