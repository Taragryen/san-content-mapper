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
    const tokens = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w$]+|\|\||===?|!==?|[<>]=?|&&|[^\s]/g;
    const text = source.slice(range.start, range.end);
    let previous = '';
    let end = range.start;
    for (const match of text.matchAll(tokens)) {
        const token = match[0];
        if (token === '|') break;
        const start = range.start + match.index;
        end = start + token.length;
        if (/^[a-z_$]/i.test(token) && previous !== '.' && !['true', 'false', 'null'].includes(token)) {
            const root = expected[roots.length];
            if (!root || token !== root.name) return;
            roots.push({ start, end, method: root.method });
        } else if (/^[;={}\x60\\'"]$/.test(token)) {
            return;
        }
        previous = token;
    }
    if (roots.length !== expected.length || !previous) return;
    return { start: range.start + text.length - text.trimStart().length, end, roots };
}
