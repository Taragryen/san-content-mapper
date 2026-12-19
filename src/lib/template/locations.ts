import { Parser } from 'htmlparser2';
import type { Range } from '../types.js';

export interface ElementLocation {
    tag: string;
    start?: number;
    attributes: Map<string, Range & { key: number }>;
    texts: Range[];
}

/**
 * San's ANode omits offsets and folds comments and else branches. Keep an
 * independent index in opening-tag order, with text runs local to each parent.
 */
export function indexTemplate(source: string) {
    const root: ElementLocation = { tag: '', attributes: new Map(), texts: [] };
    const elements: ElementLocation[] = [];
    const stack = [root];
    let attributes = new Map<string, Range & { key: number }>();
    const parser = new Parser(
        {
            onattribute(name, value, quote) {
                const start = parser.startIndex;
                const end = parser.endIndex;
                const from = quote ? source.indexOf(quote, start) + 1 : source.indexOf('=', start) + 1;
                const pos = value ? source.indexOf(value, from) : end;
                if (pos >= start && pos <= end)
                    attributes.set(name, { key: start, start: pos, end: pos + value.length });
            },
            onopentag(tag) {
                const element = { tag, start: parser.startIndex + 1, attributes, texts: [] };
                attributes = new Map();
                stack.push(element);
                elements.push(element);
            },
            onclosetag() {
                stack.pop();
            },
            ontext() {
                const texts = stack.at(-1)!.texts;
                const previous = texts.at(-1);
                if (previous && previous.end === parser.startIndex) previous.end = parser.endIndex + 1;
                else texts.push({ start: parser.startIndex, end: parser.endIndex + 1 });
            }
        },
        { decodeEntities: false, recognizeSelfClosing: true, lowerCaseAttributeNames: false }
    );
    // Preserve UTF-16 positions, including astral characters in comments.
    const masked = source.replace(/<!--[\s\S]*?-->/g, match => ' '.repeat(match.length));
    parser.end(masked);
    for (const element of [root, ...elements]) {
        element.texts = element.texts.filter(r => masked.slice(r.start, r.end).trim());
    }
    return { root, elements, masked };
}
