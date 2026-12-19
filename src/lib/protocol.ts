// Wire shapes for the subset of typescript/schemas/contentmapper.schema.json we emit.
export interface InitializeParams {
    positionEncodings: ('utf-8' | 'utf-16')[];
    locale?: string;
}

export interface InitializeResult {
    diagnosticSource: string;
    positionEncoding: 'utf-16';
}

export interface CloseProjectParams {
    projectHandle: string;
}

export interface OpenProjectParams extends CloseProjectParams {
    configFileName: string;
    compilerOptions: Record<string, unknown>;
    options?: unknown;
}

export interface OpenProjectResult {
    configIdentity: string;
    watchedFiles: string[];
}

export interface TransformParams extends CloseProjectParams {
    fileName: string;
    content: string;
}

export interface TransformDiagnostic {
    start: number;
    length: number;
    code: number;
    messageText: string;
}

export type SpanMapping = [
    virtualStart: number,
    virtualLength: number,
    originalStart: number,
    originalLength: number,
    kind: 0 | 1,
    features?: number
];

export interface TransformResult {
    text: string;
    extension: '.ts';
    mappings: SpanMapping[];
    diagnostics?: TransformDiagnostic[];
    diagnosticDirectives?: {
        unusedExpectDirectiveDiagnostics: [];
        directives: [
            originalStart: number,
            originalLength: number,
            virtualStart: number,
            virtualEnd: number,
            policy: 0
        ][];
    };
}
