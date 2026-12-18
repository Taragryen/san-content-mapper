import type { ServiceScript } from '../codegen/index.js';
import { resolveCodeOffsets } from '../mappings/resolveCodeOffsets.js';
import type { TransformResult } from '../protocol.js';
import type { SanIR } from '../types.js';

export function toTransformResult(script: ServiceScript, ir: SanIR): TransformResult {
    return { extension: `.${script.lang}`, ...resolveCodeOffsets(ir, script.codes) };
}
