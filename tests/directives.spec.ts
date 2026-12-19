import { resolve } from 'node:path';
import { createContentMapper } from 'san-content-mapper/mapper';
import { expect, onTestFinished, test } from 'vitest';
import { createProject, sfc } from './tsc.js';

const child = sfc(
    '<span/>',
    `import { defineComponent } from 'san';
export default defineComponent<{ count: number }>({});`
);

function parent(template: string, options = '') {
    return sfc(
        template,
        `import { defineComponent } from 'san';
import Card from './Child.san';
export default defineComponent({
    components: { 'x-card': Card },
    initData() { return { tag: 'x-card', rows: [{ id: 1 }], index: 0 }; },
    ${options}
});`
    );
}

test('checks s-ref interpolations in loop scope and leaves static names alone', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    const template = `<div s-ref="list">
<i s-for="row in rows" s-ref="row-{{ row.bad }}-{{ $index }}"/>
<span san-ref="{{ missing }}"/>
</div>`;
    check({ 'Child.san': child, 'App.san': parent(template) }, [
        "App.san(3,42): error TS2339: Property 'bad'",
        "App.san(4,19): error TS2339: Property 'missing'"
    ]);
    check({ 'App.san': parent(template.replace('row.bad', 'row.id').replace('missing', 'tag')) });
});

test('checks s-is expressions and selects child props only for a known literal target', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    check(
        {
            'Child.san': child,
            'App.san': parent(`<x-card s-is="tag"/>
<div s-is="missing"/>
<div san-is="{{ rows[0].bad }}"/>
<div s-is="'x-card'"/>
<div s-is="'x-card'" count="{{ tag }}"/>`)
        },
        [
            "App.san(3,12): error TS2339: Property 'missing'",
            "App.san(4,25): error TS2339: Property 'bad'",
            'App.san(5,2): error TS2741:',
            "App.san(6,32): error TS2345: Argument of type 'string'"
        ]
    );
    check({ 'App.san': parent(`<x-card s-is="'span'"/><div s-is="'x-card'" count="{{ index }}"/>`) });
});

test('uses literal delimiters for text, references and child props alongside standard directive syntax', () => {
    const { check } = createProject({ noEmit: true, skipLibCheck: true });
    const options = "delimiters: ['[[', ']]']";
    const template = `<div s-if="{{ tag }}" s-ref="row-[[ badRef ]]">
👋 {{ ignored }} [[ rows[index].bad ]] [[ rows[index]]]
<x-card count="[[ tag ]]"/>
<x-card count="n=[[ index ]]"/>
</div>`;
    check({ 'Child.san': child, 'App.san': parent(template, options) }, [
        "App.san(2,37): error TS2339: Property 'badRef'",
        "App.san(3,33): error TS2339: Property 'bad'",
        "App.san(4,19): error TS2345: Argument of type 'string'",
        "App.san(5,16): error TS2345: Argument of type 'string'"
    ]);
    check({
        'App.san': parent(
            `<div s-if="{{ tag }}" s-ref="[[ tag ]]">[[ rows[index].id ]]
<x-card count="[[ index ]]"/></div>`,
            options
        )
    });
});

test('updates template reads after editing only the JavaScript delimiter option', () => {
    const mapper = createContentMapper();
    onTestFinished(mapper.dispose);
    const projectHandle = 'delimiters';
    mapper.openProject({
        projectHandle,
        configFileName: resolve('playground/tsconfig.json'),
        compilerOptions: {}
    });
    function transform(options: string) {
        const content = `<template><i>{{ first }}</i> \${second}</template><script>export default { ${options} }</script>`;
        return mapper.transform({ projectHandle, fileName: resolve('App.san'), content });
    }
    expect(transform('').text).toContain('__san_ctx.first');
    const custom = transform("delimiters: ['${', '}']");
    expect(custom.text).toContain('__san_ctx.second');
    expect(custom.text).not.toContain('__san_ctx.first');
    expect(transform("delimiters: ['', '']").diagnostics?.[0]?.code).toBe(1003);
    expect(transform('').text).toContain('__san_ctx.first');
});
