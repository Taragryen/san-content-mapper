# san-content-mapper

An experimental TypeScript 7.1 content mapper for [San](https://github.com/baidu/san) single-file components. Independent proof of concept, unaffiliated with Baidu.

## Try it

Use Node.js 22.13+ and pnpm 11.2.2. Review the mapper before running it. The demo enables TypeScript's `--runExternalCode` flag to launch the local JSON-RPC server.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm demo
```

The tests should pass. The demo **intentionally exits with status 2**. In [App.san](playground/App.san), TypeScript reports two template errors:

| Source position | Diagnostic | Fix |
| --- | --- | --- |
| 5:28 | TS2551 | Change `user.agee` to `user.age` |
| 9:25 | TS2339 | Change `item.foo` to `item.title` |

Apply both edits and run `pnpm demo` again for a clean check.

## How it works

[The server](src/server.js) implements the [TypeScript content mapper protocol](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html). [The transform](src/transform.js) parses the SFC with htmlparser2, gives the default export a local name, and derives the template context from the component instance's `initData` return type. It emits virtual TypeScript property reads and nested `for…of` loops. Verbatim spans map diagnostics back to UTF-16 offsets in the original file.

## Scope

- Expects a TypeScript script using `export default defineComponent({...})` and a concrete `initData()` method.
- Checks simple dotted paths in text interpolations and array loops of the form `s-for="item in list"`.
- Uses a limited pattern matcher for scripts and expressions. Unsupported syntax can be skipped or misdiagnosed. No support yet for filters, index aliases, event handlers, conditional narrowing or component props.
- Only CLI type checking has been tested. No editor integration or runtime compilation is included.
