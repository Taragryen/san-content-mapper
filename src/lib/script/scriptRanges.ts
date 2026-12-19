import type { BindingName, CallExpression, ClassDeclaration, Expression, SourceFile } from 'typescript/ast';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { ScriptIR } from '../types.js';
import { componentOptions } from './options.js';

type AST = TypeScript['ast'];
type Component = CallExpression | ClassDeclaration;

// Keep the original ambient defineComponent shorthand unless a local binding shadows it.
function sanImports(ts: AST, file: SourceFile) {
    const bindings = new Map([['defineComponent', 'defineComponent']]);
    function shadow(name: BindingName) {
        if (ts.isIdentifier(name)) {
            bindings.delete(name.text);
            return;
        }
        for (const item of name.elements) {
            if (!ts.isBindingElement(item)) continue;
            if (item.name) shadow(item.name);
            else if (item.propertyName && ts.isIdentifier(item.propertyName)) shadow(item.propertyName);
        }
    }
    for (const node of file.statements) {
        if (ts.isImportDeclaration(node)) {
            const clause = node.importClause;
            if (!clause) continue;
            const san =
                ts.isStringLiteral(node.moduleSpecifier) &&
                node.moduleSpecifier.text === 'san' &&
                clause.phaseModifier !== ts.SyntaxKind.TypeKeyword;
            if (clause.name) bindings.set(clause.name.text, san ? '*' : '');
            const names = clause.namedBindings;
            if (names && ts.isNamespaceImport(names)) bindings.set(names.name.text, san ? '*' : '');
            else if (names) {
                for (const item of names.elements) {
                    const name = (item.propertyName ?? item.name).text;
                    bindings.set(
                        item.name.text,
                        san && !item.isTypeOnly ? (name === 'default' ? '*' : name) : ''
                    );
                }
            }
        } else if (ts.isVariableStatement(node)) {
            for (const decl of node.declarationList.declarations) {
                shadow(decl.name);
            }
        } else if (
            (ts.isFunctionDeclaration(node) ||
                ts.isClassDeclaration(node) ||
                ts.isImportEqualsDeclaration(node) ||
                ts.isEnumDeclaration(node)) &&
            node.name
        ) {
            bindings.delete(node.name.text);
        }
    }
    return (expr: Expression) => {
        if (ts.isIdentifier(expr)) return bindings.get(expr.text);
        if (
            ts.isPropertyAccessExpression(expr) &&
            ts.isIdentifier(expr.expression) &&
            bindings.get(expr.expression.text) === '*'
        )
            return expr.name.text;
    };
}

export function getScriptRanges(ts: AST, file: SourceFile): ScriptIR | undefined {
    const imported = sanImports(ts, file);
    const locals = new Map<string, Component>();
    const exported = new Set<string>();
    let primary: string | undefined;
    let direct: { start: number; component: Component } | undefined;
    const isFactory = (expr: Expression): expr is CallExpression =>
        ts.isCallExpression(expr) && imported(expr.expression) === 'defineComponent';

    for (const node of file.statements) {
        if (ts.isExportAssignment(node) && !node.isExportEquals) {
            if (ts.isIdentifier(node.expression)) primary = node.expression.text;
            else if (isFactory(node.expression))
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
            ...componentOptions(ts, node, imported),
            beforeExport: { start: 0, end: direct.start },
            expressionAndRest: { start, end: file.text.length }
        };
    }

    // Prefer an explicit default. A named-only module needs one unambiguous component.
    const names = primary ? [primary] : [...exported].filter(name => locals.has(name));
    const name = names[0];
    if (names.length !== 1 || !name || !locals.has(name)) return;
    return {
        ...componentOptions(ts, locals.get(name)!, imported),
        name,
        beforeExport: { start: 0, end: file.text.length },
        expressionAndRest: { start: file.text.length, end: file.text.length }
    };
}
