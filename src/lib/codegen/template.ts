import type { Code, Range, SanIR, TemplateExpression, TemplateNode } from '../types.js';

// The empty key carries the current template data receiver. Other entries
// are loop aliases or $event that take priority over that receiver.
type Scope = Map<string, string>;

export function* generateTemplate(ir: SanIR, prefix: string, slots: boolean): Generator<Code> {
    const offset = ir.offsets.template;
    const read = (range: Range) => ir.content.slice(offset + range.start, offset + range.end);
    let nextScope = 0;
    const receiver = (scope: Scope) => scope.get('') ?? prefix + 'ctx';
    if (ir.script.components || slots) {
        yield `declare function ${prefix}extend<C,L,S>(ctx:C, locals:L, vars:S): ${prefix}Merge<${prefix}Merge<C,L>,S>;\n`;
    }
    if (ir.script.components) {
        yield `type ${prefix}Registry = typeof ${prefix}component extends {components: infer R} ? R :
    ${prefix}Instance extends {components: infer R} ? R : {};
type ${prefix}Child<K> = K extends keyof ${prefix}Registry ? ${prefix}Registry[K] : unknown;
type ${prefix}Props<C> = 0 extends 1 & C ? Record<string, unknown> : [C] extends [{readonly "san-content-mapper:contract": {props: infer P}}] ? P : Record<string, unknown>;
type ${prefix}Event<C,N> = [C] extends [{readonly "san-content-mapper:contract": {events: infer E}}] ? N extends keyof E ? E[N] : any : any;
type ${prefix}Slot<C,N> = [C] extends [{readonly "san-content-mapper:contract": {slots: infer S}}] ?
    ${prefix}Vars<S,N> : {};
type ${prefix}Vars<S,N> = [Extract<S,{name:N}>] extends [never] ? {} :
    Extract<S,{name:N}> extends {vars: infer V} ? V : {};
type ${prefix}Value<P, K> = K extends keyof P ? P[K] : unknown;
type ${prefix}Read<P, K> = K extends keyof P ? P[K] : any;
`;
    }
    if (slots) yield `function ${prefix}render() {\n`;
    yield* render(ir.template, new Map());
    if (slots) yield 'return undefined;\n}\n';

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
                yield {
                    prefix: (root.method ? prefix + 'instance' : receiver(scope)) + '.',
                    anchor: root.start
                };
            }
            start = root.start;
        }
        yield { source: 'template', start, end: path.end };
    }

    // The assignment already checks the whole path. Query the type without
    // emitting another read (and a second diagnostic for an unknown field).
    function bindingType(path: TemplateExpression, scope: Scope) {
        const text = read(path);
        if (!/^[\w$]+(?:\s*\.\s*[\w$]+)*$/.test(text)) return;
        const keys = text.split(/\s*\.\s*/);
        const local = scope.get(keys[0]!);
        if (local && local !== 'local') return;
        let type = 'typeof ' + (local ? keys.shift() : receiver(scope));
        for (const key of keys) type = `${prefix}Read<${type}, ${JSON.stringify(key)}>`;
        return type;
    }

    function* filterSteps(
        node: Extract<TemplateNode, { kind: 'filter' }>,
        scope: Scope,
        target?: string
    ): Generator<Code> {
        yield '{\n';
        for (const [index, step] of node.steps.entries()) {
            const result = prefix + 'filtered';
            const last = index + 1 === node.steps.length;
            yield last ? (target ? `((_: ${target}) => {})(` : 'void ') : `const ${result}${index} = `;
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
            yield last && target ? '));\n' : ');\n';
        }
        yield '}\n';
    }

    function* scoped(children: TemplateNode[], scope: Scope, vars: string): Generator<Code> {
        if (!children.length) return;
        const context = prefix + 'scope' + nextScope++;
        const locals: string[] = [];
        for (const [name, kind] of scope) {
            if (!name) continue;
            if (kind === 'local') locals.push(name);
            else
                locals.push(JSON.stringify(name) + (kind === 'fallback' ? ': null as any' : ': 0 as number'));
        }
        yield `const ${context} = ${prefix}extend(${receiver(scope)}, {${locals.join(',')}}, ${vars});\nvoid ${context};\n`;
        yield* render(children, new Map([['', context]]));
    }

    function* render(nodes: TemplateNode[], scope: Scope, tag?: string): Generator<Code> {
        for (const node of nodes) {
            if (node.kind === 'slot') {
                const vars = prefix + 'vars' + nextScope++;
                yield `{\nconst ${vars} = {\n`;
                if (node.bind) {
                    yield '...(';
                    yield* expression(node.bind, scope);
                    yield '),\n';
                }
                for (const item of node.vars) {
                    yield JSON.stringify(item.name) + ': ';
                    if (item.path) yield* expression(item.path, scope);
                    else yield 'null as any';
                    yield ',\n';
                }
                yield '};\n';
                // Let TypeScript infer slot types inside their actual branch and
                // loop scope, without a second copy of any mapped expressions.
                if (node.name !== undefined) {
                    yield `if (${prefix}ctx as unknown as boolean) return {name: ${JSON.stringify(node.name)} as const, vars: ${vars}};\n`;
                } else yield `void ${vars};\n`;
                yield* scoped(node.children, scope, vars);
                yield '}\n';
            } else if (node.kind === 'projection') {
                if (node.name === undefined) yield* render(node.children, scope);
                else {
                    yield '{\n';
                    yield* scoped(
                        node.children,
                        scope,
                        `null as unknown as ${prefix}Slot<${prefix}Child<${tag}>,${JSON.stringify(node.name)}>`
                    );
                    yield '}\n';
                }
            } else if (node.kind === 'element') {
                const props = prefix + 'PropsHere';
                const keys = node.props.map(prop => JSON.stringify(prop.name)).join(' | ') || 'never';
                yield `{\ntype ${props} = ${prefix}Props<${prefix}Child<${JSON.stringify(node.tag)}>>;\n`;
                // Separate presence, key and value checks so one error never masks another.
                if (!node.spread) {
                    yield `((_: Omit<${props}, ${keys}>) => {})(`;
                    yield { prefix: '{}', anchor: node.start };
                    yield ');\n';
                }
                for (const prop of node.props) {
                    const key = JSON.stringify(prop.name);
                    if (!['id', 'class', 'style'].includes(prop.name)) {
                        yield `((_: keyof ${props}) => {})(`;
                        yield { prefix: key, anchor: prop.key };
                        yield ');\n';
                    }
                    if (prop.filter)
                        yield* filterSteps(prop.filter, scope, `${prefix}Value<${props}, ${key}>`);
                    else if (prop.expression || prop.mixed || prop.literal !== undefined) {
                        const target = prop.binding && prop.expression && bindingType(prop.expression, scope);
                        if (prop.binding && !target) continue;
                        yield `((_: ${prefix}Value<${props}, ${key}>) => {})(`;
                        if (target && prop.expression)
                            yield { prefix: `null as unknown as ${target}`, anchor: prop.expression.start };
                        else if (prop.expression) yield* expression(prop.expression, scope);
                        else
                            yield {
                                prefix: prop.mixed ? "('' as string)" : JSON.stringify(prop.literal),
                                anchor: prop.literal === true ? prop.key : prop.value.start
                            };
                        yield ');\n';
                    }
                }
                yield* render(node.attributes, scope, JSON.stringify(node.tag));
                yield* render(node.children, scope, JSON.stringify(node.tag));
                yield '}\n';
            } else if (node.kind === 'read') {
                yield 'void (';
                yield* expression(node.path, scope);
                yield ');\n';
            } else if (node.kind === 'filter') {
                yield* filterSteps(node, scope);
            } else if (node.kind === 'binding') {
                // A conditional assignment of never probes writability without
                // changing the inferred type of subsequent template reads.
                yield `if (${prefix}ctx as unknown as boolean) { `;
                yield { prefix: '(', anchor: node.path.start };
                yield* expression(node.path, scope);
                yield ') = null as never; }\n';
            } else if (node.kind === 'event') {
                const name = JSON.stringify(node.name);
                const native = `(HTMLElementEventMap & Record<string, Event>)[${name}]`;
                const type = tag
                    ? `${tag} extends keyof ${prefix}Registry ? ${prefix}Event<${prefix}Child<${tag}>,${name}> : ${native}`
                    : native;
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
                // San renders no children for a null or absent list.
                const list = `(${items} ?? [])`;
                yield node.index ? `] of ${list}.entries()) {\n` : ` of ${list}) {\n`;
                yield* render(node.children, inner);
                yield '}\n}\n';
            }
        }
    }
}
