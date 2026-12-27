import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AdcCoreError, createAdcRuntime, loadYamlFile } from 'any-dsl-core';
import { createAdcBrowserRuntime } from 'any-dsl-core/browser';

async function temporaryDirectory() {
  return mkdtemp(join(tmpdir(), 'adc-errors-'));
}

test('AdcCoreError preserves name, message and cause', () => {
  const cause = new Error('root cause');
  const error = new AdcCoreError('failed to load', cause);
  assert.ok(error instanceof Error);
  assert.ok(error instanceof AdcCoreError);
  assert.equal(error.name, 'AdcCoreError');
  assert.equal(error.message, 'failed to load');
  assert.equal(error.cause, cause);
});

test('loadYamlFile wraps missing and unreadable paths in AdcCoreError', async () => {
  const directory = await temporaryDirectory();
  try {
    await assert.rejects(loadYamlFile(join(directory, 'missing.yaml')), (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /File does not exist/);
      assert.equal(error.cause?.code, 'ENOENT');
      return true;
    });
    await assert.rejects(loadYamlFile(directory), (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /Path is a directory/);
      assert.equal(error.cause?.code, 'EISDIR');
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('createAdcRuntime wraps missing infrastructure schemas', async () => {
  const directory = await temporaryDirectory();
  try {
    await assert.rejects(
      createAdcRuntime({ rootDir: directory, configSchemaPath: 'missing.schema.yaml' }),
      (error) => {
        assert.ok(error instanceof AdcCoreError);
        assert.match(error.message, /File does not exist/);
        assert.equal(error.cause?.code, 'ENOENT');
        return true;
      },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('createAdcRuntime wraps invalid config YAML and schema failures', async () => {
  const directory = await temporaryDirectory();
  try {
    const configPath = join(directory, 'adc.config.yaml');
    const runtimeOptions = { rootDir: directory, configPath };

    await writeFile(configPath, 'mappings: [\n', 'utf8');
    await assert.rejects(createAdcRuntime(runtimeOptions), (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /Invalid YAML in ADC config/);
      return true;
    });

    await writeFile(configPath, 'mappings: []\n', 'utf8');
    await assert.rejects(createAdcRuntime(runtimeOptions), (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /ADC config does not match its schema/);
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('createAdcRuntime wraps meta-schema compilation failures', async () => {
  const directory = await temporaryDirectory();
  try {
    await writeFile(
      join(directory, 'invalid.schema.yaml'),
      'type: not-a-json-schema-type\n',
      'utf8',
    );
    await assert.rejects(
      createAdcRuntime({ rootDir: directory, configSchemaPath: 'invalid.schema.yaml' }),
      (error) => {
        assert.ok(error instanceof AdcCoreError);
        assert.match(error.message, /Unable to compile ADC or config meta-schema/);
        assert.ok(error.cause instanceof Error);
        return true;
      },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('createAdcBrowserRuntime wraps invalid config and duplicate source files', () => {
  assert.throws(
    () =>
      createAdcBrowserRuntime({
        specs: [],
        config: { fileName: 'adc.config.yaml', source: 'mappings: [\n' },
      }),
    (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /Invalid YAML in ADC config/);
      return true;
    },
  );

  assert.throws(
    () =>
      createAdcBrowserRuntime({
        specs: [],
        config: { fileName: 'adc.config.yaml', source: 'mappings: []\n' },
      }),
    (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /ADC config does not match its schema/);
      return true;
    },
  );

  const validSpec = `adc-version: "0.1"
id: test:duplicate
version: "1.0.0"
root: { type: dynamic }
`;
  assert.throws(
    () =>
      createAdcBrowserRuntime({
        specs: [
          { fileName: 'same.adc.yaml', source: validSpec },
          { fileName: 'same.adc.yaml', source: validSpec },
        ],
      }),
    (error) => {
      assert.ok(error instanceof AdcCoreError);
      assert.match(error.message, /Duplicate browser spec source file/);
      return true;
    },
  );
});

test('both runtimes report missing entry files as AdcCoreError', async () => {
  const directory = await temporaryDirectory();
  try {
    const nodeRuntime = await createAdcRuntime({ rootDir: directory });
    const browserRuntime = createAdcBrowserRuntime({ specs: [] });
    await assert.rejects(nodeRuntime.loadSpecs('missing.adc.yaml'), AdcCoreError);
    await assert.rejects(browserRuntime.loadSpecs('missing.adc.yaml'), AdcCoreError);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
