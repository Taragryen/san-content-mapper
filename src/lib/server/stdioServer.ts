import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';
import type { ContentMapper } from '../mapper/contentMapper.js';
import type {
    CloseProjectParams,
    InitializeParams,
    InitializeResult,
    OpenProjectParams,
    TransformParams
} from '../protocol.js';

export function runMapperServer(mapper: ContentMapper) {
    const rpc = createMessageConnection(
        new StreamMessageReader(process.stdin),
        // oxlint-disable-next-line no-restricted-properties -- JSON-RPC owns stdout.
        new StreamMessageWriter(process.stdout)
    );
    rpc.onRequest('initialize', ({ positionEncodings }: InitializeParams): InitializeResult => {
        if (!positionEncodings.includes('utf-16')) throw new Error('San requires UTF-16 offsets');
        return { positionEncoding: 'utf-16', diagnosticSource: mapper.diagnosticSource };
    });
    rpc.onRequest('openProject', (params: OpenProjectParams) => mapper.openProject(params));
    rpc.onRequest('transform', (params: TransformParams) => mapper.transform(params));
    rpc.onRequest('closeProject', ({ projectHandle }: CloseProjectParams) => {
        mapper.closeProject(projectHandle);
        return null;
    });
    rpc.onClose(() => {
        mapper.dispose();
        rpc.dispose();
    });
    rpc.listen();
    return rpc;
}
