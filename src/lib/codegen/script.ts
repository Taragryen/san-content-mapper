import type { Code, Range, ScriptIR } from '../types.js';

export function* generateScript(script: ScriptIR, prefix: string): Generator<Code> {
    const component = prefix + 'component';
    const factory = script.factory;
    function* copy(range: Range): Generator<Code> {
        if (!factory || factory.start < range.start || factory.end > range.end) {
            yield { ...range, source: 'script' };
            return;
        }
        // defineComponent<Data> defaults Options to {}. Infer it in a second
        // call while retaining San's parameter constraints and contextual this.
        yield { start: range.start, end: factory.start, source: 'script' };
        yield `${prefix}define(`;
        yield { start: factory.start, end: factory.end, source: 'script' };
        yield ')';
        yield { start: factory.end, end: factory.open, source: 'script' };
        yield '()';
        yield { start: factory.open, end: range.end, source: 'script' };
    }

    yield* copy(script.beforeExport);
    if (script.name) {
        yield `\ndeclare const ${component}: typeof ${script.name};\n`;
    } else {
        yield `const ${component} = `;
        yield* copy(script.expressionAndRest);
        yield `\nexport default ${component};\n`;
    }
    if (factory) {
        yield `declare function ${prefix}define(factory: typeof import('san').defineComponent):
    <D extends {}>() => <O extends {}>(...args: Parameters<typeof factory<D, O>>) => ReturnType<typeof factory<D, O>>;\n`;
    }
}

export function generateContext(script: ScriptIR, p: string) {
    // Prefer explicit data over defaults, and computed results over stored values.
    // Omit overlapping keys before merging so incompatible types never intersect to never.
    // With no explicit type, San infers T through Partial<T> and can lose optional modifiers.
    const data = script.explicitData ? `${p}Merge<${p}Defaults, ${p}Instance["d"]>` : `${p}Defaults`;
    return `declare const ${p}instance: InstanceType<typeof ${p}component>;
type ${p}Instance = typeof ${p}instance;
type ${p}Merge<A, B> = A extends unknown ? Omit<A, keyof B> & B : never;
type ${p}Defaults = ${p}Instance extends { initData(): infer D } ? D : {};
type ${p}Data = ${data};
declare const ${p}filters: ${p}Instance extends { filters: infer F } ? F :
    typeof ${p}component extends { filters: infer F } ? F : {};
type ${p}Computed = ${p}Instance extends { computed: infer C } ? C :
    typeof ${p}component extends { computed: infer C } ? C : {};
type ${p}Result<F> = F extends (...args: never[]) => infer T ? (0 extends 1 & T ? unknown : T) : unknown;
declare const ${p}ctx: ${p}Merge<${p}Merge<${script.dataTypes ?? '{}'}, ${p}Data>, {
    readonly [K in keyof ${p}Computed]: ${p}Result<${p}Computed[K]>
}>;\n`;
}
