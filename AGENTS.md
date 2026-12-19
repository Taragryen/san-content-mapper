# Repository Guidelines

## Project Structure

Public entry points live in `src/`. Under `src/lib/`, `formats/` parses San single-file components, `script/` and `template/` analyze their contents, and `codegen/` emits virtual TypeScript. The `mappings/` module maps diagnostics back to UTF-16 offsets in the original `.san` file.

Keep tests in `tests/` and sample components in `tests/fixtures/`. Use `playground/` for the local demo and `docs/` for development and type-checking guides. The build generates `dist/`.

## Build, Test, and Development Commands

Use Node.js 22.13+ and pnpm 11.2.2. Run `pnpm install --frozen-lockfile` from the repository root.

- `pnpm build` compiles TypeScript and emits declarations and source maps. Use `pnpm watch` to rebuild during edits.
- `pnpm test` builds the mapper, type-checks the tests, and runs Vitest.
- `pnpm check` runs the full regression suite, including formatting, build, type checks, type-aware linting, and tests.
- `pnpm demo` checks the playground. Two intentional template errors in `playground/App.san` produce exit code 2.

## Coding Style and Naming

Use four spaces for TypeScript and two elsewhere. Follow Oxfmt’s 110-column width, single quotes, semicolons, and no trailing commas in TypeScript. Use camelCase for functions and module filenames such as `compileTemplate.ts`, and PascalCase for types.

Run `pnpm format` and `pnpm lint` before submitting. Oxlint treats warnings as errors. Reserve stdout for JSON-RPC and send diagnostics to stderr.

## Testing Guidelines

Name Vitest files `tests/**/*.spec.ts`. Tests import the built package, so run `pnpm build && pnpm test:run tests/codegen.spec.ts` for a focused check after source edits.

For diagnostic changes, assert the error code, line, and column in the original component. Preserve whitespace in position-sensitive fixtures. Watch tests require file system notifications.

Use `pnpm test:coverage` for V8 reports. Coverage excludes separate compiler processes and has no enforced minimum.

## Commits and Pull Requests

Follow the history’s imperative commit subjects, such as `Verify San watch recovery, incremental diagnostics and declaration emit`.

Describe the behavior change, link related issues when applicable, and report regression results. To reproduce both CI test passes locally, run `pnpm check && NODE_ENV=production pnpm test:run`.
