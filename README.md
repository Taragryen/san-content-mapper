# san-content-mapper

An experimental TypeScript 7.1 content mapper for [San](https://github.com/baidu/san) single-file components. Independent proof of concept, unaffiliated with Baidu.

## Install the beta

In a San project using Node.js 22.13 or newer, install the mapper and TypeScript.

```sh
pnpm add -D san-content-mapper@beta typescript@7.1.2
```

Add `contentMappers` at the top level of `tsconfig.json`. Make sure your existing `include` patterns cover your `.san` files.

```json
{
  "contentMappers": [{ "package": "san-content-mapper" }],
  "include": ["src/**/*.ts", "src/**/*.san"]
}
```

Run `pnpm exec tsc --noEmit --runExternalCode` to check the project. This flag lets TypeScript run the configured mapper, so use it only with projects and packages you trust.

## Run the repository demo

Use Node.js 22.13+ and pnpm 11.2.2. Review the mapper before running it. The demo enables TypeScript's `--runExternalCode` flag to launch the local JSON-RPC server.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm demo
```

The tests should pass. The demo **intentionally exits with status 2**. In [App.san](playground/App.san), TypeScript reports two template errors:

| Source position | Diagnostic | Fix                               |
| --------------- | ---------- | --------------------------------- |
| 5:28            | TS2551     | Change `user.agee` to `user.age`  |
| 9:25            | TS2339     | Change `item.foo` to `item.title` |

Apply both edits and run `pnpm demo` again for a clean check.

## Architecture

The [mapper](src/) implements the [TypeScript content mapper protocol](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html) for San.

```text
tsc → start.ts → server.ts → stdio.ts → mapper.ts
                                          │
                                 project + file state
                                          │
                .san → SFC blocks → script AST + San ANode
                                          │
                                    SanIR → codegen
                                          │
                               virtual TS + UTF-16 spans
```

- [Startup](src/start.ts) enables the Node compile cache. The static [server entry](src/server.ts) connects the mapper to JSON-RPC over stdio.
- [Project state](src/lib/mapper/contentMapper.ts) resolves TypeScript from the host project, keeps up to 16 recently used sources per project, and releases the parser on close.
- [Source analysis](src/lib/ir/sanSource.ts) tracks block text with alien-signals. htmlparser2 locates SFC blocks. The TypeScript 7.1 parser finds the default export. Ranges stay relative to their blocks until the final mapping step, so moving a block can reuse its analysis.
- [Template analysis](src/lib/template/compileTemplate.ts) calls San 3.15.6's `parseTemplate` and lowers its ANode tree into the template IR. The mapper uses San's development build so production CI retains parser errors. Because ANode lacks source offsets, [a separate index](src/lib/template/locations.ts) tracks original text and attributes, masking comments without shifting UTF-16 positions.
- [Code generation](src/lib/codegen) derives the template context from the component instance's `initData` return type. It emits property reads, component calls, loops and conditionals. The [mapping layer](src/lib/mappings/resolveCodeOffsets.ts) copies original spans and anchors generated receiver prefixes to the start of the following identifier for diagnostics.

## Development

Run `pnpm check` before submitting a change. It checks formatting with Oxfmt, builds the mapper, checks test types, runs type-aware Oxlint and executes the Node.js tests. The tests import the package through its public exports, so both Oxlint and the test compiler use the declarations from that build.

- `pnpm format` applies Oxfmt. It reads indentation from `.editorconfig` and skips the lockfile, build output and position-sensitive fixtures.
- `pnpm lint` runs Oxlint with `oxlint-tsgolint`. Use `pnpm lint:fix` to apply safe fixes. Keep stdout reserved for JSON-RPC.
- `pnpm build` compiles `src/` into `dist/`, including declarations and source maps. Use `pnpm watch` to rebuild during edits.
- `pnpm typecheck` builds the mapper and checks the tests. `pnpm test` runs both steps before executing the tests.

The main entry exports the intermediate representation and transformation utilities. The `/mapper` entry exposes `createContentMapper()` for independent hosts. Pass `createPipeline` to customize parsing or `codegen` to append generated fragments. See the [project tests](tests/project.spec.ts) for examples. The `/stdio` and `/typescript` entries expose the transport and TypeScript loader separately.

## Scope

- Expects a TypeScript script using `export default defineComponent({...})` and a concrete `initData()` method.
- Checks text and attribute interpolations, dynamic keys, component method arguments, unary, binary and ternary expressions, nested array and object literals, shorthand properties and spreads.
- Supports `s-if`, `s-elif`, `s-else-if`, `s-else` and array loops such as `s-for="item, i in list trackby item.id"`. The index defaults to `$index` and has type `number`. Expressions in `s-show`, `s-html` and `s-bind` use the surrounding loop and branch scope.
- Checks native event handlers and arguments after San modifiers such as `stop:prevent:`. A bare handler receives the event implicitly and may ignore it. `handler()` passes zero arguments. Explicit calls can use `$event`. Event types use the project's DOM library and `HTMLElementEventMap`, with `Event` as the fallback. Component props and custom event payloads are outside this check.
- Checks whether two-way targets such as `{=user.name=}` are writable. The mapper does not infer the value supplied by an input. In `{{ name || fallback | format(user.id) }}`, it checks both operands and the filter argument. Filter signatures and return types are unchecked.
- When a condition or iterable cannot be converted, the mapper keeps checking the branches or loop body. A failed guard cannot narrow types, and aliases of a failed loop use `any`. Codegen plugins can inspect `ir.skipped` for unchecked ranges and reasons. Direct callers can pass a `TemplateSkip[]` to `compileTemplate(source, skipped)`. Add `ir.offsets.template` to each half-open UTF-16 range to obtain file offsets. Skips do not produce compiler errors.
- San syntax errors produce `san1003`. If a precise location is unavailable, the diagnostic covers the template block. The mapper targets the pinned San parser version and default delimiters.
- Tested with the CLI and JSON-RPC. Editor behavior has not been verified. This package does not compile San components for runtime use.

## License

[MIT](LICENSE) © 2026 Targaryen
