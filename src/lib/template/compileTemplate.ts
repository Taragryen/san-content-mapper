import type san from 'san';
import { ExprType, parseTemplate } from './sanParser.js';
import type { Range, TemplateFilter, TemplateNode, TemplateProp, TemplateSkip } from '../types.js';
import { locateExpression, splitExpressions } from './expression.js';
import { type ElementLocation, indexTemplate } from './locations.js';

export class TemplateError extends Error {
    readonly range: Range;
    constructor(message: string, range: Range) {
        super(message);
        this.range = { start: range.start, end: range.end };
    }
}

function directive(location: ElementLocation, name: string) {
    return location.attributes.get('s-' + name) ?? location.attributes.get('san-' + name);
}

function unwrap(source: string, range: Range) {
    return source.startsWith('{{', range.start) && source.slice(range.end - 2, range.end) === '}}'
        ? { start: range.start + 2, end: range.end - 2 }
        : range;
}

/** San owns syntax and scoping. The location index supplies missing source ranges. */
export function compileTemplate(
    source: string,
    skipped?: TemplateSkip[],
    filterNames?: Map<number, string>,
    components?: true | string[],
    delimiters: [string, string] = ['{{', '}}']
): TemplateNode[] {
    const [open, close] = delimiters;
    if (!open || !close)
        throw new TemplateError('Expected non-empty San delimiters.', { start: 0, end: source.length });
    const { masked, root, elements } = indexTemplate(source);
    let tree: san.ANode;
    try {
        tree = parseTemplate(source, { trimWhitespace: 'blank', delimiters });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const value = elements
            .flatMap(el => [...el.attributes.values()])
            .find(r => r.start < r.end && message.endsWith(': ' + source.slice(r.start, r.end)));
        throw new TemplateError(message, value ?? { start: 0, end: source.length });
    }
    if (!('children' in tree)) return [];
    let nextElement = 0;
    const omissions: TemplateSkip[] = [];
    const block = { start: 0, end: source.length };

    function skip(range: Range, reason: TemplateSkip['reason'], attribute?: string) {
        const value = source.slice(range.start, range.end);
        const start = range.start + value.length - value.trimStart().length;
        const end = start + value.trim().length;
        omissions.push(attribute ? { start, end, reason, attribute } : { start, end, reason });
    }

    function locate(
        range: Range,
        expr: san.Expr | undefined,
        reason: TemplateSkip['reason'],
        attribute?: string
    ) {
        const path = expr && locateExpression(source, range, expr);
        if (!path) skip(range, reason, attribute);
        else if (source.slice(path.end, range.end).trim()) {
            skip({ start: path.end, end: range.end }, 'filter');
        }
        return path;
    }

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

    function interpolation(
        segment: san.Expr | undefined,
        range: Range,
        output: TemplateNode[],
        keepLiteral = false
    ) {
        const [input, ...filters] = splitExpressions(source, range, '|');
        const path = locate(input!, segment, 'interpolation');
        if (!filters.length) {
            if (path && (keepLiteral || path.roots.length)) output.push({ kind: 'read', path });
            return;
        }
        const steps: TemplateFilter[] = [];
        output.push({ kind: 'filter', input: path, steps });

        // San removes raw/html and can append synthetic style/class filters.
        // Only pair calls that actually occur in this interpolation.
        const calls = segment?.type === ExprType.INTERP ? (segment as san.InterpExpr).filters : [];
        let next = 0;
        for (const filter of filters) {
            const text = source.slice(filter.start, filter.end);
            const match = /^\s*([\w$]+)\s*(?:\(([\s\S]*)\))?\s*$/d.exec(text);
            const call = calls[next];
            const name = call?.name.paths[0] as san.StringLiteral | undefined;
            if (!match || !call || !name || name.value !== match[1]) {
                steps.push({ args: [] });
                skip(filter, 'filter');
                continue;
            }
            next++;
            const key = match.indices![1]!;
            const token = { start: filter.start + key[0], end: filter.start + key[1] };
            const step: TemplateFilter = { name: token, args: [] };
            steps.push(step);
            // Standalone templates have no registry. The source resolves these
            // omissions against the current script without reparsing the template.
            filterNames?.set(token.start, name.value);
            skip(token, 'filter');
            const args = match.indices?.[2];
            if (!args || !match[2]?.trim()) continue;
            const inner = { start: filter.start + args[0], end: filter.start + args[1] };
            for (const [i, arg] of splitExpressions(source, inner, ',').entries()) {
                if (!source.slice(arg.start, arg.end).trim()) continue;
                step.args.push(locate(arg, call.args[i], 'filter'));
            }
        }
    }

    // Mirror San's parseText, including overlapping closers in e.g. [[rows[i]]].
    function interpolations(range: Range) {
        const text = masked.slice(range.start, range.end);
        const ranges: Range[] = [];
        let cursor = 0;
        while (cursor < text.length) {
            const start = text.indexOf(open, cursor);
            let end = text.indexOf(close, cursor);
            if (start < 0 || end < start) break;
            while (text.startsWith(close, end + 1)) end++;
            const inner = start + open.length;
            if (text.slice(inner, end).trim())
                ranges.push({ start: range.start + inner, end: range.start + end });
            cursor = end + close.length;
        }
        return ranges;
    }

    function reads(expr: san.Expr, ranges: Range[], output: TemplateNode[]) {
        const segments =
            expr.type === ExprType.TEXT
                ? (expr as san.TextExpr).segs.filter(seg => seg.type === ExprType.INTERP)
                : [expr];
        for (const [i, inner] of ranges.entries()) interpolation(segments[i], inner, output);
    }

    function condition(node: san.AElement, loc: ElementLocation) {
        const test = node.directives.if ?? node.directives.elif;
        if (!test) return;
        const range = directive(loc, 'if') ?? directive(loc, 'elif') ?? directive(loc, 'else-if');
        if (!range) {
            skip(block, 'location');
            return null;
        }
        if (!test.value) throw new TemplateError('Expected a San condition.', range);
        return locate(unwrap(source, range), test.value, 'condition') ?? null;
    }

    function attributes(
        node: san.AElement,
        loc: ElementLocation,
        output: TemplateNode[],
        props?: TemplateProp[]
    ) {
        for (const [name, range] of loc.attributes) {
            if (/^(?:s|san)-/.test(name)) {
                const key = name.slice(name.indexOf('-') + 1);
                if (key === 'bind' && node.tagName === 'slot') continue;
                if (key === 'ref' && node.directives.ref) {
                    reads(node.directives.ref.value, interpolations(range), output);
                } else if (key === 'show' || key === 'html' || key === 'bind' || key === 'is') {
                    const path = locate(
                        unwrap(source, range),
                        node.directives[key]?.value,
                        'directive',
                        name
                    );
                    if (path) output.push({ kind: 'read', path });
                } else if (!['for', 'if', 'elif', 'else-if', 'else'].includes(key)) {
                    skip(range, 'directive', name);
                }
            } else if (
                (name.startsWith('var-') && node.tagName !== 'slot') ||
                (name.startsWith('attr-') && source.slice(range.start, range.end).includes(open))
            ) {
                skip(range, 'directive', name);
            }
        }
        for (const event of node.events) {
            const name = 'on-' + event.name;
            const range = loc.attributes.get(name);
            if (!range) {
                skip(block, 'location', name);
                continue;
            }
            // San strips successive modifier prefixes and injects an argument
            // for a bare handler. Only the written part has a source range.
            const text = source.slice(range.start, range.end);
            const modifiers = /^(?:[a-z]+:)+/i.exec(text)?.[0] ?? '';
            const implicit = !text.trimEnd().endsWith(')');
            const expr = implicit ? { ...event.expr, args: [] } : event.expr;
            const path = locate(
                { start: range.start + modifiers.length, end: range.end },
                expr,
                'event',
                name
            );
            if (path) output.push({ kind: 'event', name: event.name, path, implicit });
        }
        for (const prop of node.props) {
            const range = loc.attributes.get(prop.name) ?? loc.attributes.get('prop-' + prop.name);
            if (!range) {
                // San injects a style property when lowering s-show.
                if (prop.name !== 'style' || !node.directives.show) skip(block, 'location', prop.name);
                continue;
            }
            const checked = props && prop.name !== 'slot';
            const entry: TemplateProp = {
                name: prop.name.replace(/-+(.)/g, (_, ch: string) => ch.toUpperCase()),
                key: range.key,
                value: range
            };
            if (checked) props.push(entry);
            if (prop.x) {
                const path = locate({ start: range.start + 2, end: range.end - 2 }, prop.expr, 'binding');
                if (path) output.push({ kind: 'binding', path });
                entry.binding = true;
                entry.expression = path;
                continue;
            }
            const ranges = interpolations(range);
            const inner = ranges[0];
            if (checked && !inner) {
                entry.literal = prop.noValue ? true : (prop.expr as san.StringLiteral).value;
            } else if (
                checked &&
                inner &&
                inner.start === range.start + open.length &&
                inner.end === range.end - close.length
            ) {
                const parts: TemplateNode[] = [];
                interpolation(prop.expr, inner, parts, true);
                const first = parts[0];
                if (first?.kind === 'filter') entry.filter = first;
                else if (first?.kind === 'read') entry.expression = first.path;
            } else {
                if (checked) entry.mixed = true;
                reads(prop.expr, ranges, output);
            }
        }
    }

    function slotName(loc: ElementLocation, key: string) {
        const range = loc.attributes.get(key);
        if (!range) return '';
        const name = source.slice(range.start, range.end);
        if (name.includes(open) || name.includes('{=')) {
            skip(range, 'directive', key);
            return;
        }
        return name;
    }

    function body(node: san.AElement, loc: ElementLocation): TemplateNode[] {
        const output: TemplateNode[] = [];
        const target = node.directives.is?.value;
        const tag = !target
            ? node.tagName
            : target.type === ExprType.STRING
              ? (target as san.StringLiteral).value || node.tagName
              : undefined;
        const element =
            tag &&
            node.tagName !== 'slot' &&
            loc.start !== undefined &&
            (components === true || components?.includes(tag))
                ? {
                      kind: 'element' as const,
                      tag,
                      start: loc.start,
                      props: [] as TemplateProp[],
                      spread: !!directive(loc, 'bind'),
                      attributes: [] as TemplateNode[],
                      children: output
                  }
                : undefined;
        attributes(node, loc, element?.attributes ?? output, element?.props);
        let textIndex = 0;
        for (const child of node.children) {
            if ('textExpr' in child) {
                const range = loc.texts[textIndex++];
                if (range) {
                    const texts: TemplateNode[] = [];
                    reads(child.textExpr, interpolations(range), texts);
                    if (element && texts.length)
                        output.push({ kind: 'projection', name: '', children: texts });
                    else output.push(...texts);
                } else skip(block, 'location');
                continue;
            }
            const childLoc = locationFor(child);
            const children = body(child, childLoc);
            let group = children;
            if (child.directives.if) {
                const first = condition(child, childLoc);
                const branches = [{ condition: first, children }];
                for (const other of (child as san.AIfNode).elses ?? []) {
                    const otherLoc = locationFor(other);
                    const test = condition(other, otherLoc);
                    branches.push({ condition: test, children: body(other, otherLoc) });
                }
                group = [{ kind: 'if', branches }];
            }
            if (element)
                output.push({ kind: 'projection', name: slotName(childLoc, 'slot'), children: group });
            else output.push(...group);
        }
        let bodyNodes: TemplateNode[] = element ? [element] : output;
        if (node.tagName === 'slot') {
            const ranges = [...loc.attributes].filter(([name]) => name.startsWith('var-'));
            const vars = (node.vars ?? []).map(({ name, expr }, index) => {
                const attr = ranges[index];
                const path = attr && locate(unwrap(source, attr[1]), expr, 'directive', attr[0]);
                return { name, path };
            });
            const range = directive(loc, 'bind');
            const bind =
                range && locate(unwrap(source, range), node.directives.bind?.value, 'directive', 's-bind');
            bodyNodes = [{ kind: 'slot', name: slotName(loc, 'name'), bind, vars, children: output }];
        }
        return node.directives.for ? loopBody(node.directives.for, loc, bodyNodes) : bodyNodes;
    }

    function loopBody(loop: san.ADirectiveFor, loc: ElementLocation, output: TemplateNode[]): TemplateNode[] {
        const fallback: TemplateNode = {
            kind: 'fallback',
            aliases: [loop.item, loop.index ?? '$index'],
            children: output
        };
        const range = directive(loc, 'for');
        if (!range) {
            skip(block, 'location');
            return [fallback];
        }
        const value = source.slice(range.start, range.end);
        const match = /^\s*([\w$]+)(?:\s*,\s*([\w$]+))?\s+in\s+/di.exec(value);
        const item = match?.indices?.[1];
        if (!match || !item || match[1] !== loop.item || match[2] !== loop.index) {
            skip(range, 'location');
            return [fallback];
        }
        const start = range.start + match[0].length;
        let end = range.end;
        if (loop.trackBy) {
            // Anchor to San's parsed suffix. The iterable can itself contain " trackby ".
            const key = loop.trackByRaw ? value.lastIndexOf(loop.trackByRaw) : -1;
            const track = key >= 0 && /\s*trackby\s+$/i.exec(value.slice(0, key));
            if (!track) {
                skip(range, 'location');
                return [fallback];
            }
            end = range.start + track.index;
            const path = locate({ start: range.start + key, end: range.end }, loop.trackBy, 'trackby');
            if (path) output.unshift({ kind: 'read', path });
        }
        const iterable = locate({ start, end }, loop.value, 'iterable');
        const at = ([a, b]: [number, number]) => ({ start: a + range.start, end: b + range.start });
        const index = match.indices?.[2];
        if (!iterable) {
            skip(at(item), 'alias');
            if (index) skip(at(index), 'alias');
            return [fallback];
        }
        return [{ kind: 'for', binding: at(item), index: index && at(index), iterable, children: output }];
    }
    const nodes = body(tree, root);
    if (skipped) {
        for (const omission of omissions.sort((a, b) => a.start - b.start)) skipped.push(omission);
    }
    return nodes;
}
