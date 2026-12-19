import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { expect, test } from 'vitest';
import { createProject, sfc } from './tsc.js';

type Step = { files: Record<string, string>; errors?: string[] };

async function watch(initial: Step, ...edits: Step[]) {
    const project = createProject();
    project.write(initial.files);
    // On older Node versions the tsc launcher spawns the native compiler instead
    // of replacing itself. Stop the whole group before removing the fixture.
    const child = spawn(process.execPath, [...project.args, '--watch', '--preserveWatchOutput'], {
        detached: process.platform !== 'win32'
    });
    const closed = once(child, 'close');
    function stop() {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
        else process.kill(-child.pid, 'SIGTERM');
    }
    const timer = setTimeout(stop, 30000);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => {
        stderr += chunk;
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    try {
        for (const step of [initial, ...edits]) {
            if (step !== initial) project.write(step.files);
            const errors = step.errors ?? [];
            const output: string[] = [];
            // Wait for the compiler's end-of-build marker before each edit.
            while (true) {
                const line = await lines.next();
                if (line.done)
                    throw new Error('Watch stopped before completion.\n' + output.join('\n') + stderr);
                const summary = /Found (\d+) errors?\. Watching for file changes\./.exec(line.value);
                if (summary) {
                    expect(
                        output.filter(line => line.includes('error ')),
                        output.join('\n')
                    ).toEqual(errors.map(error => expect.stringContaining(error)));
                    expect(Number(summary[1])).toBe(errors.length);
                    break;
                }
                output.push(line.value);
            }
        }
        expect(stderr).toBe('');
    } finally {
        clearTimeout(timer);
        stop();
        await closed;
    }
}

const factory = "import { defineComponent } from 'san';";

function app(template: string) {
    return {
        'App.san': sfc(
            template,
            `${factory}
export default defineComponent({ initData() { return { user: { name: 'San' } }; } });`
        )
    };
}

test('watch replaces stale diagnostics after incomplete expressions and remaps moved reads', async () => {
    await watch(
        { files: app('{{ user.missing }}'), errors: ["App.san(2,9): error TS2339: Property 'missing'"] },
        { files: app('{{ user. }}'), errors: ['App.san(1,11): error san1003'] },
        {
            files: app('<!-- {{ user.bad }} -->中文👋 {{ user.bad }}'),
            errors: ["App.san(2,37): error TS2339: Property 'bad'"]
        },
        { files: app('{{ user.name }}') }
    );
});

test('incremental builds remap cached diagnostics when only the source position changes', () => {
    const project = createProject({ noEmit: true, incremental: true, tsBuildInfoFile: 'cache.tsbuildinfo' });
    const bad = app('{{ user.bad }}');
    project.check(bad, ["App.san(2,9): error TS2339: Property 'bad'"]);
    expect(statSync(project.dir + '/cache.tsbuildinfo').size).toBeGreaterThan(0);
    project.check(app('<!-- {{ user.bad }} -->中文👋 {{ user.bad }}'), [
        "App.san(2,37): error TS2339: Property 'bad'"
    ]);
    project.check(app('{{ user.name }}'));
});

function child(type: 'number' | 'string') {
    const value = type === 'number' ? '1' : "'x'";
    return sfc(
        '<slot var-id="value"/>',
        `${factory}
export default defineComponent<{ value: ${type} }>({
    initData() { return { value: ${value} }; },
    picked() { this.fire('pick', ${value}); }
});`
    );
}

function parent(type: 'number' | 'string') {
    const value = type === 'number' ? '1' : "'x'";
    return sfc(
        `<x-card value="{{ ${value} }}" on-pick="save($event)">{{ save(id) }}</x-card>`,
        `${factory}
import Card from './Child.san';
export default defineComponent({
    components: { 'x-card': Card },
    save(n: ${type}) { return n; }
});`
    );
}

const wrongContract = [
    "Parent.san(2,19): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'",
    "Parent.san(2,39): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'",
    "Parent.san(2,56): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'"
];

test('watch rechecks props, events and slots in an unchanged parent after child edits', async () => {
    await watch(
        { files: { 'Child.san': child('number'), 'Parent.san': parent('number') } },
        { files: { 'Child.san': child('string') }, errors: wrongContract },
        { files: { 'Child.san': child('number') } }
    );
});

function declarations(files: Record<string, string>) {
    const producer = createProject({
        declaration: true,
        emitDeclarationOnly: true,
        noEmitOnError: true,
        rootDir: '.',
        outDir: 'types'
    });
    producer.check(files);
    return producer.dir + '/types/';
}

const options = { noEmit: true, allowArbitraryExtensions: true };

test('a separate San project checks the parent from a declaration alone', () => {
    const types = declarations({ 'Child.san': child('string') });
    const consumer = createProject(options);
    copyFileSync(types + 'Child.d.san.ts', consumer.dir + '/Child.d.san.ts');
    consumer.check({ 'Parent.san': parent('number') }, wrongContract);
    consumer.check({ 'Parent.san': parent('string') });
});

test('a plain TypeScript project consumes default and named exports without a mapper', () => {
    const types = declarations({
        'Child.san': child('number'),
        'Card.san': sfc(
            '<slot var-id="value"/>',
            `import { Component } from 'san';
export class Card extends Component<{ value: number }> {
    pick(id: number) { this.fire('pick', id); }
}`
        )
    });
    const consumer = createProject(options, false);
    for (const file of ['Child.d.san.ts', 'Card.d.san.ts'])
        copyFileSync(types + file, consumer.dir + '/' + file);
    const source = `import Child from './Child.san';
import { Card } from './Card.san';
declare const child: InstanceType<typeof Child>;
declare const card: Card;
child.picked();
card.pick(child.d.value);
card.pick("bad");
const label: string = child.d.value;`;
    consumer.check({ 'use.ts': source }, [
        "use.ts(7,11): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'",
        "use.ts(8,7): error TS2322: Type 'number' is not assignable to type 'string'"
    ]);
    consumer.check({ 'use.ts': source.replace('"bad"', '1').replace('label: string', 'label: number') });
});
