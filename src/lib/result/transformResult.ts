import type { ServiceScript } from '../codegen/index.js';
import { resolveCodeOffsets } from '../mappings/resolveCodeOffsets.js';
import type { TransformResult } from '../protocol.js';
import type { SanIR } from '../types.js';

export function toTransformResult(script: ServiceScript, ir: SanIR, checkJs = false): TransformResult {
    const result: TransformResult = { extension: `.${script.lang}`, ...resolveCodeOffsets(ir, script.codes) };
    // JS options are projected into a TS helper call to infer the template context.
    // Only ignore diagnostics on copied script spans. The template stays checked.
    if (ir.script.jsOptions && !checkJs) {
        const start = ir.offsets.script;
        const end = start + ir.script.expressionAndRest.end;
        result.diagnosticDirectives = {
            unusedExpectDirectiveDiagnostics: [],
            directives: result.mappings
                .filter(([, , pos, , kind]) => kind === 0 && pos >= start && pos < end)
                .map(([offset, length, pos, size]) => [pos, size, offset, offset + length, 0])
        };
    }
    return result;
}
