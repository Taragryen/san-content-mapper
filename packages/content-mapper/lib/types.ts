/** Half-open UTF-16 range relative to its containing source. */
export interface Range {
    start: number;
    end: number;
}

export interface ScriptIR {
    beforeExport: Range;
    expressionAndRest: Range;
}

export type TemplateNode =
    | { kind: 'read'; path: Range }
    | { kind: 'for'; binding: Range; iterable: Range; children: TemplateNode[] };

export interface SanIR {
    content: string;
    offsets: { script: number; template: number };
    script: ScriptIR;
    template: TemplateNode[];
}

export type Code = string | (Range & { source: 'script' | 'template' });
