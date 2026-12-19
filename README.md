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
- [Source analysis](src/lib/ir/sanSource.ts) tracks block text with alien-signals. htmlparser2 locates SFC blocks. The TypeScript 7.1 parser resolves the exported San component and its local imports. Ranges stay relative to their blocks until the final mapping step, so moving a block can reuse its analysis.
- [Template analysis](src/lib/template/compileTemplate.ts) calls San 3.15.6's `parseTemplate` and lowers its ANode tree into the template IR. The mapper uses San's development build so production CI retains parser errors. Because ANode lacks source offsets, [a separate index](src/lib/template/locations.ts) tracks original text and attributes, masking comments without shifting UTF-16 positions.
- [Code generation](src/lib/codegen) combines the component's data declarations and computed results. It emits property reads, method and filter calls, loops and conditionals. The [mapping layer](src/lib/mappings/resolveCodeOffsets.ts) copies original spans and anchors generated receiver prefixes to the start of the following identifier for diagnostics.

## Development

Run `pnpm check` before submitting a change. It checks formatting with Oxfmt, builds the mapper, checks test types, runs type-aware Oxlint and executes the Vitest suite. The tests import the package through its public exports, so both Oxlint and the test compiler use the declarations from that build.

- `pnpm format` applies Oxfmt. It reads indentation from `.editorconfig` and skips the lockfile, build output and position-sensitive fixtures.
- `pnpm lint` runs Oxlint with `oxlint-tsgolint`. Use `pnpm lint:fix` to apply safe fixes. Keep stdout reserved for JSON-RPC.
- `pnpm build` compiles `src/` into `dist/`, including declarations and source maps. Use `pnpm watch` to rebuild during edits.
- `pnpm typecheck` builds the mapper and checks the tests. `pnpm test` runs both steps before executing the tests.
- `pnpm test:coverage` reports per-file coverage. See [testing](docs/testing.md) for focused runs and subprocess coverage limits.

The main entry exports the intermediate representation and transformation utilities. The `/mapper` entry exposes `createContentMapper()` for independent hosts. Pass `createPipeline` to customize parsing or `codegen` to append generated fragments. See the [project tests](tests/project.spec.ts) for examples. The `/stdio` and `/typescript` entries expose the transport and TypeScript loader separately.

## Scope

- Accepts TypeScript components created with `defineComponent`, `san.defineComponent` or `class extends Component<Data>`. Supports default, namespace and aliased named imports from `san`. An unbound `defineComponent` is still recognized for ambient declarations. A default export takes priority. Without one, export exactly one local component by name. An unresolved or ambiguous component produces `san1002`.
- Builds template data from inline `dataTypes`, the return type of `initData()`, explicit data generics and readonly `computed` results, in increasing order of precedence. A higher-priority field replaces the entire lower-priority field, including optionality. Methods use the instance signature. Classes can supply static `computed`, `dataTypes` and `filters` objects.
- Recognizes San `DataTypes` validators for strings, numbers, booleans, symbols, arrays and objects, plus `arrayOf`, `objectOf`, `shape`, `exact`, literal `oneOf` and `oneOfType`. Fields are optional unless marked `.isRequired`. Unsupported validators in a literal schema yield `unknown`. The mapper does not evaluate dynamic schemas or check runtime validation rules.
- Checks text and attribute interpolations, dynamic keys, component method arguments, unary, binary and ternary expressions, nested array and object literals, shorthand properties and spreads.
- Supports `s-if`, `s-elif`, `s-else-if`, `s-else` and array loops such as `s-for="item, i in list trackby item.id"`. The index defaults to `$index` and has type `number`. Expressions in `s-show`, `s-html` and `s-bind` use the surrounding loop and branch scope.
- Checks native event handlers and arguments after San modifiers such as `stop:prevent:`. A bare handler receives the event implicitly and may ignore it. `handler()` passes zero arguments. Explicit calls can use `$event`. Event types use the project's DOM library and `HTMLElementEventMap`, with `Event` as the fallback.
- Checks whether two-way targets such as `{=user.name=}` are writable. The mapper does not infer the value supplied by an input.
- Checks filter input types, arguments and chain results for statically named entries in a local `filters` object literal. In `{{ name || fallback | size | format(user.id) }}`, the return type of `size` supplies the first argument of `format`. A chain mismatch points to the receiving filter. Annotate inline parameters or use a separately typed function to avoid San’s contextual `any`. For unknown filters the mapper checks available expressions, records the skipped name and leaves the output unconstrained.
- When a condition or iterable cannot be converted, the mapper keeps checking the branches or loop body. A failed guard cannot narrow types, and aliases of a failed loop use `any`. Codegen plugins can inspect `ir.skipped` for unchecked ranges and reasons. Direct callers can pass a `TemplateSkip[]` to `compileTemplate(source, skipped)`. Add `ir.offsets.template` to each half-open UTF-16 range to obtain file offsets. Skips do not produce compiler errors.
- San syntax errors produce `san1003`. If a precise location is unavailable, the diagnostic covers the template block. The mapper targets the pinned San parser version and default delimiters.
- Tested with the CLI and JSON-RPC. Editor behavior has not been verified. This package does not compile San components for runtime use.

### Registered children

Import the child in the parent script and register it in `components`, for example `components: { 'x-card': Card }`. A class can use `static components`. The mapper adds a type-only contract to the selected constructor in virtual TS. TypeScript resolves imports, aliases, named exports and `paths` and checks assignability. The mapper never loads or executes the component.

- **Props** come from inline `dataTypes` and explicit data generics. An explicit field wins on overlap. Required fields must be passed even if `initData()` supplies defaults. Fields found only in `initData()` or `computed` do not define the public contract. With neither declaration the prop list stays open. A missing prop points to the start tag, an unknown prop to its name and a mismatched value to its expression or literal. San converts `item-id` to `itemId`, a bare attribute to `true` and mixed text to a string. Undeclared `id`, `class` and `style` pass through. `s-bind` keeps its expression check and suspends the missing-prop check. Two-way bindings check the outgoing prop type for simple dotted paths and retain the writability check.
- **Custom events** use direct `this.fire('pick', value)` calls in instance methods. Supported payloads include module-visible explicit type arguments, method parameters, primitive literals, simple object literals and top-level `this.data.get('key')` reads. Repeated emissions contribute a union. A bare handler receives the payload and explicit calls can use `$event`. Unknown payloads stay unconstrained while the handler and other arguments are checked. Unregistered tags keep DOM event typing.
- **Slots** supply scoped data to the matching default or statically named content and to fallback children. For example, a child with `<slot name="header" var-item-id="user.id"/>` supplies `itemId` inside the parent's `<span slot="header">{{ itemId }}</span>`. Slot variables override `s-bind` fields and shadow outer names only inside the slot. A nested loop can shadow them again.

See the [cross-component tests](tests/cross-component.spec.ts) for examples and the [review notes](REVIEW.md) for dynamic contracts and scope limitations.

### Watch mode and declarations

Run `pnpm exec tsc --noEmit --watch --runExternalCode` to keep checking a project. The [incremental tests](tests/incremental.spec.ts) verify that fixing an incomplete interpolation clears the syntax error and that changing only a child updates prop, event and slot diagnostics in its parent. They also check source positions across separate `--incremental` builds.

To emit types, enable `declaration` and `emitDeclarationOnly`, disable `noEmit`, set `outDir` to a separate directory and run `pnpm exec tsc --runExternalCode`. TypeScript 7.1.2 emits `Child.d.san.ts` for `Child.san`. Keep the declaration filename and enable `allowArbitraryExtensions` in the consuming project. With San's types available, `import Child from './Child.san'` resolves to the adjacent declaration even without the original component.

A plain TypeScript consumer can use the constructor and instance types without loading the mapper. To check a parent template against that declaration, configure the mapper in the parent project. The declarations provide types only. Runtime loading still requires a San build step.

## License

[MIT](LICENSE) © 2026 Targaryen
