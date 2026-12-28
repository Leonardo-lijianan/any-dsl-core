# any-dsl-core

`any-dsl-core` is the generic schema-driven validation core used by DSL packages. It loads
ADC specs, resolves their imports, and validates documents against the declared types and
constraints. It does not contain domain-specific rules.

## Install

```sh
npm install any-dsl-core
```

## Use

```js
import { createAdcRuntime } from 'any-dsl-core';

const runtime = await createAdcRuntime({ rootDir: process.cwd() });
const result = await runtime.loadSpecs('./specs/example.adc.yaml');

for (const issue of result.issues) {
  console.error(`${issue.code}: ${issue.message}`);
}
```

`rootDir` is the project directory used to discover `adc.config.yaml` and resolve project-owned
paths. ADC's bundled meta-schemas and core spec are resolved from the installed package.

## Browser API

The package root is the Node.js entry point: it includes the runtime and filesystem-based loaders.
For browser code, import the explicit `any-dsl-core/browser` subpath instead. It exposes in-memory
YAML parsing and document/spec validation helpers, and does not import Node.js filesystem modules.
Both entry points use the same checker implementations; `browser.ts` is a browser-safe public
barrel, not a second copy of the validation logic.

```js
import { parseYamlSource } from 'any-dsl-core/browser';

const bundle = parseYamlSource(yamlText);
if (bundle.doc.errors.length > 0) {
  console.error(bundle.doc.errors);
}
```

The browser caller is responsible for obtaining and supplying its YAML sources. For example,
Vite can bundle schema assets into an application; `any-dsl-core/browser` does not read them from
disk.

## Editor schema setup

`adc-init-lsp [workspace-dir]` writes YAML language-server schema mappings for `**/*.adc.yaml`
and `**/adc.config.yaml` into the workspace's `.vscode/settings.json` and `.zed/settings.json`.
The schema paths point to the installed package, and existing unrelated settings are preserved.
The command validates both files before writing; invalid JSON is reported without changing them.
The editor templates live in `lsp/` and are included in the published package.

See [ADC Spec format](./docs/adc-spec-format.md) for the `*.adc.yaml` contract.
The package structure and coding conventions are in
[project-and-code-conventions.md](./docs/project-and-code-conventions.md).

## Local commands

Run these commands from this package's folder:

```sh
npm run build
npm run validate:adc -- assets/schemas/core.adc.yaml
npm run init:lsp -- ../your-workspace

npx adc-validate assets/schemas/core.adc.yaml
npx adc-init-lsp ../layout-dsl-core
```
