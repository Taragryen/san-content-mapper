/** Half-open UTF-16 range relative to its containing source. */
export interface Range {
    start: number;
    end: number;
}

export type EventPayload =
    | string
    | { method: string; index: number }
    | { data: string }
    | { fields: [string, EventPayload][] };

export interface CompositionRegistration extends Range {
    kind: 'data' | 'computed' | 'method' | 'filters' | 'components';
    name?: string;
    proxy: boolean;
    insert: number;
    declaration: boolean;
}

export interface ScriptIR {
    /** Inline san-composition callback and the values registered in its scope. */
    composition?: Range & { bodyEnd: number; registrations: CompositionRegistration[] };
    /** Existing local export. Its script stays intact in beforeExport. */
    name?: string;
    /** JavaScript options exported directly or passed to the san-store connector. */
    jsOptions?: Range & { connectorEnd?: number; dataKeys: string[] };
    /** Explicit generic takes precedence over defaults. */
    explicitData?: boolean;
    /** Single explicit data type argument, with the opening parenthesis of the call. */
    factory?: Range & { open: number };
    dataTypes?: string;
    delimiters?: [string, string];
    components?: true | string[];
    events?: { name: string; type: EventPayload }[];
    /** Where to attach the type-only contract to the selected constructor. */
    contract?: { kind: 'factory' | 'class'; start: number; end: number; generic: boolean; open: boolean };
    filters?: string[];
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

export interface TemplateFilter {
    /** Absent for a pipe removed or rewritten by San. */
    name?: Range;
    args: (TemplateExpression | undefined)[];
}

export interface TemplateProp {
    name: string;
    key: number;
    value: Range;
    mixed?: boolean;
    binding?: boolean;
    literal?: string | boolean;
    expression?: TemplateExpression;
    filter?: Extract<TemplateNode, { kind: 'filter' }>;
}

export type TemplateNode =
    | {
          kind: 'slot';
          bind?: TemplateExpression;
          name?: string;
          vars: { name: string; path?: TemplateExpression }[];
          children: TemplateNode[];
      }
    | { kind: 'projection'; name?: string; children: TemplateNode[] }
    | {
          kind: 'element';
          tag: string;
          start: number;
          props: TemplateProp[];
          spread: boolean;
          attributes: TemplateNode[];
          children: TemplateNode[];
      }
    | { kind: 'filter'; input?: TemplateExpression; steps: TemplateFilter[] }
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
