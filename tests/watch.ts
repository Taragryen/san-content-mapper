import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

export async function withWatch(
    args: string[],
    run: (nextBuild: () => Promise<string[]>, pid: number) => Promise<void>,
    timeout = 30000
) {
    // On older Node versions the tsc launcher spawns the native compiler instead
    // of replacing itself. Stop the whole group before removing the fixture.
    const child = spawn(process.execPath, [...args, '--watch', '--preserveWatchOutput'], {
        detached: process.platform !== 'win32'
    });
    const closed = once(child, 'close');
    function stop() {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
        else process.kill(-child.pid, 'SIGTERM');
    }
    const timer = setTimeout(stop, timeout);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => {
        stderr += chunk;
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function nextBuild() {
        const output: string[] = [];
        // Advance only once tsc has finished reporting this build's diagnostics.
        while (true) {
            const line = await lines.next();
            if (line.done) throw new Error('Watch stopped before completion.\n' + output.join('\n') + stderr);
            const summary = /Found (\d+) errors?\. Watching for file changes\./.exec(line.value);
            if (summary) {
                const errors = output.filter(line => line.includes('error '));
                assert.equal(errors.length, Number(summary[1]), output.join('\n'));
                return errors;
            }
            output.push(line.value);
        }
    }
    try {
        assert.ok(child.pid);
        await run(nextBuild, child.pid);
        assert.equal(stderr, '');
    } finally {
        clearTimeout(timer);
        stop();
        await closed;
    }
}
