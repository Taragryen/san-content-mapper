import type { Code, SanIR } from '../types.js';
import type { SpanMapping } from '../protocol.js';

export function resolveCodeOffsets({ content, offsets }: SanIR, codes: Iterable<Code>) {
    const mappings: SpanMapping[] = [];
    let text = '';
    for (const code of codes) {
        if (typeof code === 'string') {
            text += code;
        } else if (code.end > code.start) {
            const length = code.end - code.start;
            const start = offsets[code.source] + code.start;
            mappings.push([text.length, length, start, length, 0]);
            text += content.slice(start, start + length);
        }
    }
    return { text, mappings };
}
