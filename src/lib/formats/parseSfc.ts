import { Parser } from 'htmlparser2';
import type { Range } from '../types.js';

export interface SanSfc {
    script?: Range;
    scriptLang?: string;
    template?: Range;
}

/** Slice top-level blocks without normalizing comments, newlines or entities. */
export function parseSfc(content: string): SanSfc {
    const blocks: SanSfc = {};
    let depth = 0;
    let start = 0;
    const parser = new Parser(
        {
            onopentag(name, attributes) {
                if (depth++ !== 0) return;
                start = parser.endIndex + 1;
                if (name === 'script' && !blocks.script && attributes.lang)
                    blocks.scriptLang = attributes.lang.toLowerCase();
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
