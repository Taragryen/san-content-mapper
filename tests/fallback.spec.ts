import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'vitest';
import { compileTemplate, type TemplateSkip } from 'san-content-mapper';
import { createContentMapper } from 'san-content-mapper/mapper';

// San folds ![user] to false, losing the reference even with literal support.
const script = `<script lang="ts">
import { defineComponent } from 'san';
export default defineComponent({
    initData() {
        const user = { name: 'San' };
        return { user, rows: [user], maybe: user as typeof user | null };
    }
});
</script>`;

test('skips identify exact template ranges in source order including repeated expressions', () => {
    const source = `<!-- 👋 {{ ![user] }} -->中文\r\n<div s-if="{{ ![user] }}" s-is="![user]" on-click="stop:go(![user])">
<input title="{{ ![user] }}" value="{= ![user] =}">
<i s-for="row in rows trackby row[![user] ? 0 : 1]">{{ row.name | fmt(user) }}</i>
{{ ![user] }} {{ user.name || 'ok' }}
</div>`;
    const skipped: TemplateSkip[] = [];
    compileTemplate(source, skipped);
    const expected = [
        ['condition', '![user]'],
        ['directive', '![user]', 's-is'],
        ['event', 'go(![user])', 'on-click'],
        ['interpolation', '![user]'],
        ['binding', '![user]'],
        ['trackby', 'row[![user] ? 0 : 1]'],
        ['filter', 'fmt'],
        ['interpolation', '![user]']
    ] as const;
    let cursor = source.indexOf('<div');
    assert.deepEqual(
        skipped,
        expected.map(([reason, text, attribute]) => {
            const start = source.indexOf(text, cursor);
            assert.notEqual(start, -1);
            cursor = start + text.length;
            return { start, end: cursor, reason, ...(attribute && { attribute }) };
        })
    );
});

test('skips move with the cached template and disappear on recovery', t => {
    const seen: number[][] = [];
    const mapper = createContentMapper({
        codegen: [
            ir => {
                seen.push(ir.skipped.map(skip => ir.offsets.template + skip.start));
                return [];
            }
        ]
    });
    t.onTestFinished(mapper.dispose);
    const projectHandle = 'fallback';
    mapper.openProject({
        projectHandle,
        compilerOptions: {},
        configFileName: resolve('playground/tsconfig.json')
    });
    const initial =
        '<template><i s-for="row in (![user] ? rows : rows)">{{ row.id }} {{ user.name }}</i></template>' +
        script;
    const moved = '<!-- 👋 -->\r\n' + initial;
    const corrected = moved.replace('(![user] ? rows : rows)', 'rows');
    for (const content of [initial, moved, corrected]) {
        const result = mapper.transform({ projectHandle, fileName: resolve('Case.san'), content });
        assert.equal(result.diagnostics, undefined);
        assert.doesNotMatch(result.text, /ctx\.row\b/);
        assert.match(result.text, /ctx\.user\.name/);
        if (content === corrected) assert.match(result.text, /for \(let row of /);
    }
    const positions = (text: string) => [text.indexOf('row in'), text.indexOf('(![user]')];
    assert.deepEqual(seen, [positions(initial), positions(moved), []]);
});
