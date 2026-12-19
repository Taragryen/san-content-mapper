import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContentMapper } from 'san-content-mapper/mapper';
import { expect, onTestFinished, test } from 'vitest';

function sfc(template: string, script: string) {
    return `<template>\n${template}\n</template>\n<script lang="ts">\n${script}\n</script>`.replaceAll(
        '\n',
        '\r\n'
    );
}

// Keep the same project and rewrite only the files changed by each step.
function project() {
    const dir = mkdtempSync('.fixture-');
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
        dir + '/tsconfig.json',
        JSON.stringify({
            compilerOptions: {
                strict: true,
                noEmit: true,
                skipLibCheck: true,
                paths: { '@child': ['./Child.san'] }
            },
            contentMappers: [{ package: '..' }],
            include: ['*.san']
        })
    );
    return (files: Record<string, string>, errors: string[] = []) => {
        for (const [file, source] of Object.entries(files)) writeFileSync(dir + '/' + file, source);
        const run = spawnSync(
            process.execPath,
            [
                'node_modules/typescript/bin/tsc',
                '-p',
                dir,
                '--runExternalCode',
                '--pretty',
                'false',
                '--locale',
                'en'
            ],
            { encoding: 'utf8', timeout: 15000 }
        );
        if (run.error) throw run.error;
        const output = run.stdout + run.stderr;
        const lines = output.split(/\r?\n/).filter(line => line && !/^\s/.test(line));
        expect(lines, output).toEqual(errors.map(error => expect.stringContaining(error)));
        expect(run.status, output).toBe(errors.length ? 2 : 0);
    };
}

const factory = "import { defineComponent, DataTypes } from 'san';";
function parent(template: string) {
    return sfc(
        template,
        `${factory}
import Card from './Child.san';
export default defineComponent({
    components: { 'x-card': Card },
    initData() { return { count: 1, label: 'San' }; },
    save(n: number) { return n; },
    text(s: string) { return s; }
});`
    );
}

test('checks required, mistyped and unknown props separately at the parent tag, value and key', () => {
    const check = project();
    const child = sfc(
        '<div/>',
        `${factory}
export default defineComponent({ dataTypes: {
    itemId: DataTypes.number.isRequired, active: DataTypes.bool, title: DataTypes.string
} });`
    );
    check(
        {
            'Child.san': child,
            'Parent.san': parent(`<!-- <x-card/> -->中文👋 <x-card />
<x-card item-id="{{ label }}" active title="hi"/>
<x-card item-id="1" other="{{ count }}" />
<x-card item-id="{{ count }}" title="{{ count }}" />`)
        },
        [
            `Parent.san(2,25): error TS2741: Property '"itemId"' is missing`,
            "Parent.san(3,21): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'",
            "Parent.san(4,18): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'",
            `Parent.san(4,21): error TS2345: Argument of type '"other"' is not assignable to parameter of type '"active" | "itemId" | "title"'`,
            "Parent.san(5,41): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'"
        ]
    );
    check({
        'Parent.san': parent(`<x-card item-id="{{ count }}" active title="Hi {{ label }}" class="ok"/>
<x-card prop-item-id="{{ 1 }}" active="{{ false }}" />
<x-card item-id="{=count=}" s-show="count" />`)
    });
});

test('resolves a named export through paths and rechecks the unchanged parent after child edits', () => {
    const check = project();
    const child = (type: string) =>
        sfc(
            '<div/>',
            `${factory}
type Props = { value: ${type}, hint?: string };
const View = defineComponent<Props>({});
export { View as Child };`
        );
    check({
        'Child.san': child('number'),
        'Parent.san': sfc(
            '<x-card value="{{ 1 }}"/>',
            `import { Component } from 'san';
import { Child as Card } from '@child';
const registry = { 'x-card': Card };
export default class Parent extends Component { static components = registry; }`
        )
    });
    check({ 'Child.san': child('string') }, [
        "Parent.san(2,19): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'"
    ]);
    check({ 'Child.san': child('number') });
});

test('uses class data and preserves loop narrowing, checking other expressions with open contracts', () => {
    const check = project();
    const child = sfc(
        '<div/>',
        `import { Component } from 'san';
export default class Child extends Component<{ value: number }> {}`
    );
    check(
        {
            'Child.san': child,
            'Parent.san': parent(`<x-card s-for="n in [count]" value="{{ n }}" />
<x-card value="{{ label }}"/>`)
        },
        [
            "Parent.san(3,19): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'"
        ]
    );
    check({ 'Parent.san': parent('<x-card s-bind="{{ {value: count} }}" />') });
    check(
        {
            'Child.san': sfc(
                '<div/>',
                `${factory} export default defineComponent({ initData() { return { local: 1 }; } });`
            ),
            'Parent.san': parent('<x-card anything="yes" other="{{ missing }}"/>')
        },
        ["Parent.san(2,34): error TS2339: Property 'missing'"]
    );
});

test('checks declared passthrough props and preserves unrelated static members and constructors', () => {
    const check = project();
    const child = sfc(
        '<div/>',
        `import { Component } from 'san';
export default class Child extends Component<{ id: number; class?: string }> {
    static __san_contract = 1;
    constructor() { super(); }
}`
    );
    check({
        'Child.san': child,
        'Parent.san': parent('<x-card id="{{ count }}" class="example" style="color:red"/>').replace(
            'export default',
            'const n: number = Card.__san_contract; export default'
        )
    });
    check({ 'Parent.san': parent('<x-card id="bad" />') }, [
        "Parent.san(2,13): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'"
    ]);
});

test('checks two-way paths once on components and ordinary DOM inputs', () => {
    const check = project();
    check(
        {
            'Child.san': sfc('<div/>', `${factory} export default defineComponent<{count: number}>({});`),
            'Parent.san': parent(`<x-card count="{=missing=}"/>
<input value="{=missing=}"/>
<x-card count="{=label=}"/>`)
        },
        [
            "Parent.san(2,18): error TS2339: Property 'missing'",
            "Parent.san(3,17): error TS2339: Property 'missing'",
            "Parent.san(4,18): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'"
        ]
    );
    check({
        'Parent.san': parent('<x-card count="{=count=}" id="pass-through"/><input value="{=label=}"/>')
    });
});

test('checks explicit and implicit custom payloads and keeps DOM events on unregistered tags', () => {
    const check = project();
    const child = sfc(
        '<div/>',
        `${factory}
interface Selection { id: number }
export default defineComponent({
    pick(item: Selection) { this.fire('pick', item); },
    commit(value: number) { this.fire<number>('commit', value); },
    ready() { this.fire('ready'); }
});`
    );
    check(
        {
            'Child.san': child,
            'Parent.san': parent(`<x-card on-pick="save($event.bad)" on-commit="text"/>
<x-card on-commit="text($event)" on-ready="save($event)" />
<button on-click="save($event.bad)"/>
<other on-input="save($event.bad)"/>`)
        },
        [
            "Parent.san(2,30): error TS2339: Property 'bad' does not exist on type 'Selection'",
            "Parent.san(2,47): error TS2345: Argument of type '(s: string) => string' is not assignable to parameter of type '($event: number) => unknown'",
            "Parent.san(3,25): error TS2345: Argument of type 'number'",
            "Parent.san(3,49): error TS2345: Argument of type 'undefined'",
            "Parent.san(4,31): error TS2339: Property 'bad' does not exist on type 'PointerEvent'",
            "Parent.san(5,30): error TS2339: Property 'bad' does not exist on type 'InputEvent'"
        ]
    );
    check({
        'Parent.san': parent(`<x-card on-pick="stop:save($event.id)" on-commit="save"/>
<button on-click="save($event.clientX)"/>
<x-card on-unknown="text($event.untyped)" />`)
    });
});

test('unknown custom payloads retain method, argument and independent data checks', () => {
    const check = project();
    check(
        {
            'Child.san': sfc(
                '<div/>',
                `${factory} export default defineComponent({
            emit(name: string) { this.fire(name, 123); }
        });`
            ),
            'Parent.san': parent(`<x-card on-change="missing($event.anything)" />
<x-card on-save="save(label)" on-tap="text(typo)" />`)
        },
        [
            "Parent.san(2,20): error TS2339: Property 'missing'",
            "Parent.san(3,23): error TS2345: Argument of type 'string'",
            "Parent.san(3,44): error TS2339: Property 'typo'"
        ]
    );
});

test('scoped default and named projections use the child slot type and end at the component', () => {
    const check = project();
    const child = sfc(
        `<slot var-entry="user">{{ entry.id }}</slot>
<slot name="header" var-item-id="{{ user.id }}"/>`,
        `${factory}
export default defineComponent({ initData() { return { user: { id: 1 } }; } });`
    );
    check(
        {
            'Child.san': child,
            'Parent.san': parent(`<x-card>
{{ entry.bad }} {{ itemId }}
<span slot="header">{{ text(itemId) }} {{ entry }}</span>
</x-card>
{{ entry }} {{ itemId }}`)
        },
        [
            "Parent.san(3,10): error TS2339: Property 'bad'",
            "Parent.san(3,20): error TS2339: Property 'itemId'",
            "Parent.san(4,29): error TS2345: Argument of type 'number'",
            "Parent.san(4,43): error TS2339: Property 'entry'",
            "Parent.san(6,4): error TS2339: Property 'entry'",
            "Parent.san(6,16): error TS2339: Property 'itemId'"
        ]
    );
    check({
        'Parent.san': parent(`<x-card>{{ save(entry.id) }}
<span slot="header" on-click="save(itemId)">{{ save(itemId) }}</span></x-card>`)
    });
});

test('slot vars read the enclosing loop and shadow outer names only in fallback content', () => {
    const check = project();
    const child = (markup: string) =>
        sfc(
            markup,
            `${factory} export default defineComponent({
        initData() { return { rows: [{ id: 1 }] }; }
    });`
        );
    const markup = `<slot s-for="row in rows" var-row="row.id" var-other="row.bad">
{{ row.id }}
</slot>
{{ other }}`;
    check({ 'Child.san': child(markup) }, [
        "Child.san(2,59): error TS2339: Property 'bad'",
        "Child.san(3,8): error TS2339: Property 'id' does not exist on type 'number'",
        "Child.san(5,4): error TS2339: Property 'other'"
    ]);
    check({
        'Child.san': child(
            markup
                .replace('row.bad', 'row.id')
                .replace('{{ row.id }}', '{{ row }}')
                .replace('{{ other }}', '')
        )
    });
});

test('nested components and loops shadow slot variables and restore each enclosing type', () => {
    const check = project();
    const markup = `<x-card>
{{ save(label) }}
<x-inner>{{ save(label) }}</x-inner>
<i s-for="label in ['loop']">{{ save(label) }}</i>
{{ text(label) }}
</x-card>
{{ save(label) }}`;
    const view = (source: string) =>
        parent(source)
            .replace('export default', "import Inner from './Inner.san'; export default")
            .replace("'x-card': Card", "'x-card': Card, 'x-inner': Inner");
    check(
        {
            'Child.san': sfc(
                '<slot s-for="entry in list" var-label="entry.id"/>',
                `${factory} export default defineComponent({ initData() { return {list: [{id:1}]}; } });`
            ),
            'Inner.san': sfc(
                '<slot var-label="title"/>',
                `import {Component} from 'san'; export default class Inner extends Component {
                initData() { return {title: 'inner'}; }
            }`
            ),
            'Parent.san': view(markup)
        },
        [
            "Parent.san(4,18): error TS2345: Argument of type 'string'",
            "Parent.san(5,38): error TS2345: Argument of type 'string'",
            "Parent.san(6,9): error TS2345: Argument of type 'number'",
            "Parent.san(8,9): error TS2345: Argument of type 'string'"
        ]
    );
    check({
        'Parent.san': view(
            markup
                .replaceAll('save(label)', 'text(label)')
                .replaceAll('\n{{ text(label) }}\n<x-inner>', '\n{{ save(label) }}\n<x-inner>')
                .replace('{{ text(label) }}\n</x-card>', '{{ save(label) }}\n</x-card>')
        )
    });
});

test('keeps known object fields, unions repeated fires and leaves local type names in their method', () => {
    const check = project();
    const child = sfc(
        '<div/>',
        `import {Component} from 'san';
export default class Card extends Component {
    initData() { return { label: 'ok' }; }
    pick(id: number) {
        type Private = {id:number};
        this.fire<Private>('local', {id});
        this.fire('pick', {id, label: this.data.get('label')});
        this.fire('many', 1);
        this.fire('many', 'two');
    }
}`
    );
    check(
        {
            'Child.san': child,
            'Parent.san': parent(`<x-card on-pick="text($event.id)" />
<x-card on-pick="save($event.label)" />
<x-card on-many="save($event)" />
<x-card on-local="text($event.dynamic)" />`)
        },
        [
            "Parent.san(2,23): error TS2345: Argument of type 'number'",
            "Parent.san(3,23): error TS2345: Argument of type 'string'",
            "Parent.san(4,23): error TS2345: Argument of type 'string | number'"
        ]
    );
    check({
        'Parent.san': parent('<x-card on-pick="text($event.label)" /><x-card on-pick="save($event.id)" />')
    });
});

test('rechecks the same parent after a child-only slot and event type change', () => {
    const check = project();
    const child = (value: string) =>
        sfc(
            '<slot s-bind="info" var-id="current"/>',
            `${factory}
export default defineComponent({
    initData() { return { current: ${value}, info: {id: false, title: 'ok'} }; },
    picked() { this.fire('pick', ${value}); }
});`
        );
    check({
        'Child.san': child('1'),
        'Parent.san': parent('<x-card on-pick="save($event)">{{ save(id) }} {{ text(title) }}</x-card>')
    });
    check({ 'Child.san': child("'a'") }, [
        "Parent.san(2,23): error TS2345: Argument of type 'string'",
        "Parent.san(2,40): error TS2345: Argument of type 'string'"
    ]);
    check({ 'Child.san': child('1') });
});

test('checks filter results as props without losing nested argument errors or branch guards', () => {
    const check = project();
    const view = (template: string) =>
        parent(template)
            .replace('count: 1', 'maybe: null as null | { id: number }, count: 1')
            .replace('components:', 'filters: { size(s: string) { return s.length; } }, components:');
    check(
        {
            'Child.san': sfc('<div/>', `${factory} export default defineComponent<{ title: string }>({});`),
            'Parent.san': view(`<x-card title="{{ label | size }}"/>
<x-card title="Hello {{ missing }}" />`)
        },
        [
            "Parent.san(2,27): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'",
            "Parent.san(3,25): error TS2339: Property 'missing'"
        ]
    );
    check({
        'Parent.san': view('<x-card s-if="maybe" title="{{ text(label) }}" on-change="save(maybe.id)" />')
    });
});

test('registry edits keep mapped expressions unique and slot exports follow the current template', () => {
    const mapper = createContentMapper();
    onTestFinished(mapper.dispose);
    const projectHandle = 'contracts';
    mapper.openProject({
        projectHandle,
        configFileName: resolve('playground/tsconfig.json'),
        compilerOptions: {}
    });
    const transform = (content: string) => {
        const result = mapper.transform({ projectHandle, fileName: resolve('Example.san'), content });
        expect(result.diagnostics).toBeUndefined();
        return result;
    };
    const source = parent(
        '<x-card id="{=count=}" title="Hi {{ label }}" on-tap="save($event.id)">{{ row }}</x-card>'
    );
    const native = source.replace("'x-card': Card", "'other': Card");
    for (const input of [native, source, native]) {
        const { text, mappings } = transform(input);
        expect(text.includes('type __san_PropsHere')).toBe(input === source);
        for (const word of ['count', 'label', 'row']) {
            const start = input.indexOf(word);
            expect(mappings.filter(([, , pos, size]) => pos <= start && start < pos + size)).toHaveLength(1);
        }
    }
    const child = sfc(
        '<slot s-for="item in list" var-row="item"/>',
        `${factory}
export default defineComponent({ initData(){return {list:[1]}}, pick(id:number) {
    this.fire('save', {id, label: 'ok', active: true, count: 1, data: this.data.get('list')});
} });`
    );
    expect(transform(child).text).toContain('slots: ReturnType<typeof __san_render>');
    expect(transform(child.replace('slot ', 'div ')).text).toContain('slots: never');
});
