import type {
    CallExpression,
    ClassDeclaration,
    Expression,
    ObjectLiteralExpression,
    PropertyName
} from 'typescript/ast';
import { collectEvents } from './events.js';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { ScriptIR } from '../types.js';

type AST = TypeScript['ast'];

export function componentOptions(
    ts: AST,
    node: CallExpression | ClassDeclaration,
    imported: (expr: Expression) => string | undefined
): Partial<ScriptIR> {
    const result: Partial<ScriptIR> = {};
    if (ts.isClassDeclaration(node) || node.typeArguments?.length) result.explicitData = true;
    const options = ts.isCallExpression(node) ? node.arguments[0] : undefined;
    if (ts.isCallExpression(node) && node.typeArguments?.length === 1) {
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
        : !!node.typeArguments?.length;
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
