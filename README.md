# San TypeScript content mapper

`san-content-mapper` converts [San](https://github.com/baidu/san) single-file components into virtual TypeScript so `tsc` can check scripts and templates. Diagnostics point back to the original `.san` files.

## Configuration

Requires Node.js 22.13+ and TypeScript 7.1+.

```sh
pnpm add -D typescript@7.1.2 san-content-mapper@beta
```

Add the mapper to `tsconfig.json`. If you use `include`, make sure it covers your `.san` files.

```json
{
  "contentMappers": [{ "package": "san-content-mapper" }]
}
```

Run the type checker. Use `--runExternalCode` only with trusted projects and mappers.

```sh
pnpm exec tsc --runExternalCode --noEmit
```

[Type checking](docs/type-checking.md) · [Watch mode and declarations](docs/type-checking.md#watch-mode-and-declarations) · [Development](docs/development.md) · [MIT](LICENSE)
