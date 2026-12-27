import assert from 'node:assert/strict';
import test from 'node:test';
import { parseYamlSource } from '../dist/loader/yaml-source-loader.js';

test('returns no parsed value when the YAML source has syntax errors', () => {
  const bundle = parseYamlSource('layout: [');

  assert.ok(bundle.doc.errors.length > 0);
  assert.equal(bundle.value, undefined);
});

test('parses valid YAML source into a value', () => {
  const bundle = parseYamlSource('layout:\n  type: Page');

  assert.deepEqual(bundle.value, { layout: { type: 'Page' } });
  assert.equal(bundle.doc.errors.length, 0);
});
