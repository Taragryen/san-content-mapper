import type { BindingName, Expression, SourceFile } from 'typescript/ast';
import type { TypeScript } from '../typescript/loadTypeScript.js';

type AST = TypeScript['ast'];

export function forEachBinding(ts: AST, name: BindingName, visit: (name: string) => void) {
    if (ts.isIdentifier(name)) return visit(name.text);
    for (const item of name.elements) {
        if (!ts.isBindingElement(item)) continue;
        if (item.name) forEachBinding(ts, item.name, visit);
        else if (item.propertyName && ts.isIdentifier(item.propertyName)) visit(item.propertyName.text);
    }
}

function namedImport(moduleName: string | undefined, name: string) {
    if (moduleName === 'san') return name === 'default' ? '*' : name;
    if (moduleName === 'san-store' && name === 'connect') return 'store.connect';
    if (moduleName === 'san-composition') return 'composition.' + name;
    return '';
}

// Keep the original ambient defineComponent shorthand unless a local binding shadows it.
export function sanImports(ts: AST, file: SourceFile) {
    const bindings = new Map([['defineComponent', 'defineComponent']]);
    for (const node of file.statements) {
        if (ts.isImportDeclaration(node)) {
            const clause = node.importClause;
            if (!clause) continue;
            const moduleName =
                ts.isStringLiteral(node.moduleSpecifier) && clause.phaseModifier !== ts.SyntaxKind.TypeKeyword
                    ? node.moduleSpecifier.text
                    : undefined;
            const san = moduleName === 'san';
            if (clause.name) bindings.set(clause.name.text, san ? '*' : '');
            const names = clause.namedBindings;
            if (names && ts.isNamespaceImport(names))
                bindings.set(
                    names.name.text,
                    san ? '*' : moduleName === 'san-composition' ? 'composition.*' : ''
                );
            else if (names) {
                for (const item of names.elements) {
                    const name = (item.propertyName ?? item.name).text;
                    bindings.set(item.name.text, item.isTypeOnly ? '' : namedImport(moduleName, name));
                }
            }
        } else if (ts.isVariableStatement(node)) {
            for (const decl of node.declarationList.declarations) {
                forEachBinding(ts, decl.name, name => bindings.delete(name));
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
        if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
            const binding = bindings.get(expr.expression.text);
            if (binding === '*') return expr.name.text;
            if (binding === 'composition.*') return 'composition.' + expr.name.text;
        }
    };
}
