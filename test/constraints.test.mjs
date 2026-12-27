import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAdcRuntime, loadedDocument } from 'any-dsl-core';
import { createAdcBrowserRuntime, parseYamlSource } from 'any-dsl-core/browser';

const SPEC_FILE = 'constraints.adc.yaml';

function spec(constraints) {
  return `adc-version: "0.1"
id: test:constraints
version: "1.0.0"
root: { type: dynamic }
targets:
  resource:
    source: /resources
    selector: field
    field: id
refs:
  - path: "/nodes/*/resourceId"
    target: resource
constraints:
${constraints.join('\n')}
`;
}

const unusedSpec = spec([
  '  - kind: unused',
  '    path: "/resources/*/id"',
  '    refs: [resource]',
]);

const conditionalSpec = spec([
  '  - kind: conditional',
  '    when:',
  '      path: /optional',
  '      exists: false',
  '    then:',
  '      - kind: unique',
  '        path: "/items/*"',
]);

const cyclicSpec = spec(['  - kind: unique', '    path: "/**"']);

async function validate(specSource, documentSource) {
  const directory = await mkdtemp(join(tmpdir(), 'adc-constraints-'));
  try {
    await writeFile(join(directory, SPEC_FILE), specSource, 'utf8');
    const nodeRuntime = await createAdcRuntime({ rootDir: directory, specDirs: ['.'] });
    const browserRuntime = createAdcBrowserRuntime({
      specs: [{ fileName: SPEC_FILE, source: specSource }],
    });
    const [nodeLoaded, browserLoaded] = await Promise.all([
      nodeRuntime.loadSpecs(SPEC_FILE),
      browserRuntime.loadSpecs(SPEC_FILE),
    ]);
    assert.deepEqual(nodeLoaded.issues, [], 'fixture spec should load without issues');
    assert.deepEqual(browserLoaded.issues, [], 'fixture spec should load without issues');
    const nodeDocument = loadedDocument(
      'test:constraints',
      parseYamlSource(documentSource),
      'instance.adc.yaml',
    );
    const browserDocument = loadedDocument(
      'test:constraints',
      parseYamlSource(documentSource),
      'instance.adc.yaml',
    );
    const nodeIssues = nodeRuntime.validateDocuments([nodeDocument], nodeLoaded);
    const browserIssues = browserRuntime.validateDocuments([browserDocument], browserLoaded);
    assert.deepEqual(browserIssues, nodeIssues);
    return nodeIssues;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('reports unused target values as warnings with source location', async () => {
  const issues = await validate(
    unusedSpec,
    `resources:
  - id: used
  - id: spare
nodes:
  - resourceId: used
`,
  );
  const issue = issues.find((candidate) => candidate.code === 'unused-target');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.pointer, '/resources/1/id');
  assert.deepEqual(issue.source, { file: 'instance.adc.yaml', line: 3, column: 9 });
  assert.match(issue.message, /spare/);
});

test('does not report used target values as unused', async () => {
  const issues = await validate(
    unusedSpec,
    `resources:
  - id: used
nodes:
  - resourceId: used
`,
  );
  assert.deepEqual(
    issues.filter((candidate) => candidate.code === 'unused-target'),
    [],
  );
});

test('conditional when.path exists:false runs then only when the path is absent', async () => {
  const absentIssues = await validate(
    conditionalSpec,
    `items:
  - a
  - a
`,
  );
  assert.deepEqual(
    absentIssues.map((issue) => [issue.code, issue.pointer]),
    [['not-unique', '/items/1']],
  );

  const presentIssues = await validate(
    conditionalSpec,
    `optional: true
items:
  - a
  - a
`,
  );
  assert.deepEqual(presentIssues, []);
});

test('cyclic YAML aliases do not crash path collection', async () => {
  const issues = await validate(
    cyclicSpec,
    `base: &base
  child: *base
`,
  );
  assert.deepEqual(issues, []);
});
