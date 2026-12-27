import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAdcRuntime, loadedDocument } from 'any-dsl-core';
import { createAdcBrowserRuntime, parseYamlSource } from 'any-dsl-core/browser';

const specs = {
  'key-pattern.adc.yaml': `adc-version: "0.1"
id: test:key-pattern
version: "1.0.0"
root:
  type: map
  keyPattern: "^[a-z]+$"
  of: { type: string }
`,
  'bad-pattern.adc.yaml': `adc-version: "0.1"
id: test:bad-pattern
version: "1.0.0"
root:
  type: map
  keyPattern: "["
  of: { type: string }
`,
  'unresolved-ref.adc.yaml': `adc-version: "0.1"
id: test:unresolved-ref
version: "1.0.0"
root: { type: ref, ref: Missing }
`,
};

async function runtimes() {
  const directory = await mkdtemp(join(tmpdir(), 'adc-key-pattern-'));
  for (const [fileName, source] of Object.entries(specs)) {
    await writeFile(join(directory, fileName), source, 'utf8');
  }
  return {
    directory,
    node: await createAdcRuntime({ rootDir: directory, specDirs: ['.'] }),
    browser: createAdcBrowserRuntime({
      specs: Object.entries(specs).map(([fileName, source]) => ({ fileName, source })),
    }),
  };
}

function signatures(issues) {
  return issues.map(({ code, pointer, severity }) => ({ code, pointer, severity }));
}

test('enforces map keyPattern while validating documents in Node and the browser', async () => {
  const { directory, node, browser } = await runtimes();
  try {
    const [nodeLoaded, browserLoaded] = await Promise.all([
      node.loadSpecs('key-pattern.adc.yaml'),
      browser.loadSpecs('key-pattern.adc.yaml'),
    ]);
    const source = 'good: one\nBad: two\n';
    const nodeIssues = node.validateDocuments(
      [loadedDocument('test:key-pattern', parseYamlSource(source), 'instance.adc.yaml')],
      nodeLoaded,
    );
    const browserIssues = browser.validateDocuments(
      [loadedDocument('test:key-pattern', parseYamlSource(source), 'instance.adc.yaml')],
      browserLoaded,
    );
    assert.deepEqual(signatures(nodeIssues), [
      { code: 'key-pattern-mismatch', pointer: '/Bad', severity: 'error' },
    ]);
    assert.deepEqual(signatures(browserIssues), signatures(nodeIssues));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('rejects an invalid keyPattern while loading a spec in both runtimes', async () => {
  const { directory, node, browser } = await runtimes();
  try {
    const [nodeLoaded, browserLoaded] = await Promise.all([
      node.loadSpecs('bad-pattern.adc.yaml'),
      browser.loadSpecs('bad-pattern.adc.yaml'),
    ]);
    assert.deepEqual(signatures(nodeLoaded.issues), [
      { code: 'invalid-pattern', pointer: '/root/keyPattern', severity: 'error' },
    ]);
    assert.deepEqual(signatures(browserLoaded.issues), signatures(nodeLoaded.issues));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('rejects unresolved local type references while loading a spec', async () => {
  const { directory, node, browser } = await runtimes();
  try {
    const [nodeLoaded, browserLoaded] = await Promise.all([
      node.loadSpecs('unresolved-ref.adc.yaml'),
      browser.loadSpecs('unresolved-ref.adc.yaml'),
    ]);
    const issue = nodeLoaded.issues.find((candidate) => candidate.code === 'unresolved-type-ref');
    assert.ok(issue);
    assert.equal(issue.pointer, '/root/ref');
    assert.match(issue.message, /Missing/);
    assert.deepEqual(signatures(browserLoaded.issues), signatures(nodeLoaded.issues));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
