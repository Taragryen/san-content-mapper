import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'vitest';
import { createIRPipeline, type TransformResult } from 'san-content-mapper';
import { createContentMapper } from 'san-content-mapper/mapper';

const params = {
    projectHandle: 'one',
    configFileName: resolve('playground/tsconfig.json'),
    compilerOptions: {}
};
const file = { fileName: resolve('App.san'), projectHandle: 'one' };
const script = '<script lang="ts">export default defineComponent({ initData: () => ({ a: 1 }) });</script>';
const template = '<template>{{ a }}</template>';

function verifySpans(content: string, result: TransformResult) {
    assert.equal(result.diagnostics, undefined);
    assert.ok(result.mappings.length);
    let previousEnd = 0;
    for (const [start, length, original, size, kind] of result.mappings) {
        if (kind === 1) {
            assert.equal(size, 0);
            assert.match(result.text.slice(start, start + length), /^__san_+(ctx|instance)\.$/);
        }
        assert.ok(start >= previousEnd && length > 0);
        assert.ok(original >= 0 && original + size <= content.length);
        if (kind === 0)
            assert.equal(result.text.slice(start, start + length), content.slice(original, original + size));
        previousEnd = start + length;
    }
}

test('reuses unchanged blocks while updating absolute offsets', t => {
    let scripts = 0;
    let templates = 0;
    const mapper = createContentMapper({
        createPipeline(ts) {
            const pipeline = createIRPipeline(ts);
            return {
                ...pipeline,
                compileScript(name, text) {
                    scripts++;
                    return pipeline.compileScript(name, text);
                },
                compileTemplate(text) {
                    templates++;
                    return pipeline.compileTemplate(text);
                }
            };
        }
    });
    t.onTestFinished(mapper.dispose);
    mapper.openProject(params);
    const changed = template.replace(' a ', ' abc ');
    for (const content of [
        template + script,
        '<!-- 👋 -->\r\n' + template + script,
        changed + script,
        changed + script.replace('a: 1', 'abc: 2')
    ]) {
        verifySpans(content, mapper.transform({ ...file, content }));
    }
    assert.equal(scripts, 2);
    assert.equal(templates, 2);
});

test('same filename in two projects has independent state and lifetime', t => {
    const mapper = createContentMapper();
    t.onTestFinished(mapper.dispose);
    const config = mapper.openProject(params);
    assert.match(config.configIdentity, /^typescript@7\./);
    assert.ok(config.watchedFiles[0]?.endsWith('package.json'));
    mapper.openProject({ ...params, projectHandle: 'two' });
    const first = { ...file, content: template + script };
    const second = { ...file, projectHandle: 'two', content: '<template/>' };
    assert.equal(mapper.transform(second).diagnostics?.[0]?.code, 1001);
    verifySpans(first.content, mapper.transform(first));
    mapper.closeProject('one');
    assert.throws(() => mapper.transform(first), /Unknown San project/);
    const content = script + template;
    verifySpans(content, mapper.transform({ ...second, content }));
});

test('only the real default export is rewritten', t => {
    const mapper = createContentMapper();
    t.onTestFinished(mapper.dispose);
    mapper.openProject(params);
    const comment = '// export default defineComponent({})\n';
    const content = template + script.replace('export', comment + 'export');
    const result = mapper.transform({ ...file, content });
    verifySpans(content, result);
    assert.ok(result.text.startsWith(comment));
    assert.equal(
        mapper.transform({
            ...file,
            content: content.replace('default defineComponent({ init', 'default other({ init')
        }).diagnostics?.[0]?.code,
        1002
    );
});

test('s-for maps the actual directive, even after a duplicate attribute value', t => {
    const mapper = createContentMapper();
    t.onTestFinished(mapper.dispose);
    mapper.openProject(params);
    const content = '<template><i title="x in a" s-for="x in a">{{ x.id }}</i></template>' + script;
    const result = mapper.transform({ ...file, content });
    verifySpans(content, result);
    assert.ok(result.mappings.some(([, , start]) => start === content.lastIndexOf('x in a')));
    assert.ok(!result.mappings.some(([, , start]) => start === content.indexOf('x in a')));
});

test('codegen extensions receive the IR and can contribute mapped code', t => {
    const mapper = createContentMapper({
        codegen: [
            function* (ir, prefix) {
                const node = ir.template[0];
                if (node?.kind === 'read') {
                    yield 'void ' + prefix + 'ctx.';
                    yield { source: 'template', ...node.path };
                    yield ';\n';
                }
            }
        ]
    });
    t.onTestFinished(mapper.dispose);
    mapper.openProject(params);
    const content = template + script;
    const result = mapper.transform({ ...file, content });
    verifySpans(content, result);
    assert.equal(
        result.mappings.filter(([, , start, , kind]) => kind === 0 && start === content.indexOf('a }}'))
            .length,
        2
    );
});

test('editing an invalid condition recovers without reopening the project', t => {
    const mapper = createContentMapper();
    t.onTestFinished(mapper.dispose);
    mapper.openProject(params);
    const broken = '<template><b s-if="">{{ a }}</b></template>' + script;
    assert.equal(mapper.transform({ ...file, content: broken }).diagnostics?.[0]?.code, 1003);
    const content = broken.replace('s-if=""', 's-if="a"');
    verifySpans(content, mapper.transform({ ...file, content }));
});
