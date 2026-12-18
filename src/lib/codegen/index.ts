import type { Code, SanIR } from '../types.js';
import { generateScript } from './script.js';
import { generateTemplate } from './template.js';

export interface ServiceScript {
    lang: 'ts';
    codes: Code[];
}

export type CodegenPlugin = (ir: SanIR, prefix: string) => Iterable<Code>;

export function generateServiceScript(ir: SanIR, plugins: readonly CodegenPlugin[] = []): ServiceScript {
    let prefix = '__san_';
    while (ir.content.includes(prefix)) prefix += '_';
    const codes = [...generateScript(ir.script, prefix)];
    if (ir.template.length) {
        codes.push(`declare const ${prefix}instance: InstanceType<typeof ${prefix}component>;\n`);
        codes.push(
            `declare const ${prefix}ctx: ReturnType<InstanceType<typeof ${prefix}component>["initData"]>;\n`
        );
        for (const code of generateTemplate(ir, prefix)) codes.push(code);
    }
    for (const plugin of plugins) {
        for (const code of plugin(ir, prefix)) codes.push(code);
    }
    return { lang: 'ts', codes };
}
