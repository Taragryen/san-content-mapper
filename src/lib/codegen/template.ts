import type { Code, Range, SanIR, TemplateExpression, TemplateNode } from '../types.js';

type Scope = Map<string, 'local' | 'fallback' | 'implicitIndex'>;

export function* generateTemplate(ir: SanIR, prefix: string): Generator<Code> {
    const offset = ir.offsets.template;
    const read = (range: Range) => ir.content.slice(offset + range.start, offset + range.end);
    yield* render(ir.template, new Map());

    function* expression(path: TemplateExpression, scope: Scope): Generator<Code> {
        let start = path.start;
        for (const root of path.roots) {
            const local = root.method ? undefined : scope.get(read(root));
            if (local === 'local' && !root.shorthand) continue;
            if (start < root.start) yield { source: 'template', start, end: root.start };
            if (root.shorthand) yield read(root) + ': ';
            if (local === 'fallback' || local === 'implicitIndex') {
                // Keep the written alias and the rest of a mixed expression
                // mapped, even when the loop cannot supply a typed binding.
                const type = local === 'fallback' ? 'any' : '{ readonly $index: number }';
                yield { prefix: `({} as ${type}).`, anchor: root.start };
            } else if (!local) {
                yield { prefix: prefix + (root.method ? 'instance.' : 'ctx.'), anchor: root.start };
            }
            start = root.start;
        }
        yield { source: 'template', start, end: path.end };
    }

    function* render(nodes: TemplateNode[], scope: Scope): Generator<Code> {
        for (const node of nodes) {
            if (node.kind === 'read') {
                yield 'void (';
                yield* expression(node.path, scope);
                yield ');\n';
            } else if (node.kind === 'filter') {
                yield '{\n';
                for (const [index, step] of node.steps.entries()) {
                    const result = prefix + 'filtered';
                    yield index + 1 === node.steps.length ? 'void ' : `const ${result}${index} = `;
                    if (step.name && ir.script.filters?.includes(read(step.name))) {
                        yield { prefix: prefix + 'filters.', anchor: step.name.start };
                        yield { source: 'template', ...step.name };
                    } else {
                        // Check each argument independently. A skipped stage has no
                        // known return type to constrain the next filter's input.
                        yield '((..._: unknown[]) => null as never)';
                    }
                    yield '(';
                    if (index) {
                        // A chain mismatch belongs to the receiving filter.
                        yield step.name
                            ? { prefix: result + (index - 1), anchor: step.name.start }
                            : result + (index - 1);
                    } else if (node.input) yield* expression(node.input, scope);
                    else yield 'null as never';
                    for (const arg of step.args) {
                        yield ', ';
                        if (arg) yield* expression(arg, scope);
                        else yield 'null as never';
                    }
                    yield ');\n';
                }
                yield '}\n';
            } else if (node.kind === 'binding') {
                // A conditional assignment of never probes writability without
                // changing the inferred type of subsequent template reads.
                yield `if (${prefix}ctx as unknown as boolean) { `;
                yield { prefix: '(', anchor: node.path.start };
                yield* expression(node.path, scope);
                yield ') = null as never; }\n';
            } else if (node.kind === 'event') {
                const type = `(HTMLElementEventMap & Record<string, Event>)[${JSON.stringify(node.name)}]`;
                if (node.implicit) {
                    // Check the handler at its mapped name. It can ignore the event.
                    yield `((_: ($event: ${type}) => unknown) => {})(`;
                    yield* expression(node.path, scope);
                    yield ');\n';
                } else {
                    const inner = new Map(scope);
                    yield '{\n';
                    if (node.path.roots.some(root => !root.method && read(root) === '$event')) {
                        inner.set('$event', 'local');
                        yield `const $event = null as unknown as ${type};\n`;
                    }
                    yield* expression(node.path, inner);
                    yield ';\n}\n';
                }
            } else if (node.kind === 'fallback') {
                const inner = new Map(scope);
                for (const name of node.aliases) inner.set(name, 'fallback');
                yield* render(node.children, inner);
            } else if (node.kind === 'if') {
                for (const [i, branch] of node.branches.entries()) {
                    if (i) yield 'else ';
                    if (branch.condition === null) {
                        // Keep both paths reachable and preserve earlier guards.
                        yield `if (${prefix}ctx as unknown as boolean) `;
                    } else if (branch.condition) {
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
                const inner = new Map(scope).set(read(node.binding), 'local');
                yield `{\nconst ${items} = `;
                yield* expression(node.iterable, scope);
                // San can write a two-way binding back through the item alias.
                yield ';\nfor (let ';
                if (node.index) {
                    inner.set(read(node.index), 'local');
                    yield '[';
                    yield { ...node.index, source: 'template' };
                    yield ', ';
                } else {
                    inner.set('$index', 'implicitIndex');
                }
                yield { ...node.binding, source: 'template' };
                yield node.index ? `] of ${items}.entries()) {\n` : ` of ${items}) {\n`;
                yield* render(node.children, inner);
                yield '}\n}\n';
            }
        }
    }
}
