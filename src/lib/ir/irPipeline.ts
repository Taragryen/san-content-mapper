import { parseSfc } from '../formats/parseSfc.js';
import { getScriptRanges } from '../script/scriptRanges.js';
import { compileTemplate } from '../template/compileTemplate.js';
import type { TypeScript } from '../typescript/loadTypeScript.js';

export interface IRPipeline {
    parse: typeof parseSfc;
    compileScript(fileName: string, content: string, lang?: string): ReturnType<typeof getScriptRanges>;
    compileTemplate: typeof compileTemplate;
    dispose(): void;
}

export function createIRPipeline(ts: TypeScript): IRPipeline {
    let parser: InstanceType<TypeScript['API']> | undefined;
    return {
        parse: parseSfc,
        compileTemplate,
        compileScript(fileName, content, lang) {
            parser ??= new ts.API();
            // Keep only block-local ranges after returning the native syntax tree.
            using lease = parser.createSourceFile(fileName + '.ts', content);
            return getScriptRanges(ts.ast, lease.sourceFile, lang);
        },
        dispose() {
            parser?.close();
            parser = undefined;
        }
    };
}
