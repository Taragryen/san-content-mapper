import type { Code, Range, SanIR, TemplateNode } from '../types.js';

export function* generateTemplate(ir: SanIR, prefix: string): Generator<Code> {
    const context = prefix + 'ctx';
    const offset = ir.offsets.template;
    const read = (range: Range) => ir.content.slice(offset + range.start, offset + range.end);
    yield* render(ir.template, new Set());

    function* expression(path: Range, scope: Set<string>): Generator<Code> {
        const root = read(path).split('.', 1)[0]!;
        if (!scope.has(root)) yield context + '.';
        yield { ...path, source: 'template' };
    }

    function* render(nodes: TemplateNode[], scope: Set<string>): Generator<Code> {
        for (const node of nodes) {
            if (node.kind === 'read') {
                yield 'void ';
                yield* expression(node.path, scope);
                yield ';\n';
                continue;
            }
            // Evaluate the iterable before introducing the binding, including item in item.children.
            const items = prefix + 'items';
            yield `{\nconst ${items} = `;
            yield* expression(node.iterable, scope);
            yield ';\nfor (const ';
            yield { ...node.binding, source: 'template' };
            yield ` of ${items}) {\n`;
            const name = read(node.binding);
            yield* render(node.children, new Set(scope).add(name));
            yield '}\n}\n';
        }
    }
}
