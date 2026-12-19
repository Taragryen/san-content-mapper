import type { Code, SanIR, TemplateNode } from '../types.js';
import { generateContext, generateScript } from './script.js';
import { generateTemplate } from './template.js';

export interface ServiceScript {
    lang: 'ts';
    codes: Code[];
}

export type CodegenPlugin = (ir: SanIR, prefix: string) => Iterable<Code>;

function hasSlots(nodes: TemplateNode[]): boolean {
    return nodes.some(
        node =>
            node.kind === 'slot' ||
            (node.kind === 'if'
                ? node.branches.some(b => hasSlots(b.children))
                : 'children' in node && hasSlots(node.children))
    );
}

export function generateServiceScript(ir: SanIR, plugins: readonly CodegenPlugin[] = []): ServiceScript {
    let prefix = '__san_';
    while (ir.content.includes(prefix)) prefix += '_';
    const slots = hasSlots(ir.template);
    const codes = [...generateScript(ir.script, prefix, slots)];
    if (ir.template.length || ir.script.events) {
        codes.push(generateContext(ir.script, prefix));
        for (const code of generateTemplate(ir, prefix, slots)) codes.push(code);
    }
    for (const plugin of plugins) {
        for (const code of plugin(ir, prefix)) codes.push(code);
    }
    return { lang: 'ts', codes };
}
