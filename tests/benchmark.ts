import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';
import type { TransformResult } from 'san-content-mapper';
import { withWatch } from './watch.ts';

const sizes = [100, 1000, 5000];
const samples = 20;
const require = createRequire(import.meta.url);
const ps = promisify(execFile);
const compilerOptions = { strict: true, noEmit: true, skipLibCheck: true };

function source(id: number) {
    return `<template>
<ul><li s-for="row, i in rows" on-click="pick(row.id)">{{ i }} {{ row.title }}</li></ul>
</template>
<script lang="ts">
import { defineComponent } from 'san';
export default defineComponent({
    initData() { return { rows: [{ id: ${id}, title: 'San' }] }; },
    pick(id: number) { return id; }
});
</script>`;
}

const valid = source(0);
const invalid = valid.replace('row.title', 'row.missing');
const column = invalid.split('\n')[1]!.indexOf('missing') + 1;
const diagnostic = `Case0.san(2,${column}): error TS2339: Property 'missing'`;

function percentiles(times: number[]) {
    const sorted = [...times].sort((a, b) => a - b);
    const quantile = (p: number) => sorted[Math.ceil(p * sorted.length) - 1]!;
    return { p50Ms: quantile(0.5), p95Ms: quantile(0.95) };
}

// Include process startup, protocol negotiation and the native parser's first request.
async function measureMapper(dir: string) {
    const start = performance.now();
    const child = spawn(process.execPath, ['dist/start.js'], {
        env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' },
        timeout: 30000
    });
    const closed = once(child, 'close');
    const rpc = createMessageConnection(
        new StreamMessageReader(child.stdout),
        new StreamMessageWriter(child.stdin)
    );
    rpc.listen();
    try {
        const projectHandle = 'benchmark';
        await rpc.sendRequest('initialize', { positionEncodings: ['utf-16'] });
        await rpc.sendRequest('openProject', {
            projectHandle,
            configFileName: resolve(dir, 'tsconfig.json'),
            compilerOptions
        });
        const fileName = resolve(dir, 'Case0.san');
        const transform = (content: string) =>
            rpc.sendRequest<TransformResult>('transform', { projectHandle, fileName, content });
        const original = await transform(valid);
        const coldMs = performance.now() - start;
        assert.equal(original.diagnostics, undefined);
        assert.ok(original.mappings.length);

        // Only time the RPC round trip, excluding the output comparisons.
        const changed = await transform(invalid);
        assert.equal(changed.diagnostics, undefined);
        assert.ok(changed.text.includes('row.missing'));
        assert.deepEqual(await transform(valid), original);
        const times: number[] = [];
        for (let i = 0; i < samples; i++) {
            const broken = i % 2 === 0;
            const before = performance.now();
            const result = await transform(broken ? invalid : valid);
            times.push(performance.now() - before);
            assert.deepEqual(result, broken ? changed : original);
        }
        return { coldMs, rpc: percentiles(times) };
    } finally {
        child.stdin.end();
        await closed;
        rpc.dispose();
    }
}

// Each watch process has a dedicated group containing tsc, the mapper and the parser.
async function groupRSS(pid: number) {
    const { stdout } = await ps('ps', ['-axo', 'pgid=,rss=']);
    let kib = 0;
    for (const line of stdout.trim().split('\n')) {
        const [group, rss] = line.trim().split(/\s+/);
        if (Number(group) === pid) kib += Number(rss);
    }
    assert.ok(kib > 0, 'Cannot sample the compiler process group');
    return kib / 1024;
}

async function measure(dir: string, files: number) {
    const config = {
        compilerOptions,
        contentMappers: [{ package: '..' }],
        include: ['*.san']
    };
    writeFileSync(dir + '/tsconfig.json', JSON.stringify(config));
    for (let i = 0; i < files; i++) writeFileSync(dir + '/Case' + i + '.san', source(i));

    const mapper = await measureMapper(dir);
    const args = [
        'node_modules/typescript/bin/tsc',
        '-p',
        dir,
        '--runExternalCode',
        '--pretty',
        'false',
        '--locale',
        'en'
    ];
    const start = performance.now();
    await withWatch(
        args,
        async (nextBuild, pid) => {
            let peakMiB = 0;
            let monitoring = true;
            async function monitor() {
                while (monitoring) {
                    peakMiB = Math.max(peakMiB, await groupRSS(pid));
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
            async function compile() {
                assert.deepEqual(await nextBuild(), []);
                const fullMs = performance.now() - start;
                const edits: number[] = [];
                // Warm up both the error and recovery paths before taking samples.
                for (let i = -2; i < samples; i++) {
                    const broken = i % 2 === 0;
                    const before = performance.now();
                    writeFileSync(dir + '/Case0.san', broken ? invalid : valid);
                    const errors = await nextBuild();
                    const elapsed = performance.now() - before;
                    if (broken) {
                        assert.equal(errors.length, 1);
                        assert.ok(errors[0]?.includes(diagnostic), errors.join('\n'));
                    } else assert.deepEqual(errors, []);
                    if (i >= 0) edits.push(elapsed);
                }
                return { fullMs, edits };
            }
            const [{ fullMs, edits }] = await Promise.all([
                compile().finally(() => {
                    monitoring = false;
                }),
                monitor()
            ]);
            const result = {
                files,
                ...mapper,
                fullMs,
                ...percentiles(edits),
                peakMiB,
                edits
            };
            console.log(
                JSON.stringify(result, (_, v: unknown) =>
                    typeof v === 'number' ? Math.round(v * 10) / 10 : v
                )
            );
        },
        180000
    );
}

assert.ok(['darwin', 'linux'].includes(process.platform), 'RSS sampling requires macOS or Linux ps');
console.log(
    JSON.stringify({
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        typescript: require('typescript/package.json').version,
        san: require('san/package.json').version
    })
);
for (const files of sizes) {
    const dir = mkdtempSync('.fixture-bench-');
    try {
        await measure(dir, files);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
