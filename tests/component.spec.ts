import { test } from 'vitest';
import { resolve } from 'node:path';
import { createContentMapper } from 'san-content-mapper/mapper';
import { createIRPipeline } from 'san-content-mapper';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';

function check(source: string, errors: string[] = []) {
    const dir = mkdtempSync('.fixture-');
    try {
        writeFileSync(dir + '/Example.san', source);
        writeFileSync(
            dir + '/tsconfig.json',
            JSON.stringify({
                compilerOptions: { strict: true, noEmit: true, skipLibCheck: true },
                contentMappers: [{ package: '..' }],
                include: ['*.san']
            })
        );
        const run = spawnSync(
            process.execPath,
            [
                'node_modules/typescript/bin/tsc',
                '-p',
                dir,
                '--runExternalCode',
                '--noEmit',
                '--pretty',
                'false',
                '--locale',
                'en'
            ],
            { encoding: 'utf8', timeout: 15000 }
        );
        if (run.error) throw run.error;
        const output = run.stdout + run.stderr;
        assert.equal(run.status, errors.length ? 2 : 0, output);
        // TypeScript may indent several lines of detail under one diagnostic.
        const lines = output
            .trim()
            .split(/\r?\n(?!\s)/)
            .filter(Boolean);
        assert.equal(lines.length, errors.length, output);
        errors.forEach((expected, i) => assert.ok(lines[i]?.includes(expected), output));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function component(script: string, markup: string) {
    return `<template>\n${markup}\n</template>\n<script lang="ts">\n${script}\n</script>`.replaceAll(
        '\n',
        '\r\n'
    );
}

const options = "{ initData() { return { user: { name: 'San' } }; } }";
const data = '{ user: { name: string } }';
const factory = "import { defineComponent } from 'san';";
const base = "import { Component } from 'san';";

for (const script of [
    `${factory} export default defineComponent(${options});`,
    `import san from 'san'; export default san.defineComponent(${options});`,
    `import * as S from 'san'; export const App = S.defineComponent(${options});`,
    `import { defineComponent as make } from 'san'; const App = make(${options}); export default App;`,
    `${factory} const App = defineComponent(${options}); export { App as View };`,
    `${factory} export const Other = defineComponent({}); export default defineComponent(${options});`,
    `${base} export default class extends Component<${data}> {}`,
    `import { Component as Base } from 'san'; export class App extends Base<${data}> {}`,
    `import * as S from 'san'; class App extends S.Component<${data}> {} export { App as default };`
]) {
    test('resolves ' + script, () => {
        const source = component(script, '<!-- {{ user.bad }} -->中文👋 {{ user.bad }} {{ user.bad }}');
        check(source, [
            "Example.san(2,37): error TS2339: Property 'bad'",
            "Example.san(2,52): error TS2339: Property 'bad'"
        ]);
        check(source.replaceAll('.bad', '.name'));
    });
}

test('rejects unrelated bindings, type-only imports and ambiguous component exports', () => {
    for (const script of [
        "import { defineComponent } from 'elsewhere'; export default defineComponent({});",
        "import san from 'elsewhere'; export default san.defineComponent({});",
        "import type { Component } from 'san'; export default class App extends Component {}",
        "import { Component } from 'elsewhere'; export class App extends Component {}",
        'function defineComponent() {} export default defineComponent();',
        'const { defineComponent } = other; export default defineComponent({});',
        "import { type defineComponent } from 'san'; export default defineComponent({});",
        "import { Component } from 'san'; class X implements Component {} export default X;",
        `${factory} export const A = defineComponent({}), B = defineComponent({});`,
        `${factory} export const A = defineComponent({}); export default {};`,
        `${base} class App extends Component {} export type { App };`
    ])
        check(component(script, '{{ user }}'), ['Example.san(4,19): error san1002']);
});

test('class data, concrete defaults, static computed values and methods share the template', () => {
    const script = `${base}
export default class App extends Component<{ user?: { name: string }, id: number }> {
    initData() { return { id: 1, local: { label: 'San' } }; }
    static computed = { summary: () => ({ count: 1 }) };
    save(id: number) { return id; }
}`;
    const markup = `{{ user.name }}
<div s-if="user">{{ user.name }}</div>
{{ local.bad }} {{ summary.bad }}
<button on-click="save(local.label)">{{ save(summary.count) }}</button>`;
    check(component(script, markup), [
        'Example.san(2,4): error TS18048',
        "Example.san(4,10): error TS2339: Property 'bad'",
        "Example.san(4,28): error TS2339: Property 'bad'",
        "Example.san(5,24): error TS2345: Argument of type 'string'"
    ]);
    check(
        component(
            script,
            markup
                .slice(markup.indexOf('<div'))
                .replace('local.bad', 'local.label')
                .replace('summary.bad', 'summary.count')
                .replace('save(local.label)', 'save(id)')
        )
    );
});

test('explicit factory generic keeps options, method calls and computed overrides typed', () => {
    const script = `${factory}
interface Data { id: number; title?: string; total: string }
export const App = defineComponent<Data>({
    initData() { return { id: 2, total: 'old', extra: 3 }; },
    computed: { total() { return this.data.get('id') * 2; }, info() { return { name: 'San' }; } },
    save(id: number) { return id; }
});`;
    const markup = `{{ title.length }} {{ info.bad }}
{{ save(info.name) }} {{ save(total) }} {{ save(extra) }}
{{ total.length }} {{ missing(id) }}`;
    check(component(script, markup), [
        'Example.san(2,4): error TS18048',
        "Example.san(2,28): error TS2339: Property 'bad'",
        "Example.san(3,9): error TS2345: Argument of type 'string'",
        "Example.san(4,10): error TS2339: Property 'length'",
        "Example.san(4,23): error TS2339: Property 'missing'"
    ]);
    check(
        component(
            script,
            '<b s-if="title">{{ title.length }} {{ info.name }} {{ save(total) }} {{ save(extra) }}</b>'
        )
    );
});

test('dataTypes distinguish optional and required fields, including nested checkers', () => {
    const script = `import { defineComponent, DataTypes as D } from 'san';
export default defineComponent({
    dataTypes: {
        title: D.string, id: D.number.isRequired,
        rows: D.arrayOf(D.shape({ name: D.string.isRequired })).isRequired,
        local: D.string
    },
    initData() { return { local: 1 }; },
    save(id: number) { return id; }
});`;
    const markup = `{{ title.length }}
{{ save(id) }} {{ save(local) }} {{ id.length }}
<i s-for="row in rows">{{ row.bad }} {{ save(row.name) }}</i>`;
    check(component(script, markup), [
        'Example.san(2,4): error TS18048',
        "Example.san(3,40): error TS2339: Property 'length'",
        "Example.san(4,31): error TS2339: Property 'bad'",
        "Example.san(4,46): error TS2345: Argument of type 'string'"
    ]);
    check(
        component(
            script,
            '<i s-if="title">{{ title.length }} {{ save(id) }} {{ save(local) }} {{ rows[0].name }}</i>'
        )
    );
});

test('static dataTypes work without initData and unrelated checkers do not invent field types', () => {
    const script = `import san from 'san';
const D = { string: san.DataTypes.string };
export default class App extends san.Component {
    static dataTypes = { title: san.DataTypes.string.isRequired, other: D.string };
}`;
    check(component(script, '{{ title.bad }} {{ other.bad }}'), [
        "Example.san(2,10): error TS2339: Property 'bad'",
        'Example.san(2,20): error TS18046'
    ]);
    check(component(script, '{{ title.length }} {{ other }}'));
});

test('inferred computed return values are readonly and take precedence over defaults', () => {
    const script = `${factory}
export default defineComponent({
    initData: () => ({ count: 'old' }),
    computed: { count: () => 1, profile() { return { name: 'San' }; } }
});`;
    check(component(script, '<input value="{=count=}">{{ count.length }} {{ profile.bad }}'), [
        "Example.san(2,17): error TS2540: Cannot assign to 'count'",
        "Example.san(2,35): error TS2339: Property 'length'",
        "Example.san(2,56): error TS2339: Property 'bad'"
    ]);
    check(component(script, '{{ count + 1 }} {{ profile.name }}'));
});

test('explicit data wins over narrower defaults and preserves script diagnostics', () => {
    const script = `import { defineComponent as make } from 'san';
export default make<{ id: number | string }>({
    initData() { return { id: 1 }; },
    save(id: number) { return id; }
});
const invalid: number = 'no';`;
    check(component(script, '{{ save(id) }}'), [
        'Example.san(10,7): error TS2322',
        'Example.san(2,9): error TS2345'
    ]);
    check(component(script.replace(" = 'no'", ' = 1'), '{{ save(1) }}'));
});

test('initData return type retains optional fields without an explicit generic', () => {
    const script = `${factory}
export default defineComponent({
    initData(): { user?: { name: string } } { return {}; }
});`;
    check(component(script, '{{ user.name }}'), ['Example.san(2,4): error TS18048']);
    check(component(script, '<div s-if="user">{{ user.name }}</div>'));
});

const filtered = `${factory}
export default defineComponent<{ name: string, id: number, rows: { label: string }[] }>({
    filters: {
        size(text: string) { return text.length; },
        prefix(text: string, n: number) { return text.slice(0, n); },
        show(value: number) { return String(value); }
    }
});`;

test('filter inputs, argument types and arity point to their original tokens', () => {
    const markup = `{{ id | size }}
{{ name | prefix(name) }}
{{ name | prefix }}
{{ name | size(id) }}
{{ 42 | size }}`;
    check(component(filtered, markup), [
        "Example.san(2,4): error TS2345: Argument of type 'number'",
        "Example.san(3,18): error TS2345: Argument of type 'string'",
        'Example.san(4,11): error TS2554: Expected 2 arguments, but got 1',
        'Example.san(5,16): error TS2554: Expected 1 arguments, but got 2',
        "Example.san(6,4): error TS2345: Argument of type 'number'"
    ]);
    check(component(filtered, '{{ name | size }} {{ name | prefix(id) }} {{ 42 | show }}'));
});

test('filter chains check the receiving filter in repeated attributes and loop bodies', () => {
    const markup = `<!-- {{ name | size | size }} -->中文👋
<i s-for="row, i in rows" title="{{ row.label | size | size }}">
{{ row.label || name | prefix(i) | size | size }}
{{ row.label | prefix(row.bad) | size | show }}
</i>`;
    check(component(filtered, markup), [
        "Example.san(3,56): error TS2345: Argument of type 'number'",
        "Example.san(4,43): error TS2345: Argument of type 'number'",
        "Example.san(5,27): error TS2339: Property 'bad'"
    ]);
    check(component(filtered, markup.replaceAll('size | size', 'size | show').replace('row.bad', 'i')));
});

test('static class filters keep inferred returns and unregistered pipes still check arguments', () => {
    const script = `${base}
export default class extends Component<{ id: number }> {
    static filters = {
        text: (id: number) => String(id),
        double: (n: number) => n * 2
    };
}`;
    check(component(script, '{{ id | text | double }} {{ id | external(id.bad) }}'), [
        "Example.san(2,16): error TS2345: Argument of type 'string'",
        "Example.san(2,46): error TS2339: Property 'bad'"
    ]);
    check(component(script, '{{ id | double | text }} {{ id | external(id) }}'));
});

test('script edits resolve filters again without mutating the cached template or its ranges', t => {
    const skipped: string[][] = [];
    let parses = 0;
    const mapper = createContentMapper({
        createPipeline(ts) {
            const pipeline = createIRPipeline(ts);
            return {
                ...pipeline,
                compileTemplate(...args) {
                    parses++;
                    return pipeline.compileTemplate(...args);
                }
            };
        },
        codegen: [
            ir => {
                skipped.push(
                    ir.skipped.map(range => {
                        assert.equal(range.reason, 'filter');
                        return ir.content.slice(
                            ir.offsets.template + range.start,
                            ir.offsets.template + range.end
                        );
                    })
                );
                return [];
            }
        ]
    });
    t.onTestFinished(mapper.dispose);
    const projectHandle = 'filters';
    mapper.openProject({
        projectHandle,
        compilerOptions: {},
        configFileName: resolve('playground/tsconfig.json')
    });
    const markup = '<!-- 中文👋 {{ name | size }} -->{{ name | size | other }}';
    const unknown = filtered.replace('size(text', 'count(text');
    for (const script of [unknown, filtered, unknown]) {
        const content = component(script, markup);
        const result = mapper.transform({ projectHandle, fileName: resolve('Example.san'), content });
        assert.equal(result.diagnostics, undefined);
        assert.equal(result.text.includes('__san_filters.size('), script === filtered);
        let previous = 0;
        for (const [start, length, original, size, kind] of result.mappings) {
            assert.ok(start >= previous && length > 0);
            previous = start + length;
            assert.ok(original >= 0 && original + size <= content.length);
            if (kind === 0)
                assert.equal(result.text.slice(start, previous), content.slice(original, original + size));
        }
        if (script === filtered) {
            assert.ok(
                result.mappings.some(
                    ([, , start, size]) => start === content.indexOf('size | other') && size === 4
                )
            );
        }
    }
    assert.deepEqual(skipped, [['size', 'other'], ['other'], ['size', 'other']]);
    assert.equal(parses, 1);
});

test('literal enum and union checkers constrain method arguments without initData', () => {
    const script = `import * as S from 'san';
export default S.defineComponent({
    dataTypes: {
        mode: S.DataTypes.oneOf(['small', 'large']).isRequired,
        key: S.DataTypes.oneOfType([S.DataTypes.number, S.DataTypes.string]).isRequired,
        ids: S.DataTypes.arrayOf(S.DataTypes.number.isRequired).isRequired
    },
    resize(size: 'small' | 'large') { return size; },
    read(id: number) { return id; }
});`;
    check(component(script, '{{ read(key) }} {{ read(mode) }}'), [
        'Example.san(2,9): error TS2345',
        'Example.san(2,25): error TS2345'
    ]);
    check(component(script, '{{ resize(mode) }} {{ read(ids[0]) }}'));
});

test('inferred filters keep optional arguments and type checks on both sides of an unknown pipe', () => {
    const script = `${factory}
function label(id: number, prefix = '') { return prefix + id; }
export default defineComponent({
    initData() { return { id: 1, name: 'San' }; },
    filters: {
        label,
        increment(n: number) { return n + 1; }
    }
});`;
    const invalid = '{{ id | label | increment }} {{ id | external(name.bad) | label(id) }}';
    const valid = '{{ id | increment | label }} {{ name | external(id) | label(name) }}';
    const errors = [
        "Example.san(2,17): error TS2345: Argument of type 'string'",
        "Example.san(2,52): error TS2339: Property 'bad'",
        "Example.san(2,65): error TS2345: Argument of type 'number'"
    ];
    const inline = script
        .replace("function label(id: number, prefix = '') { return prefix + id; }", '')
        .replace('label,', "label(id: number, prefix: string = '') { return prefix + id; },");
    for (const source of [script, inline]) {
        check(component(source, invalid), errors);
        check(component(source, valid));
    }
});
