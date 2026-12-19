import type {
    CallExpression,
    ClassDeclaration,
    Expression,
    ObjectLiteralExpression,
    SourceFile
} from 'typescript/ast';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { ScriptIR } from '../types.js';
import { sanImports } from './bindings.js';
import { compositionOptions } from './composition.js';
import { componentOptions } from './options.js';

type AST = TypeScript['ast'];
type Component = CallExpression | ClassDeclaration | ObjectLiteralExpression;

export function getScriptRanges(ts: AST, file: SourceFile, lang?: string): ScriptIR | undefined {
    const javascript = !lang || lang === 'js' || lang === 'javascript';
    const imported = sanImports(ts, file);
    const locals = new Map<string, Component>();
    const exported = new Set<string>();
    let primary: string | undefined;
    let direct: { start: number; component: Component } | undefined;
    const isFactory = (expr: Expression): expr is CallExpression =>
        ts.isCallExpression(expr) &&
        (imported(expr.expression) === 'defineComponent' ||
            imported(expr.expression) === 'composition.defineComponent');

    function analyze(node: Component) {
        return ts.isCallExpression(node) && imported(node.expression) === 'composition.defineComponent'
            ? compositionOptions(ts, node, imported)
            : componentOptions(ts, node, imported);
    }

    function isOptions(expr: Expression): expr is ObjectLiteralExpression | CallExpression {
        if (!javascript) return false;
        if (ts.isObjectLiteralExpression(expr)) return true;
        // Only connect.san(state, actions)({ ... }) from a named san-store import.
        if (!ts.isCallExpression(expr) || !ts.isCallExpression(expr.expression)) return false;
        const target = expr.expression.expression;
        return (
            ts.isPropertyAccessExpression(target) &&
            target.name.text === 'san' &&
            imported(target.expression) === 'store.connect' &&
            expr.arguments.length === 1 &&
            ts.isObjectLiteralExpression(expr.arguments[0]!)
        );
    }

    for (const node of file.statements) {
        if (ts.isExportAssignment(node) && !node.isExportEquals) {
            if (ts.isIdentifier(node.expression)) primary = node.expression.text;
            else if (isFactory(node.expression) || isOptions(node.expression))
                direct = { start: node.getStart(file), component: node.expression };
            else return;
        } else if (
            ts.isExportDeclaration(node) &&
            !node.isTypeOnly &&
            node.exportClause &&
            ts.isNamedExports(node.exportClause)
        ) {
            for (const item of node.exportClause.elements) {
                if (item.isTypeOnly) continue;
                const name = (item.propertyName ?? item.name).text;
                if (item.name.text === 'default') {
                    if (node.moduleSpecifier) return;
                    primary = name;
                } else if (!node.moduleSpecifier) exported.add(name);
            }
        } else if (ts.isVariableStatement(node)) {
            for (const decl of node.declarationList.declarations) {
                if (!ts.isIdentifier(decl.name) || !decl.initializer || !isFactory(decl.initializer))
                    continue;
                locals.set(decl.name.text, decl.initializer);
                if (node.modifiers?.some(ts.isExportKeyword)) exported.add(decl.name.text);
            }
        } else if (ts.isClassDeclaration(node)) {
            const base = node.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
            const isDefault = node.modifiers?.some(ts.isDefaultKeyword);
            if (
                !base ||
                !ts.isExpressionWithTypeArguments(base) ||
                imported(base.expression) !== 'Component'
            ) {
                if (isDefault) return;
                continue;
            }
            if (node.name) {
                locals.set(node.name.text, node);
                if (isDefault) primary = node.name.text;
                else if (node.modifiers?.some(ts.isExportKeyword)) exported.add(node.name.text);
            } else if (isDefault) direct = { start: node.getStart(file), component: node };
        } else if (ts.isFunctionDeclaration(node) && node.modifiers?.some(ts.isDefaultKeyword)) return;
    }

    if (direct) {
        const node = direct.component;
        const start = ts.isClassDeclaration(node)
            ? node.modifiers!.find(ts.isDefaultKeyword)!.end
            : node.getStart(file);
        return {
            ...analyze(node),
            beforeExport: { start: 0, end: direct.start },
            expressionAndRest: { start, end: file.text.length }
        };
    }

    // Prefer an explicit default. A named-only module needs one unambiguous component.
    const names = primary ? [primary] : [...exported].filter(name => locals.has(name));
    const name = names[0];
    if (names.length !== 1 || !name || !locals.has(name)) return;
    return {
        ...analyze(locals.get(name)!),
        name,
        beforeExport: { start: 0, end: file.text.length },
        expressionAndRest: { start: file.text.length, end: file.text.length }
    };
}
