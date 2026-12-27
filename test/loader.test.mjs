import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AdcCoreError, createAdcRuntime, loadedDocument } from 'any-dsl-core';
import { createAdcBrowserRuntime } from 'any-dsl-core/browser';

const VERSION = 'version: "1.0.0"';
const dynamicRoot = 'root: { type: dynamic }';

function adcSpec(id, lines = []) {
  return [`adc-version: "0.1"`, `id: ${id}`, VERSION, ...lines, dynamicRoot].join('\n');
}

const baseSpec = `adc-version: "0.1"
id: test:base
version: "1.0.0"
root:
  type: object
  fields:
    name: { type: string, required: true }
    count: { type: number, required: true }
  additionalProperties: false
`;

const files = {
  'base.adc.yaml': baseSpec,
  'entry-base.adc.yaml': `adc-version: "0.1"
id: test:entry-base
version: "1.0.0"
imports: [test:base]
root: { type: dynamic }
`,
  'cycle-a.adc.yaml': `adc-version: "0.1"
id: test:cycle-a
version: "1.0.0"
imports: [test:cycle-b]
root: { type: dynamic }
`,
  'cycle-b.adc.yaml': `adc-version: "0.1"
id: test:cycle-b
version: "1.0.0"
imports: [test:cycle-a]
root: { type: dynamic }
`,
  'entry-cycle.adc.yaml': adcSpec('test:entry-cycle', ['imports: [test:cycle-a]']),
  'dup-1.adc.yaml': adcSpec('test:dup'),
  'dup-2.adc.yaml': adcSpec('test:dup'),
  'entry-dup.adc.yaml': adcSpec('test:entry-dup', ['imports: [test:dup]']),
  'other.adc.yaml': adcSpec('test:other'),
  'entry-missing.adc.yaml': adcSpec('test:entry-missing', ['imports: [test:missing]']),
  'entry-alias.adc.yaml': adcSpec('test:entry-alias', ['imports: [test:alias]']),
  'entry-mapped-missing.adc.yaml': adcSpec('test:entry-mapped-missing', [
    'imports: [test:mapped-missing]',
  ]),
  'invalid-yaml.adc.yaml': 'id: [broken',
  'entry-broken.adc.yaml': adcSpec('test:entry-broken', ['imports: [test:broken]']),
  'invalid-schema.adc.yaml': `adc-version: "0.1"
id: test:invalid-schema
version: "1.0.0"
unexpected: true
`,
  'no-props.adc.yaml': adcSpec('test:no-props', ['imports: [test:entry-base]']),
};

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'adc-loader-'));
  for (const [name, source] of Object.entries(files)) {
    await writeFile(join(directory, name), source, 'utf8');
  }
  return directory;
}

function basename(file) {
  return file?.replaceAll('\\', '/').split('/').at(-1);
}

function signature(issue) {
  return {
    code: issue.code,
    severity: issue.severity,
    pointer: issue.pointer,
    file: basename(issue.source?.file),
    line: issue.source?.line,
    column: issue.source?.column,
  };
}

async function runtimes(directory, mappings = {}) {
  const node = await createAdcRuntime({ rootDir: directory, specDirs: ['.'], mappings });
  const specs = await Promise.all(
    Object.keys(files).map(async (fileName) => ({
      fileName,
      source: await readFile(join(directory, fileName), 'utf8'),
    })),
  );
  const browser = createAdcBrowserRuntime({ specs, mappings });
  return { node, browser };
}

gridTest();

function gridTest() {
  test('loads the same import graph and reports parity for cycles, duplicates, missing and mismatches', async () => {
    const directory = await fixture();
    try {
      const { node, browser } = await runtimes(directory, {
        'test:alias': 'other.adc.yaml',
        'test:broken': 'invalid-yaml.adc.yaml',
      });
      const scenarios = [
        ['entry-base.adc.yaml', ['test:entry-base', 'test:base'], []],
        [
          'entry-cycle.adc.yaml',
          ['test:entry-cycle', 'test:cycle-a', 'test:cycle-b'],
          ['import-cycle'],
        ],
        ['entry-dup.adc.yaml', ['test:entry-dup'], ['duplicate-spec-id']],
        ['entry-missing.adc.yaml', ['test:entry-missing'], ['import-not-found']],
        ['entry-alias.adc.yaml', ['test:entry-alias'], ['spec-id-mismatch']],
        ['entry-mapped-missing.adc.yaml', ['test:entry-mapped-missing'], ['import-not-found']],
        ['entry-broken.adc.yaml', ['test:entry-broken'], ['yaml-syntax']],
        ['invalid-schema.adc.yaml', [], ['schema-additionalProperties', 'schema-required']],
      ];

      for (const [entry, expectedIds, expectedCodes] of scenarios) {
        const [nodeLoaded, browserLoaded] = await Promise.all([
          node.loadSpecs(entry),
          browser.loadSpecs(entry),
        ]);
        assert.deepEqual([...nodeLoaded.specs.keys()].sort(), [...expectedIds].sort(), entry);
        assert.deepEqual([...browserLoaded.specs.keys()].sort(), [...expectedIds].sort(), entry);
        assert.deepEqual(
          nodeLoaded.issues.map((issue) => issue.code).sort(),
          expectedCodes.slice().sort(),
          `${entry} node issue codes`,
        );
        assert.deepEqual(
          browserLoaded.issues.map((issue) => issue.code).sort(),
          expectedCodes.slice().sort(),
          `${entry} browser issue codes`,
        );
        assert.deepEqual(
          nodeLoaded.issues.map(signature),
          browserLoaded.issues.map(signature),
          `${entry} issue locations`,
        );
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('reports import issues at the importing location with source coordinates', async () => {
    const directory = await fixture();
    try {
      const { node, browser } = await runtimes(directory, {
        'test:alias': 'other.adc.yaml',
        'test:mapped-missing': 'missing.adc.yaml',
        'test:broken': 'invalid-yaml.adc.yaml',
      });
      for (const runtime of [node, browser]) {
        const cycle = await runtime.loadSpecs('entry-cycle.adc.yaml');
        assert.equal(cycle.issues[0]?.pointer, '/imports/0');
        assert.equal(cycle.issues[0]?.source?.line, 4);

        const missing = await runtime.loadSpecs('entry-missing.adc.yaml');
        assert.match(missing.issues[0]?.message ?? '', /test:missing/);
        assert.equal(missing.issues[0]?.pointer, '/imports/0');

        const alias = await runtime.loadSpecs('entry-alias.adc.yaml');
        assert.equal(alias.issues[0]?.code, 'spec-id-mismatch');
        assert.equal(alias.issues[0]?.pointer, '/id');

        const broken = await runtime.loadSpecs('entry-broken.adc.yaml');
        assert.equal(broken.issues[0]?.code, 'yaml-syntax');
        assert.ok((broken.issues[0]?.source?.line ?? 0) >= 1);
        assert.ok((broken.issues[0]?.source?.column ?? 0) >= 1);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rejects a missing entry file with AdcCoreError in both runtimes', async () => {
    const directory = await fixture();
    try {
      const { node, browser } = await runtimes(directory);
      await assert.rejects(node.loadSpecs('no-such-file.adc.yaml'), (error) => {
        return error instanceof AdcCoreError && /Spec file does not exist/.test(error.message);
      });
      await assert.rejects(browser.loadSpecs('no-such-file.adc.yaml'), (error) => {
        return error instanceof AdcCoreError && /Spec file does not exist/.test(error.message);
      });
      let message = '';
      try {
        await node.loadSpecs('no-such-file.adc.yaml');
      } catch (error) {
        message = error.message;
      }
      assert.match(message, /no-such-file\.adc\.yaml/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}

test('validates documents with schema issue locations in Node and browser runtimes', async () => {
  const directory = await fixture();
  try {
    const { node, browser } = await runtimes(directory);
    const bundleSource = `name: ok
count: nope
extra/key~field: true
`;
    const [nodeLoaded, browserLoaded] = await Promise.all([
      node.loadSpecs('base.adc.yaml'),
      browser.loadSpecs('base.adc.yaml'),
    ]);
    assert.deepEqual([...nodeLoaded.specs.keys()], ['test:base']);
    assert.deepEqual([...browserLoaded.specs.keys()], ['test:base']);
    const { parseYamlSource } = await import('any-dsl-core/browser');
    const nodeDocument = loadedDocument(
      'test:base',
      parseYamlSource(bundleSource),
      'instance.adc.yaml',
    );
    const browserDocument = loadedDocument(
      'test:base',
      parseYamlSource(bundleSource),
      'instance.adc.yaml',
    );
    const nodeIssues = node.validateDocuments([nodeDocument], nodeLoaded);
    const browserIssues = browser.validateDocuments([browserDocument], browserLoaded);
    assert.deepEqual(nodeIssues.map(signature), browserIssues.map(signature));
    const typeIssue = nodeIssues.find((issue) => issue.code === 'type-mismatch');
    assert.ok(typeIssue);
    assert.equal(typeIssue.pointer, '/count');
    assert.deepEqual(typeIssue.source, { file: 'instance.adc.yaml', line: 2, column: 8 });
    const extraIssue = nodeIssues.find((issue) => issue.code === 'additional-property');
    assert.ok(extraIssue);
    assert.equal(extraIssue.pointer, '/extra~1key~0field');
    assert.deepEqual(extraIssue.source, { file: 'instance.adc.yaml', line: 3, column: 1 });

    const missingSource = 'count: 1\n';
    const missingBundle = parseYamlSource(missingSource);
    const missingIssues = node.validateDocuments(
      [loadedDocument('test:base', missingBundle, 'missing.adc.yaml')],
      nodeLoaded,
    );
    const requiredIssue = missingIssues.find((issue) => issue.code === 'required');
    assert.ok(requiredIssue);
    assert.equal(requiredIssue.pointer, '/name');
    assert.deepEqual(requiredIssue.source, {
      file: 'missing.adc.yaml',
      line: 1,
      column: 9,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('reports spec-not-found issues with located source for unknown spec ids', async () => {
  const directory = await fixture();
  try {
    const { node, browser } = await runtimes(directory);
    const { parseYamlSource } = await import('any-dsl-core/browser');
    const bundle = parseYamlSource('count: 1\n');
    const document = loadedDocument('test:unknown', bundle, 'unknown.adc.yaml');
    const nodeLoaded = await node.loadSpecs('entry-base.adc.yaml');
    const browserLoaded = await browser.loadSpecs('entry-base.adc.yaml');
    const nodeIssues = node.validateDocuments([document], nodeLoaded);
    const browserIssues = browser.validateDocuments([document], browserLoaded);
    assert.deepEqual(nodeIssues.map(signature), browserIssues.map(signature));
    const issue = nodeIssues.find((candidate) => candidate.code === 'spec-not-found');
    assert.ok(issue);
    assert.equal(issue.pointer, '/');
    assert.equal(issue.source?.file, 'unknown.adc.yaml');
    assert.equal(issue.source?.line, 1);
    assert.equal(issue.source?.column, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
