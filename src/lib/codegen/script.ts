import type { Code, EventPayload, Range, ScriptIR } from '../types.js';

export function* generateScript(script: ScriptIR, prefix: string, slots: boolean): Generator<Code> {
    const component = prefix + 'component';
    const factory = script.factory;
    const setup = script.composition;
    const js = script.jsOptions;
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
        if (setup && setup.start >= range.start && setup.end <= range.end) {
            yield { start: range.start, end: setup.start, source: 'script' };
            yield prefix + 'creator';
            yield { start: setup.end, end: range.end, source: 'script' };
            return;
        }
        if (js && js.start >= range.start && js.end <= range.end) {
            yield { start: range.start, end: js.start, source: 'script' };
            yield `${prefix}options(`;
            yield { start: js.start, end: js.connectorEnd ?? js.end, source: 'script' };
            yield ')';
            if (js.connectorEnd) yield { start: js.connectorEnd, end: js.end, source: 'script' };
            yield { start: js.end, end: range.end, source: 'script' };
            return;
        }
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

    if (setup) yield* copySetup(setup, prefix);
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
    if (js) {
        // Infer the options independently. San's factory constraints can erase
        // all method and filter names when a JS callback lacks annotations.
        const connect = js.connectorEnd ? '(connector: unknown) => ' : '';
        yield `declare const ${prefix}options: ${connect}<O extends {}>(
    options: O & ThisType<import('san').Component<{}> & O>
) => import('san').DefinedComponentClass<O extends { initData(): infer D extends {} } ? D : {}, O>;\n`;
    }
    if (factory) {
        yield `declare function ${prefix}define(factory: typeof import('san').defineComponent):
    <D extends {}>() => <O extends {}>(...args: Parameters<typeof factory<D, O>>) => ReturnType<typeof factory<D, O>>;\n`;
    }
}

// Capture each registration once inside the creator, where its local types are in scope.
// The synthetic result is private to the template and leaves the public data generic intact.
function* copySetup(setup: NonNullable<ScriptIR['composition']>, prefix: string): Generator<Code> {
    const { bodyEnd, registrations } = setup;
    const fields = {
        data: [] as string[],
        computed: [] as string[],
        method: [] as string[],
        filters: [] as string[],
        components: [] as string[]
    };
    yield `declare function ${prefix}capture<R>(
    creator: (...args: Parameters<Parameters<typeof import('san-composition').defineComponent>[0]>) => R
): () => R;
const ${prefix}creator = ${prefix}capture(`;
    let cursor = setup.start;
    for (const [i, item] of registrations.entries()) {
        const variable = prefix + 'value' + i;
        yield { start: cursor, end: item.insert, source: 'script' };
        yield (item.declaration ? '' : 'const ') + variable + ' = (';
        yield { start: item.start, end: item.end, source: 'script' };
        yield ')';
        // Keep contextual parameter types for unannotated callbacks.
        if (item.kind === 'method' || item.kind === 'filters') {
            const fn = '(...args: any[]) => any';
            yield ' satisfies ' + (item.name === undefined ? 'Record<string, ' + fn + '>' : fn);
        }
        yield item.declaration ? ', ' : ';\n';
        yield { start: item.insert, end: item.start, source: 'script' };
        yield variable;
        cursor = item.end;
        const value = !item.proxy
            ? variable
            : item.kind === 'computed'
              ? variable + '.get'
              : variable + '.get()';
        fields[item.kind].push(
            item.name === undefined ? '...' + variable : JSON.stringify(item.name) + ': ' + value
        );
    }
    yield { start: cursor, end: bodyEnd, source: 'script' };
    yield `\n;return { defaults: {${fields.data.join(', ')}}, methods: {${fields.method.join(', ')}},
        computed: {${fields.computed.join(', ')}}, filters: {${fields.filters.join(', ')}}, components: {${fields.components.join(', ')}} };\n`;
    yield { start: bodyEnd, end: setup.end, source: 'script' };
    yield ');\n';
}

export function generateContext(script: ScriptIR, p: string) {
    // Prefer explicit data over defaults, and computed results over stored values.
    // Omit overlapping keys before merging so incompatible types never intersect to never.
    // With no explicit type, San infers T through Partial<T> and can lose optional modifiers.
    const data = script.explicitData ? `${p}Merge<${p}Defaults, ${p}Instance["d"]>` : `${p}Defaults`;
    const keys = script.jsOptions?.dataKeys.map(key => JSON.stringify(key)).join(' | ');
    const schema = script.dataTypes ?? '{}';
    const base = keys ? `${p}Merge<Record<${keys}, any>, ${schema}>` : schema;
    // Empty array defaults in JS are often populated by later data.set calls.
    const defaults = script.jsOptions
        ? `{ [K in keyof D]: D[K] extends never[] ? K extends keyof ${schema} ? (${schema})[K] : any[] : D[K] }`
        : 'D';
    const setup = `ReturnType<typeof ${p}creator>`;
    const extra = script.composition
        ? ` & ${setup}["methods"] & Pick<${setup}, "computed" | "filters" | "components">`
        : '';
    const initial = script.composition
        ? `${setup}["defaults"]`
        : `${p}Instance extends { initData(): infer D } ? ${defaults} : {}`;
    return `declare const ${p}instance: InstanceType<typeof ${p}component>${extra};
type ${p}Instance = typeof ${p}instance;
type ${p}Merge<A, B> = A extends unknown ? Omit<A, keyof B> & B : never;
type ${p}Defaults = ${initial};
type ${p}Data = ${data};
declare const ${p}filters: ${p}Instance extends { filters: infer F } ? F :
    typeof ${p}component extends { filters: infer F } ? F : {};
type ${p}Computed = ${p}Instance extends { computed: infer C } ? C :
    typeof ${p}component extends { computed: infer C } ? C : {};
type ${p}Result<F> = F extends (...args: never[]) => infer T ? (0 extends 1 & T ? unknown : T) : unknown;
declare const ${p}ctx: ${p}Merge<${p}Merge<${base}, ${p}Data>, {
    readonly [K in keyof ${p}Computed]: ${p}Result<${p}Computed[K]>
}>;\n`;
}
