import type { SourceFile } from 'typescript/ast';
import type { TypeScript } from '../typescript/loadTypeScript.js';
import type { ScriptIR } from '../types.js';

export function getScriptRanges(ts: TypeScript['ast'], file: SourceFile): ScriptIR | undefined {
    for (const statement of file.statements) {
        if (!ts.isExportAssignment(statement) || statement.isExportEquals) continue;
        const call = statement.expression;
        if (
            !ts.isCallExpression(call) ||
            !ts.isIdentifier(call.expression) ||
            call.expression.text !== 'defineComponent'
        )
            continue;
        return {
            beforeExport: { start: 0, end: statement.getStart(file) },
            expressionAndRest: { start: call.getStart(file), end: file.text.length }
        };
    }
}
