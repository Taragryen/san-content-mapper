import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';
import { transform } from './transform.js';

const rpc = createMessageConnection(
    new StreamMessageReader(process.stdin),
    new StreamMessageWriter(process.stdout)
);
rpc.onRequest('initialize', () => ({ positionEncoding: 'utf-16', diagnosticSource: 'san' }));
rpc.onRequest('openProject', () => ({}));
rpc.onRequest('transform', ({ content }) => transform(content));
rpc.onNotification('closeProject', () => {});
rpc.onClose(() => process.exit(0));
rpc.listen();
