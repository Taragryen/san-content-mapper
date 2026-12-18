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
    roots: (Range & { method: boolean; shorthand?: boolean })[];
}

/** Unchecked source, relative to the template block just like expression ranges. */
export interface TemplateSkip extends Range {
    reason:
        | 'interpolation'
        | 'binding'
        | 'condition'
        | 'iterable'
        | 'alias'
        | 'trackby'
        | 'filter'
        | 'directive'
        | 'event'
        | 'location';
    attribute?: string;
}

export type TemplateNode =
    | { kind: 'read'; path: TemplateExpression }
    | { kind: 'binding'; path: TemplateExpression }
    | { kind: 'event'; name: string; path: TemplateExpression; implicit: boolean }
    | { kind: 'for'; binding: Range; index?: Range; iterable: TemplateExpression; children: TemplateNode[] }
    | { kind: 'fallback'; aliases: string[]; children: TemplateNode[] }
    // null is an unconverted condition. Only a real else omits its condition.
    | { kind: 'if'; branches: { condition?: TemplateExpression | null; children: TemplateNode[] }[] };

export interface SanIR {
    content: string;
    offsets: { script: number; template: number };
    script: ScriptIR;
    template: TemplateNode[];
    skipped: TemplateSkip[];
}

export type Code = string | (Range & { source: 'script' | 'template' }) | { prefix: string; anchor: number };
