import type {
    CallExpression,
    ClassDeclaration,
    Expression,
    ObjectLiteralExpression,
    Node,
    PropertyName
} from 'typescript/ast';
import { collectEvents } from './events.js';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { ScriptIR } from '../types.js';

type AST = TypeScript['ast'];

export function readDelimiters(ts: AST, value: Expression) {
    if (!ts.isArrayLiteralExpression(value) || value.elements.length !== 2) return;
    const [open, close] = value.elements;
    if (open && close && ts.isStringLiteral(open) && ts.isStringLiteral(close))
        return [open.text, close.text] as [string, string];
}

export function componentOptions(
    ts: AST,
    node: CallExpression | ClassDeclaration | ObjectLiteralExpression,
    imported: (expr: Expression) => string | undefined
): Partial<ScriptIR> {
    const result: Partial<ScriptIR> = {};
    if (ts.isClassDeclaration(node) || (ts.isCallExpression(node) && node.typeArguments?.length))
        result.explicitData = true;
    const options = ts.isCallExpression(node)
        ? node.arguments[0]
        : ts.isObjectLiteralExpression(node)
          ? node
          : undefined;
    const connector =
        ts.isCallExpression(node) && ts.isCallExpression(node.expression) ? node.expression : undefined;
    if (options && ts.isObjectLiteralExpression(options) && (node === options || connector)) {
        result.jsOptions = {
            start: node.getStart(),
            end: node.end,
            connectorEnd: connector?.end,
            dataKeys: jsDataKeys(ts, options, connector?.arguments[0])
        };
    }
    if (!connector && ts.isCallExpression(node) && node.typeArguments?.length === 1) {
        result.factory = {
            start: node.expression.getStart(),
            end: node.expression.end,
            open: node.arguments.pos - 1
        };
    }
    const members = ts.isClassDeclaration(node)
        ? node.members
        : options && ts.isObjectLiteralExpression(options)
          ? options.properties
          : [];
    const generic = ts.isClassDeclaration(node)
        ? !!node.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.typeArguments
              ?.length
        : ts.isCallExpression(node) && !!node.typeArguments?.length;
    let open = false;
    if (options && !ts.isObjectLiteralExpression(options)) result.components = true;
    const events: NonNullable<ScriptIR['events']> = [];
    for (const member of members) {
        if (
            ts.isSpreadAssignment(member) ||
            ('name' in member && member.name && key(member.name) === 'components')
        )
            result.components = true;
        if (ts.isMethodDeclaration(member) && !member.modifiers?.some(ts.isStaticKeyword)) {
            collectEvents(ts, member, key(member.name), events);
        }
        if (!ts.isPropertyAssignment(member) && !ts.isPropertyDeclaration(member)) continue;
        const value = member.initializer;
        if (value && key(member.name) === 'delimiters') result.delimiters = readDelimiters(ts, value);
        if (result.jsOptions && value && ts.isFunctionExpression(value))
            collectEvents(ts, value, key(member.name), events);
        if (!value || !ts.isObjectLiteralExpression(value)) continue;
        if (key(member.name) === 'components') {
            const keys = value.properties.map(item =>
                ts.isSpreadAssignment(item) ? undefined : key(item.name)
            );
            if (keys.every(k => k !== undefined)) result.components = keys;
        }
        if (key(member.name) === 'filters') {
            result.filters = [];
            for (const item of value.properties) {
                if (ts.isSpreadAssignment(item)) continue;
                const name = key(item.name);
                if (name) result.filters.push(name);
            }
        }
        if (key(member.name) === 'dataTypes') {
            result.dataTypes = fields(value);
            open = value.properties.some(item => ts.isSpreadAssignment(item) || key(item.name) === undefined);
        }
    }
    if (events.length) result.events = events;
    if (
        !members.some(
            member => 'name' in member && member.name && key(member.name) === 'san-content-mapper:contract'
        )
    ) {
        result.contract = {
            kind: ts.isClassDeclaration(node) ? 'class' : 'factory',
            start: ts.isClassDeclaration(node) ? node.members.pos : node.getStart(),
            end: node.end,
            generic,
            open
        };
    }
    return result;

    function key(name: PropertyName) {
        if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
    }

    // San's declaration erases every validator to the same checker type.
    // Only interpret literal schemas using a verified San DataTypes binding.
    function fields(schema: ObjectLiteralExpression): string {
        const entries: string[] = [];
        for (const item of schema.properties) {
            if (!ts.isPropertyAssignment(item)) continue;
            const name = key(item.name);
            if (name === undefined) continue;
            const value = item.initializer;
            const required = ts.isPropertyAccessExpression(value) && value.name.text === 'isRequired';
            const type = checker(required ? value.expression : value);
            entries.push(JSON.stringify(name) + (required ? ': ' : '?: ') + type);
        }
        return '{ ' + entries.join('; ') + ' }';
    }

    function checker(value: Expression): string {
        if (ts.isPropertyAccessExpression(value) && value.name.text === 'isRequired')
            return checker(value.expression);
        const call = ts.isCallExpression(value) ? value : undefined;
        const target = call?.expression ?? value;
        if (!ts.isPropertyAccessExpression(target) || imported(target.expression) !== 'DataTypes')
            return 'unknown';
        const kind = target.name.text;
        const arg = call?.arguments[0];
        if (arg) {
            if (kind === 'arrayOf') return `Array<${checker(arg)}>`;
            if (kind === 'objectOf') return `Record<string, ${checker(arg)}>`;
            if ((kind === 'shape' || kind === 'exact') && ts.isObjectLiteralExpression(arg))
                return fields(arg);
            if (kind === 'oneOf' && ts.isArrayLiteralExpression(arg)) {
                return (
                    arg.elements
                        .map(item => {
                            if (ts.isStringLiteral(item)) return JSON.stringify(item.text);
                            if (ts.isNumericLiteral(item)) return item.text;
                            if (item.kind === ts.SyntaxKind.TrueKeyword) return 'true';
                            if (item.kind === ts.SyntaxKind.FalseKeyword) return 'false';
                            return 'unknown';
                        })
                        .join(' | ') || 'unknown'
                );
            }
            if (kind === 'oneOfType' && ts.isArrayLiteralExpression(arg))
                return arg.elements.map(checker).join(' | ') || 'unknown';
        }
        switch (kind) {
            case 'string':
            case 'number':
            case 'symbol':
            case 'object':
                return kind;
            case 'bool':
                return 'boolean';
            case 'array':
                return 'unknown[]';
            default:
                return 'unknown';
        }
    }
}

// JavaScript components can acquire fields after initData via the store or this.data.
// Admit only literal keys, leaving undeclared template roots subject to normal checks.
function jsDataKeys(ts: AST, options: ObjectLiteralExpression, state?: Expression) {
    const keys = new Set<string>();
    if (state && ts.isObjectLiteralExpression(state)) {
        for (const prop of state.properties) {
            if ('name' in prop && prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)))
                keys.add(prop.name.text);
        }
    }
    function visit(node: Node) {
        // Arrow callbacks share this. Ordinary nested functions and classes do not.
        if (
            (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) ||
            ts.isClassExpression(node) ||
            ts.isClassDeclaration(node)
        )
            return;
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            const method = node.expression;
            const target = method.expression;
            const path = node.arguments[0];
            if (
                (method.name.text === 'get' || method.name.text === 'set') &&
                ts.isPropertyAccessExpression(target) &&
                target.name.text === 'data' &&
                ts.isThisExpression(target.expression) &&
                path &&
                ts.isStringLiteral(path)
            ) {
                const root = path.text.split(/[.[]/, 1)[0];
                if (root) keys.add(root);
            }
        }
        node.forEachChild(visit);
    }
    function methods(object: ObjectLiteralExpression) {
        for (const member of object.properties) {
            if (ts.isMethodDeclaration(member) && member.body) visit(member.body);
            if (ts.isPropertyAssignment(member) && ts.isFunctionExpression(member.initializer))
                visit(member.initializer.body);
        }
    }
    methods(options);
    for (const member of options.properties) {
        if (!ts.isPropertyAssignment(member) || !ts.isObjectLiteralExpression(member.initializer)) continue;
        const name = member.name;
        if (
            (ts.isIdentifier(name) || ts.isStringLiteral(name)) &&
            (name.text === 'computed' || name.text === 'filters')
        )
            methods(member.initializer);
    }
    return [...keys];
}
