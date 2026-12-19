import { resolve } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { createContentMapper } from 'san-content-mapper/mapper';

function transform(content: string) {
    const mapper = createContentMapper();
    onTestFinished(mapper.dispose);
    const projectHandle = 'codegen';
    mapper.openProject({
        projectHandle,
        configFileName: resolve('playground/tsconfig.json'),
        compilerOptions: {}
    });
    const result = mapper.transform({ projectHandle, fileName: resolve('Case.san'), content });
    expect(result.diagnostics).toBeUndefined();
    expect(result.extension).toBe('.ts');
    return result;
}

const script = '<script>export default defineComponent({});</script>';

test('virtual TS preserves narrowing and distinguishes methods from data', () => {
    const template = `<template>
<div s-if="{{ user }}">{{ label(user.id) }}</div>
<div san-elif="!ready">{{ fallback }}</div>
<div s-else>{{ message }}</div>
</template>`;
    expect(transform(template + script).text).toMatchInlineSnapshot(`
      "const __san_component = defineComponent({});
      export default __san_component;
      declare const __san_instance: InstanceType<typeof __san_component>;
      type __san_Instance = typeof __san_instance;
      type __san_Merge<A, B> = A extends unknown ? Omit<A, keyof B> & B : never;
      type __san_Defaults = __san_Instance extends { initData(): infer D } ? D : {};
      type __san_Data = __san_Defaults;
      declare const __san_filters: __san_Instance extends { filters: infer F } ? F :
          typeof __san_component extends { filters: infer F } ? F : {};
      type __san_Computed = __san_Instance extends { computed: infer C } ? C :
          typeof __san_component extends { computed: infer C } ? C : {};
      type __san_Result<F> = F extends (...args: never[]) => infer T ? (0 extends 1 & T ? unknown : T) : unknown;
      declare const __san_ctx: __san_Merge<__san_Merge<{}, __san_Data>, {
          readonly [K in keyof __san_Computed]: __san_Result<__san_Computed[K]>
      }>;
      if (__san_ctx.user) {
      void (__san_instance.label(__san_ctx.user.id));
      }
      else if (!__san_ctx.ready) {
      void (__san_ctx.fallback);
      }
      else {
      void (__san_ctx.message);
      }
      "
    `);
});

test('loop aliases stay local to trackby and the body, then resolve against data again', () => {
    const template = `<template>
<i s-for="row, i in list trackby row.id">{{ label(i) || row.name }}</i>
{{ row }}
</template>`;
    const { text } = transform(template + script);
    expect(text).toContain('const __san_items = __san_ctx.list;');
    expect(text).toContain('for (let [i, row] of (__san_items ?? []).entries()) {');
    expect(text).toContain(`void (row.id);
void (__san_instance.label(i) || row.name);
}
}
void (__san_ctx.row);`);
});

test('avoids generated name collisions and omits unused template declarations', () => {
    const prelude = 'const __san_component = 1;\n';
    const { text } = transform(script.replace('export', prelude + 'export') + '<template></template>');
    expect(text).toBe(
        prelude + 'const __san__component = defineComponent({});\nexport default __san__component;\n'
    );
});

test('maps repeated reads to distinct UTF-16 offsets and anchors synthetic prefixes without edit spans', () => {
    const source = '<template>👋\r\n{{ a + a }}</template>' + script;
    const { text, mappings } = transform(source);
    const original = source.indexOf('a + a');
    const generated = text.indexOf('__san_ctx.a + __san_ctx.a');
    expect(generated).toBeGreaterThan(0);
    const call = 'defineComponent({});';
    expect(mappings).toEqual([
        [text.indexOf(call), call.length, source.indexOf(call), call.length, 0],
        [generated, 10, original, 0, 1, 0],
        [generated + 10, 4, original, 4, 0],
        [generated + 14, 10, original + 4, 0, 1, 0],
        [generated + 24, 1, original + 4, 1, 0]
    ]);
});
