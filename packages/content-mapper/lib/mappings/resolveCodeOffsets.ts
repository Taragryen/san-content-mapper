import type { Code, SanIR } from '../types.js';
import type { SpanMapping } from '../protocol.js';

export function resolveCodeOffsets({ content, offsets }: SanIR, codes: Iterable<Code>) {
    const mappings: SpanMapping[] = [];
    let text = '';
    for (const code of codes) {
        if (typeof code === 'string') {
            text += code;
        } else if ('prefix' in code) {
            // Nullability errors start on the synthetic receiver. Anchor it to
            // the following identifier without exposing the receiver to edits.
            mappings.push([text.length, code.prefix.length, offsets.template + code.anchor, 0, 1, 0]);
            text += code.prefix;
        } else if (code.end > code.start) {
            const length = code.end - code.start;
            const start = offsets[code.source] + code.start;
            mappings.push([text.length, length, start, length, 0]);
            text += content.slice(start, start + length);
        }
    }
    return { text, mappings };
}
