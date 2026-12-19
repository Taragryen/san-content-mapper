# Type checking

## Component types

- Accepts TypeScript components created with `defineComponent`, `san.defineComponent` or `class extends Component<Data>`. Supports default, namespace and aliased named imports from `san`. An unbound `defineComponent` is still recognized for ambient declarations. A default export takes priority. Without one, export exactly one local component by name. An unresolved or ambiguous component produces `san1002`.
- Builds template data from inline `dataTypes`, the return type of `initData()`, explicit data generics and readonly `computed` results, in increasing order of precedence. A higher-priority field replaces the entire lower-priority field, including optionality. Methods use the instance signature. Classes can supply static `computed`, `dataTypes` and `filters` objects.
- Recognizes San `DataTypes` validators for strings, numbers, booleans, symbols, arrays and objects, plus `arrayOf`, `objectOf`, `shape`, `exact`, literal `oneOf` and `oneOfType`. Fields are optional unless marked `.isRequired`. Unsupported validators in a literal schema yield `unknown`. The mapper does not evaluate dynamic schemas or check runtime validation rules.

## JavaScript options

In a plain `<script>`, `<script lang="js">` or `<script lang="javascript">`, export an inline options object directly or wrap it with `connect.san(state, actions)({ ... })`. The connector must be a named import from `san-store`, optionally aliased.

```html
<template><span s-for="item in items">{{ item.title }}</span></template>
<script>
  export default {
    initData() {
      return { items: [{ title: 'San' }] };
    },
  };
</script>
```

The mapper infers `item.title` as a string. An empty array uses the corresponding inline `dataTypes` entry if available and falls back to `any[]`. Literal state keys and paths such as `this.data.set('user.id', id)` introduce top-level fields with type `any` unless the component supplies a stronger type. Fields supplied solely by another instance can produce [false positives](compatibility.md).

For these object exports the mapper checks templates and script syntax by default. Set `checkJs` to `true` to report semantic errors in the copied script too, including unresolved imports. The script is projected into virtual TypeScript, so strict settings can flag untyped parameters. Native JavaScript and JSDoc inference are not implemented. Factory calls and classes retain their existing TypeScript checks.

## San Composition API

The mapper recognizes named, aliased and namespace imports from `san-composition`. The [composition tests](../tests/composition.spec.ts) use version 1.3.1.

```html
<template><button on-click="save(count)">{{ twice }}</button></template>
<script lang="ts">
  import san from 'san';
  import { defineComponent, data, computed, method } from 'san-composition';

  export default defineComponent(() => {
    const count = data<number>('count', 1);
    computed('twice', () => count.get() * 2);
    method('save', (value: number) => count.set(value));
  }, san);
</script>
```

- Direct calls and variable initializers in the creator supply template fields. For `data` and `computed`, the mapper uses an explicit type argument when present, otherwise the initial value or callback result. Use `data<T>` when other callbacks rely on the type of `.get()`.
- `method`, `filters` and `components` accept a literal name and value or an inline object. The first generic of `defineComponent<Props>` supplies public props. Local registrations stay private to the template.
- Registration inference requires an inline synchronous block without a return statement or return annotation. Dynamic names, nested registrations, separate setup functions and events emitted via the creator context have no inferred contract.

## Template expressions

- Checks text and attribute interpolations, dynamic keys, component method arguments, unary, binary and ternary expressions, nested array and object literals, shorthand properties and spreads.
- Supports `s-if`, `s-elif`, `s-else-if`, `s-else` and array loops such as `s-for="item, i in list trackby item.id"`. A missing or null array produces no iterations. The index defaults to `$index` and has type `number`. Expressions in `s-show`, `s-html` and `s-bind` use the surrounding loop and branch scope.
- In `s-ref="row-{{ row.id }}"` the mapper checks `row.id` in the current scope. A fixed name such as `s-ref="list"` is literal. The mapper does not resolve script calls to `this.ref()` against template names.
- In `s-is="tag"` the mapper checks the expression `tag`. A literal target such as `<div s-is="'x-card'"/>` selects the registered child's props, events and slots. A runtime selection has no inferred child contract.
- Set `delimiters: ['[[', ']]']` on the component or inside `templateOptions({ ... })` to use `[[ user.name ]]` in text, attributes and refs. Both delimiters must be non-empty string literals. Dynamic options fall back to `{{ }}`. Directive expressions such as `s-if="user"` and two-way bindings such as `{=user.name=}` keep their usual syntax. See the [directive tests](../tests/directives.spec.ts).
- Checks native event handlers and arguments after San modifiers such as `stop:prevent:`. A bare handler receives the event implicitly and may ignore it. `handler()` passes zero arguments. Explicit calls can use `$event`. Event types use the project's DOM library and `HTMLElementEventMap`, with `Event` as the fallback.
- Checks whether two-way targets such as `{=user.name=}` are writable. The mapper does not infer the value supplied by an input.
- Checks filter input types, arguments and chain results for statically named entries in a local `filters` object literal. In `{{ name || fallback | size | format(user.id) }}`, the return type of `size` supplies the first argument of `format`. A chain mismatch points to the receiving filter. Annotate inline parameters or use a separately typed function to avoid San’s contextual `any`. For unknown filters the mapper checks available expressions, records the skipped name and leaves the output unconstrained.

## Diagnostics and limitations

- When a condition or iterable cannot be converted, the mapper keeps checking the branches or loop body. A failed guard cannot narrow types, and aliases of a failed loop use `any`. Codegen plugins can inspect `ir.skipped` for unchecked ranges and reasons. Direct callers can pass a `TemplateSkip[]` to `compileTemplate(source, skipped)`. Add `ir.offsets.template` to each half-open UTF-16 range to obtain file offsets. Skips do not produce compiler errors.
- San syntax errors produce `san1003`. If a precise location is unavailable, the diagnostic covers the template block. The mapper targets the pinned San parser version.
- Tested with the CLI and JSON-RPC. Editor behavior has not been verified. This package does not compile San components for runtime use.

## Registered children

Import the child in the parent script and register it in `components`, for example `components: { 'x-card': Card }`. A class can use `static components`. The mapper adds a type-only contract to the selected constructor in virtual TS. TypeScript resolves imports, aliases, named exports and `paths` and checks assignability. The mapper never loads or executes the component.

- **Props** come from inline `dataTypes` and explicit data generics. An explicit field wins on overlap. Required fields must be passed even if `initData()` supplies defaults. Fields found only in `initData()` or `computed` do not define the public contract. With neither declaration the prop list stays open. A missing prop points to the start tag, an unknown prop to its name and a mismatched value to its expression or literal. San converts `item-id` to `itemId`, a bare attribute to `true` and mixed text to a string. Undeclared `id`, `class` and `style` pass through. `s-bind` keeps its expression check and suspends the missing-prop check. Two-way bindings check the outgoing prop type for simple dotted paths and retain the writability check.
- **Custom events** use direct `this.fire('pick', value)` calls in instance methods. Supported payloads include module-visible explicit type arguments, method parameters, primitive literals, simple object literals and top-level `this.data.get('key')` reads. Repeated emissions contribute a union. A bare handler receives the payload and explicit calls can use `$event`. Unknown payloads stay unconstrained while the handler and other arguments are checked. Unregistered tags keep DOM event typing.
- **Slots** supply scoped data to the matching default or statically named content and to fallback children. For example, a child with `<slot name="header" var-item-id="user.id"/>` supplies `itemId` inside the parent's `<span slot="header">{{ itemId }}</span>`. Slot variables override `s-bind` fields and shadow outer names only inside the slot. A nested loop can shadow them again.

See the [cross-component tests](../tests/cross-component.spec.ts) for examples and the [review notes](../REVIEW.md) for dynamic contracts and scope limitations.

## Watch mode and declarations

Run `pnpm exec tsc --noEmit --watch --runExternalCode` to keep checking a project. The [incremental tests](../tests/incremental.spec.ts) verify that fixing an incomplete interpolation clears the syntax error and that changing only a child updates prop, event and slot diagnostics in its parent. They also check source positions across separate `--incremental` builds.

To emit types, enable `declaration` and `emitDeclarationOnly`, disable `noEmit`, set `outDir` to a separate directory and run `pnpm exec tsc --runExternalCode`. TypeScript 7.1.2 emits `Child.d.san.ts` for `Child.san`. Keep the declaration filename and enable `allowArbitraryExtensions` in the consuming project. With San's types available, `import Child from './Child.san'` resolves to the adjacent declaration even without the original component.

A plain TypeScript consumer can use the constructor and instance types without loading the mapper. To check a parent template against that declaration, configure the mapper in the parent project. The declarations provide types only. Runtime loading still requires a San build step.
