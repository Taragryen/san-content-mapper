import { expect, test } from 'vitest';
import { compileTemplate } from 'san-content-mapper';

test('separates method and data roots from keys, quoted pipes and filters', () => {
    const input = "!ready || list[selected].name === 'a|b' ? label(list[i].id) : fallback";
    const source = `👋\r\n{{  ${input} | upper }}`;
    const [node] = compileTemplate(source);
    if (node?.kind !== 'filter' || !node.input) throw new Error('Expected a filtered interpolation');
    const filter = source.indexOf('upper');
    expect(node.steps).toEqual([{ name: { start: filter, end: filter + 'upper'.length }, args: [] }]);
    const { start, end, roots } = node.input;
    expect(source.slice(start, end)).toBe(input);
    expect(roots.map(root => [source.slice(root.start, root.end), root.method])).toEqual([
        ['ready', false],
        ['list', false],
        ['selected', false],
        ['label', true],
        ['list', false],
        ['i', false],
        ['fallback', false]
    ]);
});

test('ignores literals and comments without displacing repeated reads inside an implicit tbody', () => {
    const source = `<!-- {{ a }} -->{{ true }}{{ null }}{{ 42 }}{{ 'a' }}<table><tr><td>{{ a + a.b }}</td></tr></table>`;
    const start = source.indexOf('a +');
    expect(compileTemplate(source)).toEqual([
        {
            kind: 'read',
            path: {
                start,
                end: start + 7,
                roots: [
                    { start, end: start + 1, method: false },
                    { start: start + 4, end: start + 5, method: false }
                ]
            }
        }
    ]);
});

test('reports the malformed loop value after emoji and CRLF in production too', () => {
    const source = '👋\r\n<div s-for="item in"></div>';
    const start = source.indexOf('item');
    expect(() => compileTemplate(source)).toThrowError(
        expect.objectContaining({ range: { start, end: start + 'item in'.length } })
    );
});
