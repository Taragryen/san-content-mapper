import type { Code, ScriptIR } from '../types.js';

export function* generateScript(script: ScriptIR, prefix: string): Generator<Code> {
    const component = prefix + 'component';
    yield { ...script.beforeExport, source: 'script' };
    yield `const ${component} = `;
    yield { ...script.expressionAndRest, source: 'script' };
    yield `\nexport default ${component};\n`;
}
