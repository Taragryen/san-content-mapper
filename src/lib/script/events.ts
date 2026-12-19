import type { Expression, FunctionExpression, MethodDeclaration, Node, CallExpression } from 'typescript/ast';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { EventPayload, ScriptIR } from '../types.js';

export function collectEvents(
    ts: TypeScript['ast'],
    method: MethodDeclaration | FunctionExpression,
    name: string | undefined,
    events: NonNullable<ScriptIR['events']>
) {
    if (!method.body || !method.body.getText().includes('fire')) return;
    const calls: CallExpression[] = [];
    const locals = new Set<string>();
    // Keep the parameter type lookup in the generated TS. Never copy a
    // method-local binding or type query into the module-level contract.
    const params = method.parameters.filter(p => p.name.getText() !== 'this');
    function payload(expr: Expression): EventPayload {
        if (ts.isIdentifier(expr) && name && !locals.has(expr.text)) {
            const index = params.findIndex(p => ts.isIdentifier(p.name) && p.name.text === expr.text);
            if (index >= 0 && !params[index]?.dotDotDotToken) return { method: name, index };
        }
        if (ts.isStringLiteral(expr)) return 'string';
        if (ts.isNumericLiteral(expr)) return 'number';
        if (ts.isBooleanLiteral(expr)) return 'boolean';
        if (ts.isNullLiteral(expr)) return 'null';
        if (ts.isObjectLiteralExpression(expr)) {
            const fields: [string, EventPayload][] = [];
            for (const field of expr.properties) {
                if (!ts.isPropertyAssignment(field) && !ts.isShorthandPropertyAssignment(field)) return 'any';
                if (!ts.isIdentifier(field.name) && !ts.isStringLiteral(field.name)) return 'any';
                const value = ts.isPropertyAssignment(field) ? field.initializer : field.name;
                fields.push([field.name.text, payload(value)]);
            }
            return { fields };
        }
        if (
            ts.isCallExpression(expr) &&
            ts.isPropertyAccessExpression(expr.expression) &&
            expr.expression.name.text === 'get' &&
            ts.isPropertyAccessExpression(expr.expression.expression) &&
            expr.expression.expression.name.text === 'data' &&
            ts.isThisExpression(expr.expression.expression.expression)
        ) {
            const key = expr.arguments[0];
            if (key && ts.isStringLiteral(key) && !key.text.includes('.') && !key.text.includes('['))
                return { data: key.text };
        }
        return 'any';
    }

    function visit(node: Node) {
        if (
            ts.isVariableDeclaration(node) ||
            ts.isBindingElement(node) ||
            ts.isClassDeclaration(node) ||
            ts.isInterfaceDeclaration(node) ||
            ts.isTypeAliasDeclaration(node) ||
            ts.isEnumDeclaration(node)
        ) {
            if (node.name && ts.isIdentifier(node.name)) locals.add(node.name.text);
        }
        if (ts.isFunctionLike(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node)) return;
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            ts.isThisExpression(node.expression.expression) &&
            node.expression.name.text === 'fire'
        )
            calls.push(node);
        node.forEachChild(visit);
    }
    function localType(node: Node): boolean {
        return (
            ts.isTypeQueryNode(node) ||
            ts.isThisTypeNode(node) ||
            (ts.isIdentifier(node) && locals.has(node.text)) ||
            !!node.forEachChild(localType)
        );
    }
    visit(method.body);
    for (const call of calls) {
        const [key, value] = call.arguments;
        if (!key || !ts.isStringLiteral(key)) continue;
        const explicit = call.typeArguments?.[0];
        const type = explicit
            ? method.typeParameters?.length || localType(explicit)
                ? 'any'
                : explicit.getText()
            : value
              ? payload(value)
              : 'undefined';
        events.push({ name: key.text, type });
    }
}
