import test from 'node:test';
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
        const lines = output.trim().split(/\r?\n/).filter(Boolean);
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
