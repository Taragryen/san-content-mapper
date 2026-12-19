import { resolve } from 'node:path';
import { createContentMapper } from 'san-content-mapper/mapper';
import { expect, onTestFinished, test } from 'vitest';
import { createProject, sfc } from './tsc.js';

function js(template: string, script: string) {
    return sfc(template, script).replace('lang="ts"', 'lang="js"');
}

test('JS object exports preserve script boundaries, method signatures and template offsets', () => {
    const { check } = createProject();
    const file = js(
        '<!-- {{ user.bad }} -->中文👋 {{ user.bad }}\n<button on-click="save(user.name, user.name)"/>',
        `// export default {}
export default {
    initData() { return { user: { name: "San" } }; },
    save(value) { return value; }
};
export const after = true;`
    );
    check({ 'App.san': file }, [
        "App.san(2,37): error TS2339: Property 'bad'",
        'App.san(3,35): error TS2554: Expected 1 arguments, but got 2'
    ]);
    check({ 'App.san': file.replaceAll('user.bad', 'user.name').replace(', user.name', '') });
});

test('JS diagnostics follow checkJs while script syntax and template diagnostics stay active', () => {
    const file = js(
        '{{ count.bad }}',
        'export default { initData() { return { count: 1 }; }, save() { return missing; } };'
    );
    const error = "App.san(2,10): error TS2339: Property 'bad'";
    const { check } = createProject();
    check({ 'App.san': file }, [error]);
    check({ 'App.san': file.replace('count: 1', 'count: ') }, ['App.san(5,48): error TS1109']);
    createProject({ noEmit: true, allowJs: true, checkJs: true }).check({ 'App.san': file }, [
        "App.san(5,71): error TS2304: Cannot find name 'missing'",
        error
    ]);
});

test('san-store aliases supply state keys while local defaults and computed properties keep their types', () => {
    const { check } = createProject();
    const view = js(
        '{{ remote.name }} {{ local.bad }} {{ total.bad }}\n{{ dynamic.id }} {{ missing }}',
        `import { connect as bind } from 'san-store';
export default bind.san({ remote: 'user', local: 'profile' }, {})({
    initData: function () { return { local: { id: 1 } }; },
    computed: { total() { return 1; } },
    attached() { this.data.set('dynamic.id', 2); }
});`
    );
    check({ 'App.san': view }, [
        "App.san(2,28): error TS2339: Property 'bad'",
        "App.san(2,44): error TS2339: Property 'bad' does not exist on type '1'",
        "App.san(3,21): error TS2339: Property 'missing'"
    ]);
    check({
        'App.san': view
            .replace('local.bad', 'local.id')
            .replace('total.bad', 'total')
            .replace('missing', 'remote')
    });
});

test('unrelated connectors and TypeScript object exports retain san1002', () => {
    const { check } = createProject();
    for (const binding of [
        "import { connect } from 'other';",
        "import type { connect } from 'san-store';",
        "import { type connect } from 'san-store';",
        'const connect = {san() {}};'
    ]) {
        check({ 'App.san': js('{{ value }}', binding + ' export default connect.san({})({});') }, [
            'App.san(4,19): error san1002'
        ]);
    }
    check({ 'App.san': sfc('{{ value }}', 'export default {};') }, ['App.san(4,19): error san1002']);
});

test('JS schema keeps typed empty lists and exposes props, payloads and slots to TS parents', () => {
    const { check } = createProject();
    const child = js(
        '<slot var-row="user"/>\n<span s-for="item in items">{{ item.bad }}</span>',
        `import { DataTypes } from 'san';
export default {
    dataTypes: { count: DataTypes.number.isRequired, items: DataTypes.arrayOf(DataTypes.string) },
    initData() { return { user: { name: 'San' }, items: [] }; },
    save: function () { this.fire('pick', 1); }
};`
    );
    const parent = sfc(
        '<x-card count="bad" on-pick="text($event)">{{ row.bad }}</x-card>',
        `import { defineComponent } from 'san';
import Card from './Card.san';
export default defineComponent({ components: { 'x-card': Card }, text(s: string) {return s;} });`
    );
    check({ 'Card.san': child, 'Parent.san': parent }, [
        "Card.san(3,37): error TS2339: Property 'bad' does not exist on type 'string'",
        "Parent.san(2,16): error TS2345: Argument of type 'string'",
        "Parent.san(2,35): error TS2345: Argument of type 'number'",
        "Parent.san(2,51): error TS2339: Property 'bad'"
    ]);
    check({
        'Card.san': child.replace('item.bad', 'item.length'),
        'Parent.san': parent
            .replace('"bad"', '"{{ 1 }}"')
            .replace('text($event)', "text('ok')")
            .replace('row.bad', 'row.name')
    });
});

test('changing only the script language invalidates cached analysis and preserves mapped text', () => {
    const mapper = createContentMapper();
    onTestFinished(mapper.dispose);
    const projectHandle = 'js';
    mapper.openProject({
        projectHandle,
        configFileName: resolve('playground/tsconfig.json'),
        compilerOptions: {}
    });
    const file = js('{{ user.name }}', "export default { initData(){ return { user: {name: 'San'} }; } };");
    for (const lang of ['js', 'ts', 'javascript']) {
        const content = file.replace('lang="js"', 'lang="' + lang + '"');
        const result = mapper.transform({ projectHandle, fileName: resolve('App.san'), content });
        if (lang === 'ts') {
            expect(result.diagnostics?.[0]?.code).toBe(1002);
            continue;
        }
        expect(result.diagnostics).toBeUndefined();
        expect(result.diagnosticDirectives?.directives.length).toBeGreaterThan(0);
        for (const [offset, length, pos, size, kind] of result.mappings) {
            if (kind === 0)
                expect(result.text.slice(offset, offset + length)).toEqual(content.slice(pos, pos + size));
        }
    }
});

test('dynamic keys belong to instance methods and their arrows, not nested receivers', () => {
    const { check } = createProject();
    const file = js(
        '{{ shared }} {{ privateKey }}',
        `export default {
        attached() {
            const callback = () => this.data.set('shared', 1);
            function unrelated() { this.data.set('privateKey', 2); }
            callback();
        }
    };`
    );
    check({ 'App.san': file }, ["App.san(2,17): error TS2339: Property 'privateKey'"]);
    check({ 'App.san': file.replace('{{ privateKey }}', '') });
});
