import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'vitest';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';

test('stdio negotiates UTF-16, handles project closure and exits on EOF', { timeout: 10000 }, async t => {
    const child = spawn(process.execPath, ['dist/start.js']);
    const exit = new Promise<number | null>(resolve => child.on('exit', resolve));
    const rpc = createMessageConnection(
        new StreamMessageReader(child.stdout),
        new StreamMessageWriter(child.stdin)
    );
    t.onTestFinished(() => {
        rpc.dispose();
        if (child.exitCode === null) child.kill();
    });
    rpc.listen();
    await assert.rejects(rpc.sendRequest('initialize', { positionEncodings: ['utf-8'] }), /UTF-16/);
    assert.deepEqual(await rpc.sendRequest('initialize', { positionEncodings: ['utf-16'] }), {
        diagnosticSource: 'san',
        positionEncoding: 'utf-16'
    });
    const projectHandle = 'stdio';
    await rpc.sendRequest('openProject', {
        projectHandle,
        configFileName: resolve('playground/tsconfig.json'),
        compilerOptions: {}
    });
    const params = {
        projectHandle,
        fileName: resolve('Example.san'),
        content: '<template>{{ x }}</template><script>export default defineComponent({})</script>'
    };
    await rpc.sendRequest('transform', params);
    assert.equal(await rpc.sendRequest('closeProject', { projectHandle }), null);
    await assert.rejects(rpc.sendRequest('transform', params), /Unknown San project/);
    child.stdin.end();
    assert.equal(await exit, 0);
});
