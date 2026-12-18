import { Parser } from 'htmlparser2';
import type { Range } from '../types.js';

export interface SanSfc {
    script?: Range;
    template?: Range;
}

/** Slice top-level blocks without normalizing comments, newlines or entities. */
export function parseSfc(content: string): SanSfc {
    const blocks: SanSfc = {};
    let depth = 0;
    let start = 0;
    const parser = new Parser(
        {
            onopentag() {
                if (depth++ === 0) start = parser.endIndex + 1;
            },
            onclosetag(name) {
                if (--depth === 0 && (name === 'script' || name === 'template')) {
                    blocks[name] ??= { start, end: Math.max(start, parser.startIndex) };
                }
            }
        },
        { decodeEntities: false, recognizeSelfClosing: true }
    );
    parser.end(content);
    return blocks;
}
