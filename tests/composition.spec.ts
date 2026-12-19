import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { createProject, sfc } from './tsc.js';

const setup = `import san from 'san';
import { defineComponent as define, data as state, computed, method, filters } from 'san-composition';
export default define(ctx => {
    type User = { id: number };
    const user = state<User | null>('user', null);
    state('row', { id: 1 });
    const scale = 2;
    computed('twice', () => (user.get()?.id ?? 0) * scale);
    method('save', (id: number) => ctx?.fire('save', id));
    filters({ label(n: number) { return String(n); } });
}, san);`;

test('checks composition registrations in their local scope and preserves explicit proxy types', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    const template = `<div s-if="user">{{ user.bad }}</div>
{{ user.id }} {{ row.bad }} {{ twice.bad }}
<button on-click="save('x')">{{ 'x' | label }}</button>`;
    check({ 'App.san': sfc(template, setup) }, [
        "App.san(2,26): error TS2339: Property 'bad'",
        'App.san(3,4): error TS18047:',
        "App.san(3,22): error TS2339: Property 'bad'",
        "App.san(3,38): error TS2339: Property 'bad'",
        'App.san(4,24): error TS2345:',
        'App.san(4,33): error TS2345:'
    ]);
    check({
        'App.san': sfc(
            `<div s-if="user">{{ user.id }}</div>
<button on-click="save(row.id)">{{ twice | label }}</button>`,
            setup
        )
    });
});

test('uses namespace registrations, templateOptions and explicit public props across San files', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    const imports = `import san from 'san';
import * as api from 'san-composition';`;
    const child = sfc(
        '{{ count }} {{ label }}',
        `${imports}
export default api.defineComponent<{ count: number }>(() => {
    api.data('label', 'San');
}, san);`
    );
    const parent = `${imports}
import Card from './Card.san';
export const App = api.defineComponent(function () {
    api.templateOptions({ delimiters: ['[[', ']]'] });
    api.components('x-card', Card);
    api.computed<number>('count', () => 1);
    api.method({ pick(id: number) { return id; } });
    api.filters('size', (s: string) => s.length);
}, san);`;
    check(
        {
            'Card.san': child,
            'App.san': sfc(
                `<x-card count="[[ 'bad' ]]" label="private"/>
[[ pick('x') ]] [[ count | size ]] {{ ignored }}`,
                parent
            )
        },
        [
            'App.san(2,19): error TS2345:',
            'App.san(2,29): error TS2345:',
            'App.san(3,9): error TS2345:',
            'App.san(3,20): error TS2345:'
        ]
    );
    check({ 'App.san': sfc(`<x-card count="[[ pick(count) ]]"/>[[ 'San' | size ]]`, parent) });
});

test('ignores shadowed, nested and dynamic registrations and maps script errors once', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    const script = `import san from 'san';
import { defineComponent, data, method } from 'san-composition';
export default defineComponent(() => {
    const method = (_: string, fn: () => number) => fn();
    method('local', () => 1);
    const key = 'dynamic';
    data(key, 1);
    function later() { data('nested', 2); }
    data<number>('count', 'wrong');
}, san);`;
    check({ 'App.san': sfc('{{ local() }} {{ dynamic }} {{ nested }}', script) }, [
        'App.san(13,27): error TS2345:',
        "App.san(2,4): error TS2339: Property 'local'",
        "App.san(2,18): error TS2339: Property 'dynamic'",
        "App.san(2,32): error TS2339: Property 'nested'"
    ]);
    check({ 'App.san': sfc('{{ count }}', script.replace("'wrong'", '1')) });
});

test('keeps creator-local registrations out of the public component declaration', () => {
    const { dir, check } = createProject({
        declaration: true,
        emitDeclarationOnly: true,
        outDir: 'types',
        rootDir: '.'
    });
    check({
        'Card.san': sfc(
            '{{ user && user.id }} {{ title }}',
            setup.replace('define(ctx', 'define<{ title: string }>(ctx')
        )
    });
    const declaration = readFileSync(dir + '/types/Card.d.san.ts', 'utf8');
    expect(declaration).toContain('title: string');
    expect(declaration).not.toMatch(/creator|user|twice|scale|save|label/);
});

test('retains typed data when implicit any is allowed', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true, noImplicitAny: false });
    check({ 'App.san': sfc('{{ row.bad }} {{ twice.bad }} {{ user && user.bad }}', setup) }, [
        "App.san(2,8): error TS2339: Property 'bad'",
        "App.san(2,24): error TS2339: Property 'bad'",
        "App.san(2,47): error TS2339: Property 'bad'"
    ]);
});

test('preserves contextual callback parameters and earlier declarators in the creator', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    const script = `import san from 'san';
import { defineComponent, data, method, filters } from 'san-composition';
export default defineComponent(() => {
    const n = 1, count = data('count', n);
    data('rows', []);
    method('send', value => count.set(value));
    filters({ label(value) { return String(value); } });
}, san);`;
    check({ 'App.san': sfc('<button on-click="send(count)">{{ rows.length | label }}</button>', script) });
});
