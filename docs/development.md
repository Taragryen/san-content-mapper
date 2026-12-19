# Development

`san-content-mapper` is an independent experimental project, unaffiliated with Baidu.

## Run the repository demo

Use Node.js 22.13+ and pnpm 11.2.2. Review the mapper before running it. The demo enables TypeScript's `--runExternalCode` flag to launch the local JSON-RPC server.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm demo
```

The tests should pass. The demo **intentionally exits with status 2**. In [App.san](../playground/App.san), TypeScript reports two template errors:

| Source position | Diagnostic | Fix                               |
| --------------- | ---------- | --------------------------------- |
| 5:28            | TS2551     | Change `user.agee` to `user.age`  |
| 9:25            | TS2339     | Change `item.foo` to `item.title` |

Apply both edits and run `pnpm demo` again for a clean check.

## Local checks

Run `pnpm check` before submitting a change. It checks formatting with Oxfmt, builds the mapper, checks test types, runs type-aware Oxlint and executes the Vitest suite. The tests import the package through its public exports, so both Oxlint and the test compiler use the declarations from that build.

- `pnpm format` applies Oxfmt. It reads indentation from `.editorconfig` and skips the lockfile, build output and position-sensitive fixtures.
- `pnpm lint` runs Oxlint with `oxlint-tsgolint`. Use `pnpm lint:fix` to apply safe fixes. Keep stdout reserved for JSON-RPC.
- `pnpm build` compiles `src/` into `dist/`, including declarations and source maps. Use `pnpm watch` to rebuild during edits.
- `pnpm typecheck` builds the mapper and checks the tests. `pnpm test` runs both steps before executing the tests.
- `pnpm bench` measures startup, full checks, watch latency and memory on macOS and Linux. See the [compatibility and benchmark results](compatibility.md).
- `pnpm test:coverage` reports per-file coverage. See [testing](testing.md) for focused runs and subprocess coverage limits.

## Publish a release

The [publish workflow](../.github/workflows/publish.yml) runs when the repository owner pushes a new version tag. Commit the new `package.json` version on `main` and push that commit first. From the clean release commit, run

```sh
tag="v$(node -p "require('./package.json').version")"
git tag "$tag"
git push origin "refs/tags/$tag"
```

The tag must match the package version. A version like `0.1.0-beta.2` updates only `beta`. A version like `0.1.0` updates only `latest`. Other prerelease formats fail before publishing. Check the result with `npm view san-content-mapper dist-tags`.

The workflow runs both test passes and sends the tarball to a separate publish job. Only this job uses the `Release` environment and requests an OIDC token. The [release tag ruleset](https://github.com/Taragryen/san-content-mapper/rules/29984058) reserves creation, updates and deletion of `v*` tags for repository administrators. Review the tagged commit before pushing it.

Keep the GitHub environment restricted to `v*` tags with no branch rules. The [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) must specify `Taragryen/san-content-mapper`, `publish.yml` and the `Release` environment. An additional connection without the environment restriction would allow publishing outside this protection.

## Using the package from code

The main entry exports the intermediate representation and transformation utilities. The `/mapper` entry exposes `createContentMapper()` for independent hosts. Pass `createPipeline` to customize parsing or `codegen` to append generated fragments. See the [project tests](../tests/project.spec.ts) for examples. The `/stdio` and `/typescript` entries expose the transport and TypeScript loader separately.

## Architecture

The [mapper](../src/) implements the [TypeScript content mapper protocol](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html) for San.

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

- [Startup](../src/start.ts) enables the Node compile cache. The static [server entry](../src/server.ts) connects the mapper to JSON-RPC over stdio.
- [Project state](../src/lib/mapper/contentMapper.ts) resolves TypeScript from the host project, keeps up to 16 recently used sources per project, and releases the parser on close.
- [Source analysis](../src/lib/ir/sanSource.ts) tracks block text with alien-signals. htmlparser2 locates SFC blocks. The TypeScript 7.1 parser resolves the exported San component and its local imports. Ranges stay relative to their blocks until the final mapping step, so moving a block can reuse its analysis.
- [Template analysis](../src/lib/template/compileTemplate.ts) calls San 3.15.6's `parseTemplate` and lowers its ANode tree into the template IR. The mapper uses San's development build so production CI retains parser errors. Because ANode lacks source offsets, [a separate index](../src/lib/template/locations.ts) tracks original text and attributes, masking comments without shifting UTF-16 positions.
- [Code generation](../src/lib/codegen) combines the component's data declarations and computed results. It emits property reads, method and filter calls, loops and conditionals. The [mapping layer](../src/lib/mappings/resolveCodeOffsets.ts) copies original spans and anchors generated receiver prefixes to the start of the following identifier for diagnostics.
