import type { BindingName, CallExpression, Expression, Node } from 'typescript/ast';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { CompositionRegistration, ScriptIR } from '../types.js';
import { forEachBinding } from './bindings.js';
import { readDelimiters } from './options.js';

export function compositionOptions(
    ts: TypeScript['ast'],
    node: CallExpression,
    imported: (expr: Expression) => string | undefined
): Partial<ScriptIR> {
    const generic = !!node.typeArguments?.length;
    const result: Partial<ScriptIR> = {
        explicitData: generic,
        contract: { kind: 'factory', start: node.getStart(), end: node.end, generic, open: false }
    };
    const creator = node.arguments[0];
    if (
        !creator ||
        !(ts.isArrowFunction(creator) || ts.isFunctionExpression(creator)) ||
        !ts.isBlock(creator.body) ||
        creator.type ||
        creator.modifiers?.some(ts.isAsyncKeyword)
    )
        return result;

    const body = creator.body;
    const locals = new Set<string>();
    const shadow = (name: BindingName) => forEachBinding(ts, name, id => locals.add(id));
    let returns = false;
    function visit(n: Node) {
        if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name) shadow(n.name);
        if (ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
        if (ts.isReturnStatement(n)) returns = true;
        if (ts.isVariableDeclaration(n)) shadow(n.name);
        n.forEachChild(visit);
    }
    if (ts.isFunctionExpression(creator) && creator.name) shadow(creator.name);
    for (const param of creator.parameters) shadow(param.name);
    visit(body);
    // An injected return must not alter the types of existing return paths.
    if (returns) return result;

    const registrations: CompositionRegistration[] = [];
    const components: string[] = [];
    function register(insert: number, declaration: boolean, expr?: Expression) {
        if (!expr || !ts.isCallExpression(expr)) return;
        const callee = expr.expression;
        const base = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
        if (!ts.isIdentifier(base) || locals.has(base.text)) return;
        const binding = imported(callee);
        if (!binding?.startsWith('composition.')) return;
        const kind = binding.slice('composition.'.length);
        const [first, second] = expr.arguments;
        if (!first) return;
        if (kind === 'templateOptions' && ts.isObjectLiteralExpression(first)) {
            for (const prop of first.properties) {
                if (
                    ts.isPropertyAssignment(prop) &&
                    (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) &&
                    prop.name.text === 'delimiters'
                )
                    result.delimiters = readDelimiters(ts, prop.initializer);
            }
            return;
        }
        if (
            kind !== 'data' &&
            kind !== 'computed' &&
            kind !== 'method' &&
            kind !== 'filters' &&
            kind !== 'components'
        )
            return;
        const name = ts.isStringLiteral(first) ? first.text : undefined;
        const names: string[] = [];
        if (name !== undefined && second) names.push(name);
        else if (!second && kind !== 'data' && kind !== 'computed' && ts.isObjectLiteralExpression(first)) {
            for (const member of first.properties) {
                if (
                    !ts.isSpreadAssignment(member) &&
                    (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
                )
                    names.push(member.name.text);
            }
        } else return;
        if (!names.length) return;
        if (kind === 'filters') (result.filters ??= []).push(...names);
        if (kind === 'components') components.push(...names);
        // Explicit generics can be wider than the initializer. Preserve the proxy's get() type.
        const proxy = !!expr.typeArguments?.length && (kind === 'data' || kind === 'computed');
        const value = proxy ? expr : (second ?? first);
        if (!ts.isSpreadElement(value))
            registrations.push({
                kind,
                name,
                proxy,
                insert,
                declaration,
                start: value.getStart(),
                end: value.end
            });
    }
    for (const statement of body.statements) {
        if (ts.isExpressionStatement(statement)) register(statement.getStart(), false, statement.expression);
        if (ts.isVariableStatement(statement)) {
            for (const decl of statement.declarationList.declarations)
                register(decl.getStart(), true, decl.initializer);
        }
    }
    if (components.length) result.components = components;
    if (registrations.length)
        result.composition = {
            start: creator.getStart(),
            end: creator.end,
            bodyEnd: body.end - 1,
            registrations
        };
    return result;
}
