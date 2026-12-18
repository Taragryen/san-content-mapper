import type san from 'san';
import { ExprType, parseTemplate } from './sanParser.js';
import type { Range, TemplateNode } from '../types.js';
import { locateExpression } from './expression.js';
import { type ElementLocation, indexTemplate } from './locations.js';

export class TemplateError extends Error {
    readonly range: Range;
    constructor(message: string, range: Range) {
        super(message);
        this.range = range;
    }
}

function directive(location: ElementLocation, name: string) {
    return location.attributes.get('s-' + name) ?? location.attributes.get('san-' + name);
}

/** San owns syntax and scoping. The location index supplies missing source ranges. */
export function compileTemplate(source: string): TemplateNode[] {
    const { masked, root, elements } = indexTemplate(source);
    let tree: san.ANode;
    try {
        tree = parseTemplate(source, { trimWhitespace: 'blank' });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const value = elements
            .flatMap(el => [...el.attributes.values()])
            .find(r => r.start < r.end && message.endsWith(': ' + source.slice(r.start, r.end)));
        throw new TemplateError(message, value ?? { start: 0, end: source.length });
    }
    if (!('children' in tree)) return [];
    let nextElement = 0;

    function locationFor(node: san.AElement): ElementLocation {
        const location = elements[nextElement];
        // San supplies an implicit tbody for a tr directly inside table.
        if (node.tagName === 'tbody' && location?.tag === 'tr') {
            return { tag: 'tbody', attributes: new Map(), texts: [] };
        }
        if (!location || node.tagName?.toLowerCase() !== location.tag) {
            throw new TemplateError('Cannot locate San element <' + node.tagName + '>', {
                start: 0,
                end: source.length
            });
        }
        nextElement++;
        return location;
    }

    function reads(expr: san.Expr, range: Range, output: TemplateNode[]) {
        if (!expr) return;
        const segments =
            expr.type === ExprType.TEXT
                ? (expr as san.TextExpr).segs.filter(seg => seg.type === ExprType.INTERP)
                : [expr];
        const value = masked.slice(range.start, range.end);
        let i = 0;
        for (const match of value.matchAll(/{{([\s\S]*?)}}(?!})/dg)) {
            const pair = match.indices?.[1];
            if (!pair || !match[1]?.trim()) continue;
            const segment = segments[i++];
            if (!segment) break;
            const path = locateExpression(
                source,
                {
                    start: range.start + pair[0],
                    end: range.start + pair[1]
                },
                segment
            );
            if (path?.roots.length) output.push({ kind: 'read', path });
        }
    }

    function condition(node: san.AElement, loc: ElementLocation) {
        const test = node.directives.if ?? node.directives.elif;
        if (!test) return;
        const range = directive(loc, 'if') ?? directive(loc, 'elif') ?? directive(loc, 'else-if');
        if (!range) return;
        if (!test.value) throw new TemplateError('Expected a San condition.', range);
        const wrapped = source.startsWith('{{', range.start);
        return locateExpression(
            source,
            wrapped ? { start: range.start + 2, end: range.end - 2 } : range,
            test.value
        );
    }

    function body(node: san.AElement, loc: ElementLocation): TemplateNode[] {
        const output: TemplateNode[] = [];
        for (const prop of node.props) {
            const range = loc.attributes.get(prop.name) ?? loc.attributes.get('prop-' + prop.name);
            if (!range) continue;
            if (prop.x) {
                const path = locateExpression(
                    source,
                    { start: range.start + 2, end: range.end - 2 },
                    prop.expr
                );
                if (path) output.push({ kind: 'read', path });
            } else {
                reads(prop.expr, range, output);
            }
        }
        let textIndex = 0;
        for (const child of node.children) {
            if ('textExpr' in child) {
                const range = loc.texts[textIndex++];
                if (range) reads(child.textExpr, range, output);
                continue;
            }
            const childLoc = locationFor(child);
            const children = body(child, childLoc);
            if (child.directives.if) {
                const first = condition(child, childLoc);
                const branches = [{ condition: first, children }];
                let supported = !!first;
                for (const other of (child as san.AIfNode).elses ?? []) {
                    const otherLoc = locationFor(other);
                    const test = condition(other, otherLoc);
                    if (!test && !other.directives.else) supported = false;
                    branches.push({ condition: test, children: body(other, otherLoc) });
                }
                if (supported) output.push({ kind: 'if', branches });
            } else {
                output.push(...children);
            }
        }
        const loop = node.directives.for;
        const range = directive(loc, 'for');
        if (!loop || !range) return output;
        const value = source.slice(range.start, range.end);
        const match = /^\s*([\w$]+)(?:\s*,\s*([\w$]+))?\s+in\s+/di.exec(value);
        const item = match?.indices?.[1];
        if (!match || !item || match[1] !== loop.item || match[2] !== loop.index) return [];
        const start = range.start + match[0].length;
        const track = loop.trackBy && /\s+trackby\s+/i.exec(value.slice(match[0].length));
        const iterable = locateExpression(
            source,
            { start, end: track ? start + track.index : range.end },
            loop.value
        );
        if (!iterable) return [];
        const at = ([a, b]: [number, number]) => ({ start: a + range.start, end: b + range.start });
        const index = match.indices?.[2];
        if (track && loop.trackBy) {
            const path = locateExpression(
                source,
                { start: start + track.index + track[0].length, end: range.end },
                loop.trackBy
            );
            if (path) output.unshift({ kind: 'read', path });
        }
        return [{ kind: 'for', binding: at(item), index: index && at(index), iterable, children: output }];
    }
    return body(tree, root);
}
