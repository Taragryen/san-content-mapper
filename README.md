# san-content-mapper

An experimental TypeScript 7.1 content mapper for [San](https://github.com/baidu/san) single-file components. Independent proof of concept, unaffiliated with Baidu.

## Try it

Use Node.js 22.13+ and pnpm 11.2.2. Review the mapper before running it. The demo enables TypeScript's `--runExternalCode` flag to launch the local JSON-RPC server.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm demo
```

The tests should pass. The demo **intentionally exits with status 2**. In [App.san](playground/App.san), TypeScript reports two template errors:

| Source position | Diagnostic | Fix |
| --- | --- | --- |
| 5:28 | TS2551 | Change `user.agee` to `user.age` |
| 9:25 | TS2339 | Change `item.foo` to `item.title` |

Apply both edits and run `pnpm demo` again for a clean check.

## Architecture

The pnpm workspace follows the package layout of [Vue Language Tools v4](https://github.com/vuejs/language-tools/pull/6170). The [mapper package](packages/content-mapper) implements the [TypeScript content mapper protocol](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html) for San.

```text
tsc → start.ts → server.ts → stdio.ts → mapper.ts
                                          │
                                 project + file state
                                          │
                .san → SFC blocks → script AST + template reads
                                          │
                                    SanIR → codegen
                                          │
                               virtual TS + UTF-16 spans
```

- [Startup](packages/content-mapper/start.ts) enables the Node compile cache. The static [server entry](packages/content-mapper/server.ts) connects the mapper to JSON-RPC over stdio.
- [Project state](packages/content-mapper/lib/mapper/contentMapper.ts) resolves TypeScript from the host project, keeps up to 16 recently used sources per project, and releases the parser on close.
- [Source analysis](packages/content-mapper/lib/ir/sanSource.ts) tracks block text with alien-signals. htmlparser2 locates SFC blocks. The TypeScript 7.1 parser finds the default export. Ranges stay relative to their blocks until the final mapping step, so moving a block can reuse its analysis.
- [Code generation](packages/content-mapper/lib/codegen) derives the template context from the component instance's `initData` return type. It emits property reads and nested loops. The [mapping layer](packages/content-mapper/lib/mappings/resolveCodeOffsets.ts) copies original spans and leaves generated helpers unmapped.

## Development

`pnpm build` uses strict TypeScript project references and emits JavaScript, declarations and source maps beside the sources. Generated files are ignored by Git. Use `pnpm watch` to rebuild during edits. The [playground](playground/tsconfig.json) resolves the package through a local workspace link.

The main entry exports the intermediate representation and transformation utilities. The `/mapper` entry exposes `createContentMapper()` for independent hosts. Pass `createPipeline` to customize parsing or `codegen` to append generated fragments. See the [project tests](packages/content-mapper/tests/project.spec.ts) for examples. The `/stdio` and `/typescript` entries expose the transport and TypeScript loader separately.

## Scope

- Expects a TypeScript script using `export default defineComponent({...})` and a concrete `initData()` method.
- Checks simple dotted paths in text interpolations and array loops of the form `s-for="item in list"`.
- Template expressions still use a limited pattern matcher. Unsupported syntax may be skipped or misdiagnosed. Filters, index aliases, event handlers, conditional narrowing and component props are outside this PoC.
- Tested with the CLI and JSON-RPC. Editor behavior has not been verified. This package does not compile San components for runtime use.
