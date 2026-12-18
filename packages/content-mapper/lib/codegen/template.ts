import type { Code, Range, SanIR, TemplateExpression, TemplateNode } from '../types.js';

export function* generateTemplate(ir: SanIR, prefix: string): Generator<Code> {
    const offset = ir.offsets.template;
    const read = (range: Range) => ir.content.slice(offset + range.start, offset + range.end);
    yield* render(ir.template, new Set());

    function* expression(path: TemplateExpression, scope: Set<string>): Generator<Code> {
        let start = path.start;
        for (const root of path.roots) {
            if (!root.method && scope.has(read(root))) continue;
            if (start < root.start) yield { source: 'template', start, end: root.start };
            yield { prefix: prefix + (root.method ? 'instance.' : 'ctx.'), anchor: root.start };
            start = root.start;
        }
        yield { source: 'template', start, end: path.end };
    }

    function* render(nodes: TemplateNode[], scope: Set<string>): Generator<Code> {
        for (const node of nodes) {
            if (node.kind === 'read') {
                yield 'void (';
                yield* expression(node.path, scope);
                yield ');\n';
            } else if (node.kind === 'if') {
                for (const [i, branch] of node.branches.entries()) {
                    if (i) yield 'else ';
                    if (branch.condition) {
                        yield 'if (';
                        yield* expression(branch.condition, scope);
                        yield ') ';
                    }
                    yield '{\n';
                    yield* render(branch.children, scope);
                    yield '}\n';
                }
            } else {
                // Evaluate the iterable before introducing the binding, including item in item.children.
                const items = prefix + 'items';
                const inner = new Set(scope).add(read(node.binding));
                yield `{\nconst ${items} = `;
                yield* expression(node.iterable, scope);
                yield ';\nfor (const ';
                if (node.index) {
                    inner.add(read(node.index));
                    yield '[';
                    yield { ...node.index, source: 'template' };
                    yield ', ';
                }
                yield { ...node.binding, source: 'template' };
                yield node.index ? `] of ${items}.entries()) {\n` : ` of ${items}) {\n`;
                yield* render(node.children, inner);
                yield '}\n}\n';
            }
        }
    }
}
