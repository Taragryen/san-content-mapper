import type { Code, EventPayload, Range, ScriptIR } from '../types.js';

export function* generateScript(script: ScriptIR, prefix: string, slots: boolean): Generator<Code> {
    const component = prefix + 'component';
    const factory = script.factory;
    const contract =
        script.contract?.generic || script.dataTypes || script.events || slots ? script.contract : undefined;
    function* copy(range: Range): Generator<Code> {
        if (!contract || contract.start < range.start || contract.end > range.end) {
            yield* copyFactory(range);
            return;
        }
        yield { start: range.start, end: contract.start, source: 'script' };
        if (contract.kind === 'factory') {
            yield `${prefix}expose(`;
            yield* copyFactory(contract);
            yield ')';
            yield { start: contract.end, end: range.end, source: 'script' };
        } else {
            yield `declare static readonly "san-content-mapper:contract": ${prefix}Contract;\n`;
            yield { start: contract.start, end: range.end, source: 'script' };
        }
    }
    function* copyFactory(range: Range): Generator<Code> {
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
    if (contract) {
        const schema = script.dataTypes ?? '{}';
        const data = `InstanceType<typeof ${component}>["d"]`;
        const props = contract.generic ? `Omit<${schema}, keyof ${data}> & ${data}` : schema;
        let readsData = false;
        function eventType(payload: EventPayload): string {
            if (typeof payload === 'string') return '(' + payload + ')';
            if ('fields' in payload) {
                const fields = payload.fields.map(
                    ([key, value]) => JSON.stringify(key) + ': ' + eventType(value)
                );
                return '{' + fields.join('; ') + '}';
            }
            if ('data' in payload) {
                readsData = true;
                return `${prefix}EventData<${JSON.stringify(payload.data)}>`;
            }
            return `${prefix}Instance extends { [K in ${JSON.stringify(payload.method)}]: (...args: infer A) => unknown } ? A[${payload.index}] : any`;
        }
        const events = new Map<string, string[]>();
        for (const event of script.events ?? []) {
            const types = events.get(event.name) ?? [];
            types.push('(' + eventType(event.type) + ')');
            events.set(event.name, types);
        }
        if (readsData) {
            yield `type ${prefix}EventData<K> = K extends keyof typeof ${prefix}ctx ? (typeof ${prefix}ctx)[K] : any;\n`;
        }
        const fields = [...events].map(([key, types]) => JSON.stringify(key) + ': ' + types.join(' | '));
        const open = contract.open || (!contract.generic && !script.dataTypes);
        yield `type ${prefix}Contract = {
    props: ${props}${open ? ' & Record<string, unknown>' : ''};
    events: { ${fields.join('; ')} };
    slots: ${slots ? `ReturnType<typeof ${prefix}render>` : 'never'};
};\n`;
        if (contract.kind === 'factory') {
            yield `declare function ${prefix}expose<C>(ctor: C): C & {readonly "san-content-mapper:contract": ${prefix}Contract};\n`;
        }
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
