import { test } from 'vitest';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const sample = readFileSync(new URL('./fixtures/fields.san', import.meta.url), 'utf8');
const valid = sample.replace('agee', 'age').replace('item.foo', 'item.title');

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

test('maps both diagnostics across comments, emoji and CRLF', () => {
    check(sample.replace(/\r?\n/g, '\r\n'), [
        "Example.san(5,28): error TS2551: Property 'agee'",
        "Example.san(9,25): error TS2339: Property 'foo'"
    ]);
});

test('accepts corrected fields', () => check(valid));

test('preserves script diagnostics', () => {
    check(valid.replace('import {', 'const n: number = "x";\nimport {'), ['Example.san(16,7): error TS2322']);
});

test('nested loops respect inner and outer scopes', () => {
    check(
        valid
            .replace("title: 'Hello'", "title: 'Hello', children: [{ value: 1 }]")
            .replace(
                '{{ item.title }}',
                '<b s-for="child in item.children">{{ child.value }} {{ item.title }}</b>'
            )
    );
});

test('loop binding may shadow the outer binding used by its iterable', () => {
    check(
        valid
            .replace("title: 'Hello'", "title: 'Hello', children: [{ value: 1 }]")
            .replace('{{ item.title }}', '<b s-for="item in item.children">{{ item.value }}</b>')
    );
});

test('a comment that resembles an export does not break the script', () => {
    check(valid.replace('export default', '// export default defineComponent({})\nexport default'));
});

function component(markup: string) {
    return `<template>\n${markup}\n</template>
<script lang="ts">
import { defineComponent } from 'san';
export default defineComponent({
    initData() {
        return {
            user: null as { name: string } | null,
            list: [{ title: 'San', id: 1 }],
            selected: 0,
            fallback: 'anonymous'
        };
    },
    label(id: number) { return String(id); }
});
</script>`;
}

test('San conditions narrow nullable fields in their own branches', () => {
    check(
        component(`<div s-if="user">{{ user.name }}</div>
<div s-else-if="selected > 0">{{ fallback }}</div>
<div s-else>{{ user.name }}</div>`),
        ['Example.san(4,16): error TS18047']
    );
});

test('loop aliases, trackby, method calls and computed keys share the right scope', () => {
    check(
        component(`<li s-for="item, i in list trackby item.id">
    {{ label(i) }} {{ item.title }} {{ list[i].title }}
    {{ selected === i ? list[selected].title : fallback }}
</li>`)
    );
});

test('dynamic keys, binary operands, index types and trackby retain their exact positions', () => {
    check(
        component(`<li s-for="item, i in list trackby item.wrong">
    {{ list[i].wrong + item.wrong }}
    {{ i.wrong }}
</li>`),
        [
            'Example.san(2,41): error TS2339',
            'Example.san(3,16): error TS2339',
            'Example.san(3,29): error TS2339',
            'Example.san(4,10): error TS2339'
        ]
    );
});

test('maps attributes, bindings and the input of a filter without treating filters as data', () => {
    check(
        component(`<!--👋 {{ list[0].wrong }}--><div title="{{ list[0].wrong }}">
    <input value="{=list[0].wrong=}">
    {{ list[0].wrong | upper }}
</div>`),
        [
            'Example.san(2,53): error TS2339',
            'Example.san(3,29): error TS2339',
            'Example.san(4,16): error TS2339'
        ]
    );
});

test('San syntax errors become diagnostics in the component', () => {
    check(component('<div s-for="item in"></div>'), ['Example.san(2,13): error san1003']);
});

test('template calls check component method parameters', () => {
    check(component('<p>{{ label(fallback) }}</p>'), ['Example.san(2,13): error TS2345']);
});

test('the same invalid field is checked in both sides of a ternary', () => {
    check(component('<p>{{ selected > 0 ? list[0].bad : list[1].bad }}</p>'), [
        'Example.san(2,30): error TS2339',
        'Example.san(2,44): error TS2339'
    ]);
});

test('array literals infer loop items and preserve checks in the loop body', () => {
    const markup = `<section s-if="user">
<div s-for="item in [user]">{{ user.typo }} {{ item.typo }}</div>
</section>`;
    check(component(markup), [
        "Example.san(3,37): error TS2339: Property 'typo'",
        "Example.san(3,53): error TS2339: Property 'typo'"
    ]);
    check(component(markup.replaceAll('typo', 'name')));
});

test('nested object values, spreads, shorthand and computed indexes keep their source positions', () => {
    const markup = `<li s-for="item in [...list, { ...list[selected], title: label(selected) }]">
<!-- 中文 👋 -->{{ { item, fallback, key: [item.wrong, list[selected.bad].wrong] } }}
{{ { title: selected ? fallback : item.title, nested: { ...item, selected } } }}
{{ item.wrong }}
</li>`;
    check(component(markup).replaceAll('\n', '\r\n'), [
        "Example.san(3,47): error TS2339: Property 'wrong'",
        "Example.san(3,68): error TS2339: Property 'bad'",
        "Example.san(3,73): error TS2339: Property 'wrong'",
        "Example.san(5,9): error TS2339: Property 'wrong'"
    ]);
    check(component(markup.replaceAll('wrong', 'title').replace('selected.bad', 'selected')));
});

test('show, html and bind use the surrounding guard and loop aliases', () => {
    const markup = `<div s-if="user">
<section s-for="item in list">
    <b s-show="user.typo && item.wrong"></b>
    <b san-html="{{ user.typo || item.wrong }}"></b>
    <b s-bind="{ title: user.typo, id: item.wrong }"></b>
</section>
</div>`;
    check(component(markup), [
        "Example.san(4,21): error TS2339: Property 'typo'",
        "Example.san(4,34): error TS2339: Property 'wrong'",
        "Example.san(5,26): error TS2339: Property 'typo'",
        "Example.san(5,39): error TS2339: Property 'wrong'",
        "Example.san(6,30): error TS2339: Property 'typo'",
        "Example.san(6,45): error TS2339: Property 'wrong'"
    ]);
    check(component(markup.replaceAll('typo', 'name').replaceAll('wrong', 'title')));
});

// San folds ![user] to false before expression locations are recovered.
function checkFallback(markup: string, positions: string[]) {
    const source = component(markup)
        .replace(
            'user: null as { name: string } | null,',
            "user: { name: 'San' }, rows: [{ name: 'San' }], maybe: null as { name: string } | null,"
        )
        .replaceAll('\n', '\r\n');
    check(
        source,
        positions.map(pos => `Example.san(${pos}): error TS2339: Property 'wrong'`)
    );
    check(source.replaceAll('.wrong', '.name'));
}

test('failed loops retain trackby, mixed reads and nested scopes without resolving aliases on ctx', () => {
    checkFallback(
        `<div s-for="row, i in (![user] ? rows : rows) trackby user.wrong">
    <!-- 中文 👋 {{ user.wrong }} -->{{ row.x + user.wrong }} {{ rows[i].name }}
    <i s-for="row in rows">{{ row.wrong }}</i>
    {{ i }} {{ row.again }}
</div>
<div s-for="row in rows">
    <b san-for="child in (![row] ? rows : rows)">{{ child.missing }} {{ $index }} {{ row.wrong }}</b>
</div>
{{ user.wrong }}`,
        ['2,60', '3,52', '4,35', '8,90', '10,9']
    );
});

test('unconverted if and elif retain all branches and narrowing from the other conditions', () => {
    checkFallback(
        `<p s-if="{{ ![user] }}">{{ user.wrong }}</p>
<p s-elif="maybe">{{ maybe.name }} {{ user.wrong }}</p>
<p s-else-if="![rows]">{{ user.wrong }}</p>
<p s-elif="user.wrong">{{ user.name }}</p>
<p s-else>{{ user.wrong }}</p>
<b s-if="!maybe"></b><b san-elif="![user]">{{ maybe.name }}</b><b s-else>{{ maybe.name }}</b>`,
        ['2,33', '3,44', '4,32', '5,17', '6,19']
    );
});

function events(markup: string) {
    return component(markup).replace(
        'label(id: number)',
        `clickHandler(e: MouseEvent) { return e.clientX; },
    keyHandler(e: KeyboardEvent) { return e.key; },
    noArgs() {},
    label(id: number)`
    );
}

test('event modifiers preserve handler, argument and explicit $event locations within loops', () => {
    const markup = `<div s-if="user">
<button s-for="item, i in list" on-click="stop:prevent:missingMethod(user.typo, item.wrong, i)"></button>
<button on-click="capture:label(fallback)"></button>
<button on-click="label($event.wrong)"></button>
<input on-keydown="keyHandler($event)">
</div>`;
    check(events(markup), [
        "Example.san(3,56): error TS2339: Property 'missingMethod'",
        "Example.san(3,75): error TS2339: Property 'typo'",
        "Example.san(3,86): error TS2339: Property 'wrong'",
        "Example.san(4,33): error TS2345: Argument of type 'string'",
        "Example.san(5,32): error TS2339: Property 'wrong'"
    ]);
    check(
        events(markup)
            .replace('missingMethod(user.typo, item.wrong, i)', 'label(user.name ? item.id : i)')
            .replace('label(fallback)', 'label(selected)')
            .replace('$event.wrong', '$event.clientX')
    );
});

test('bare handlers receive a typed event while explicit empty calls receive no arguments', () => {
    const markup = `<button on-click="stop:label"></button>
<button on-click="clickHandler()"></button>
<button on-click="noArgs"></button>
<input on-keydown="prevent:keyHandler">`;
    check(events(markup), [
        "Example.san(2,24): error TS2345: Argument of type '(id: number) => string'",
        'Example.san(3,19): error TS2554: Expected 1 arguments, but got 0'
    ]);
    check(events(markup).replace('stop:label', 'stop:clickHandler').replace('clickHandler()', 'noArgs()'));
});

test('two-way bindings check writable targets once and preserve narrowing', () => {
    const markup = `<section s-if="user">
<input value="{=user.name=}">
<input value="{=list[selected].title=}">
<input value="{=list[0].wrong=}">
<input value="{=label(selected)=}">
{{ user.name }}
</section>`;
    check(component(markup).replace('name: string', 'readonly name: string'), [
        "Example.san(3,22): error TS2540: Cannot assign to 'name'",
        "Example.san(5,25): error TS2339: Property 'wrong'",
        'Example.san(6,17): error TS2364'
    ]);
    check(component(markup.replace('wrong', 'title').replace('label(selected)', 'fallback')));
});

test('filter arguments and logical OR keep separate ranges through quotes, calls and nested literals', () => {
    const markup = `<section s-if="user">
<div s-for="item, i in list" title="{{ item.wrong || fallback | format(user.typo) }}">
{{ user.name || item.wrong | format('a,b|c', label(i), { x: [item.id, item.wrong] }) | next(user.typo || fallback) }}
{{ ![user] | format(![item], user.typo) }}
</div>
</section>`;
    check(component(markup), [
        "Example.san(3,45): error TS2339: Property 'wrong'",
        "Example.san(3,77): error TS2339: Property 'typo'",
        "Example.san(4,22): error TS2339: Property 'wrong'",
        "Example.san(4,76): error TS2339: Property 'wrong'",
        "Example.san(4,98): error TS2339: Property 'typo'",
        "Example.san(5,35): error TS2339: Property 'typo'"
    ]);
    check(component(markup.replaceAll('wrong', 'title').replaceAll('typo', 'name')));
});

test('loop item bindings are writable, and the default index is local to the loop', () => {
    const markup = `<div s-for="item in list">
<input value="{=item=}">
<button on-click="label($index)">{{ list[$index].wrong }}</button>
</div>
{{ $index }}`;
    check(component(markup), [
        "Example.san(4,50): error TS2339: Property 'wrong'",
        "Example.san(6,4): error TS2339: Property '$index'"
    ]);
    check(component(markup.replace('.wrong', '.title').replace('{{ $index }}', '{{ selected }}')));
});

test('unconverted trackby and show preserve item checks and event scope ends at the handler', () => {
    const markup = `<button s-for="item in list trackby item[![list] ? 0 : 1]" s-show="![item]" on-click="label($event.clientX)">
{{ item.wrong }} {{ $event }}
</button>`;
    check(component(markup), [
        "Example.san(3,9): error TS2339: Property 'wrong'",
        "Example.san(3,21): error TS2339: Property '$event'"
    ]);
    check(component(markup.replace('wrong', 'title').replace('{{ $event }}', '{{ selected }}')));
});
