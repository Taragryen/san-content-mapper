import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { createProject } from './tsc.js';

function read(name: string) {
    return readFileSync(new URL('./fixtures/baidu-san/' + name + '.san', import.meta.url), 'utf8');
}

// Keep upstream templates and line numbers intact. Only the script is a typed stand-in.
function typed(name: string, script: string) {
    return read(name).replace(
        /<script>[\s\S]*?<\/script>/,
        `<script lang="ts">
import { defineComponent } from 'san';
${script}
</script>`
    );
}

test('records unsupported plain objects and san-store wrappers in the original Todo sources', () => {
    createProject().check(
        {
            'Add.san': read('Add'),
            'ColorPicker.san': read('ColorPicker'),
            'TimePickerLayer.san': read('TimePickerLayer')
        },
        [
            'Add.san(12,9): error san1002',
            'ColorPicker.san(12,9): error san1002',
            'TimePickerLayer.san(7,9): error san1002'
        ]
    );
});

// An optional local checkout covers the entire upstream set without fetching it in CI.
const checkout = process.env.SAN_CHECKOUT;
if (checkout) {
    for (const example of ['todos-esnext', 'todos-store']) {
        test(`classifies all original ${example} components`, () => {
            const root = checkout + '/example/' + example + '/src/';
            const files: Record<string, string> = {};
            const errors: string[] = [];
            for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
                if (!path.endsWith('.san')) continue;
                const name = path.replace(/[\\/]/g, '-');
                const source = readFileSync(root + path, 'utf8');
                files[name] = source;
                const line = source.split(/\r?\n/).indexOf('<script>') + 1;
                errors.push(`${name}(${line},9): error san1002`);
            }
            expect(errors).toHaveLength(10);
            createProject().check(files, errors);
        });
    }
}

const picker = typed(
    'ColorPicker',
    `export default defineComponent<{ value: string; datasource?: string[] }>({
    initData() { return { value: '', datasource: ['#c23531', '#314656'] }; },
    itemClick(item: string) { this.data.set('value', item); }
});`
);

test('todos-esnext ColorPicker reads title on a string in the upstream template', () => {
    const { check } = createProject();
    check({ 'ColorPicker.san': picker }, [
        "ColorPicker.san(8,18): error TS2339: Property 'title' does not exist on type 'string'"
    ]);
    check({ 'ColorPicker.san': picker.replace('item.title', 'item') });
});

test('todos-esnext TimePickerLayer checks filter input but skips an unknown filter name', () => {
    const { check } = createProject();
    const layer = typed(
        'TimePickerLayer',
        `export default defineComponent({
    filters: { formatHour(n: number) { return String(n); } },
    initData() { return { datasource: [0, 1], value: 1, left: -1000, top: 0 }; },
    itemClick(item: number) { this.data.set('value', item); }
});`
    );
    check({ 'Layer.san': layer });
    check({ 'Layer.san': layer.replace('n: number', 'n: string') }, [
        "Layer.san(3,121): error TS2345: Argument of type 'number'"
    ]);
    // Known gap: a misspelled name is indistinguishable from a runtime registration.
    check({ 'Layer.san': layer.replace('| formatHour', '| formatHours') });
});

test('todos-store Add checks a two-way binding against the registered picker', () => {
    const { check } = createProject();
    const add = typed(
        'Add',
        `import Picker from './ColorPicker.san';
export default defineComponent({
    components: { 'ui-colorpicker': Picker },
    initData() { return { title: '', color: '' }; },
    submit() {}, cancel() {}
});`
    );
    check({ 'Add.san': add, 'ColorPicker.san': picker.replace('item.title', 'item') });
    check({ 'Add.san': add.replace("color: ''", 'color: 0') }, [
        "Add.san(4,35): error TS2345: Argument of type 'number'"
    ]);
});

test('nullable lists without an index retain their element type', () => {
    const { check } = createProject();
    const source = picker.replace('item, index in', 'item in').replace('string[]', 'string[] | null');
    check({ 'Picker.san': source }, [
        "Picker.san(8,18): error TS2339: Property 'title' does not exist on type 'string'"
    ]);
    check({ 'Picker.san': source.replace('item.title', 'item') });
});
