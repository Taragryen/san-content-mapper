import { Parser } from 'htmlparser2';
import type { Range, TemplateNode } from '../types.js';

const interpolation = /{{\s*([a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*)\s*}}/gid;
const forExpression = /^\s*([a-z_$][\w$]*)\s+in\s+([a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*)\s*$/id;

function absolute(base: number, [start, end]: [number, number]): Range {
    return { start: base + start, end: base + end };
}

/** Lower only supported template constructs. Plain elements inherit the parent's scope. */
export function compileTemplate(source: string): TemplateNode[] {
    const root: TemplateNode[] = [];
    const stack: TemplateNode[][] = [];
    let children = root;
    let loop: Extract<TemplateNode, { kind: 'for' }> | undefined;

    const parser = new Parser({
        onattribute(name, value) {
            if (name !== 's-for') return;
            const indices = forExpression.exec(value)?.indices;
            if (!indices?.[1] || !indices[2]) return;
            // Start at this attribute. Other attributes can have the same value.
            const offset = source.indexOf(value, parser.startIndex);
            loop = {
                kind: 'for', binding: absolute(offset, indices[1]),
                iterable: absolute(offset, indices[2]), children: []
            };
        },
        onopentag() {
            stack.push(children);
            if (loop) {
                children.push(loop);
                children = loop.children;
                loop = undefined;
            }
        },
        onclosetag() {
            children = stack.pop() ?? root;
        },
        ontext(text) {
            for (const match of text.matchAll(interpolation)) {
                const path = match.indices?.[1];
                if (path) children.push({ kind: 'read', path: absolute(parser.startIndex, path) });
            }
        }
    }, { decodeEntities: false, recognizeSelfClosing: true });
    parser.end(source);
    return root;
}
