/** Half-open UTF-16 range relative to its containing source. */
export interface Range {
    start: number;
    end: number;
}

export interface ScriptIR {
    beforeExport: Range;
    expressionAndRest: Range;
}

export interface TemplateExpression extends Range {
    /** Identifiers that resolve against data, a loop binding or the component. */
    roots: (Range & { method: boolean })[];
}

export type TemplateNode =
    | { kind: 'read'; path: TemplateExpression }
    | { kind: 'for'; binding: Range; index?: Range; iterable: TemplateExpression; children: TemplateNode[] }
    | { kind: 'if'; branches: { condition?: TemplateExpression; children: TemplateNode[] }[] };

export interface SanIR {
    content: string;
    offsets: { script: number; template: number };
    script: ScriptIR;
    template: TemplateNode[];
}

export type Code =
    | string
    | (Range & { source: 'script' | 'template' })
    | { prefix: string; anchor: number };
