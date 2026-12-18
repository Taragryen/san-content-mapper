import type san from 'san';
import type { Range, TemplateExpression } from '../types.js';

import { ExprType as T } from './sanParser.js';
type Root = { name: string; method: boolean };

// The public San declarations use a base Expr interface instead of a tagged union.
function collect(expr: san.Expr, roots: Root[], method = false): boolean {
    if (!expr) return false;
    switch (expr.type) {
        case T.ACCESSOR: {
            const [head, ...keys] = (expr as san.AccessorExpr).paths;
            if (head?.type !== T.STRING) return false;
            roots.push({ name: (head as san.StringLiteral).value, method });
            return keys.every(key => collect(key, roots));
        }
        case T.CALL: {
            const call = expr as san.CallExpr;
            return collect(call.name, roots, true) && call.args.every(arg => collect(arg, roots));
        }
        case T.INTERP:
            return collect((expr as san.InterpExpr).expr, roots);
        case T.ARRAY:
        case T.OBJECT:
            // Object keys are static in San. Values include shorthand properties and spreads.
            return (expr as san.ArrayLiteral | san.ObjectLiteral).items.every(item =>
                collect(item.expr, roots)
            );
        case T.UNARY:
            return collect((expr as san.UnaryExpr).expr, roots);
        case T.BINARY:
        case T.TERTIARY:
            return (expr as san.BinaryExpr | san.TertiaryExpr).segs.every(seg => collect(seg, roots));
        case T.STRING:
        case T.NUMBER:
        case T.BOOL:
        case T.NULL:
            return true;
        default:
            return false;
    }
}

const tokens = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w$]+|\.\.\.|\|\||===?|!==?|[<>]=?|&&|[^\s]/g;

/** Split written filter chains and arguments without splitting strings,
 * nested literals, nested calls or logical OR. San supplies the actual AST. */
export function splitExpressions(source: string, range: Range, separator: '|' | ','): Range[] {
    const text = source.slice(range.start, range.end);
    if (!text.includes(separator)) return [range];
    const parts: Range[] = [];
    let start = range.start;
    let depth = 0;
    for (const match of text.matchAll(tokens)) {
        const token = match[0];
        if (token === '(' || token === '[' || token === '{') depth++;
        if (token === ')' || token === ']' || token === '}') depth--;
        if (!depth && token === separator) {
            const end = range.start + match.index;
            parts.push({ start, end });
            start = end + 1;
        }
    }
    parts.push({ start, end: range.end });
    return parts;
}

// Locate references in San's evaluation order. Keep operators, quotes and
// property names verbatim. A single pipe starts a San filter, unlike logical OR.
export function locateExpression(
    source: string,
    range: Range,
    expr: san.Expr
): TemplateExpression | undefined {
    const expected: Root[] = [];
    if (!collect(expr, expected)) return;
    const roots: TemplateExpression['roots'] = [];
    const text = source.slice(range.start, range.end);
    const delimiters: string[] = [];
    let previous = '';
    let end = range.start;
    for (const match of text.matchAll(tokens)) {
        const token = match[0];
        if (token === '|') break;
        const start = range.start + match.index;
        end = start + token.length;
        const property = delimiters.at(-1) === '{' && (previous === '{' || previous === ',');
        if (token === '(' || token === '[' || token === '{') delimiters.push(token);
        if (token === ')' || token === ']' || token === '}') {
            if (delimiters.pop() !== { ')': '(', ']': '[', '}': '{' }[token]) return;
        }
        // Only a colon after an object key introduces a value. A ternary's
        // middle operand is a reference even when followed by a colon.
        const key = property && /^\s*:/.test(text.slice(match.index + token.length));
        if (
            !key &&
            /^[a-z_$]/i.test(token) &&
            previous !== '.' &&
            !['true', 'false', 'null'].includes(token)
        ) {
            const root = expected[roots.length];
            if (!root || token !== root.name) return;
            const reference = { start, end, method: root.method };
            roots.push(property ? { ...reference, shorthand: true } : reference);
        } else if (/^[;=\x60\\'"]$/.test(token)) {
            return;
        }
        previous = token;
    }
    if (delimiters.length || roots.length !== expected.length || !previous) return;
    return { start: range.start + text.length - text.trimStart().length, end, roots };
}
