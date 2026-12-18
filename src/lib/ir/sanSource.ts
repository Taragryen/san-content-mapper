import { computed, signal } from 'alien-signals';
import type { TransformDiagnostic } from '../protocol.js';
import { TemplateError } from '../template/compileTemplate.js';
import type { SanIR, TemplateSkip } from '../types.js';
import type { IRPipeline } from './irPipeline.js';

/** A source belongs to one file. Its analysis never retains native TypeScript nodes. */
export function createSanSource(pipeline: IRPipeline, fileName: string, initial: string) {
    const content = signal(initial);
    const blocks = computed(() => pipeline.parse(content()));

    // Separate text from position: moving a block changes its spans but not its syntax.
    function blockText(key: 'script' | 'template') {
        return computed(() => {
            const range = blocks()[key];
            return range ? content().slice(range.start, range.end) : '';
        });
    }
    const scriptText = blockText('script');
    const templateText = blockText('template');
    const script = computed(() => pipeline.compileScript(fileName, scriptText()));
    const template = computed(() => {
        try {
            const skipped: TemplateSkip[] = [];
            const nodes = pipeline.compileTemplate(templateText(), skipped);
            return { nodes, skipped };
        } catch (error) {
            if (error instanceof TemplateError) return error;
            throw error;
        }
    });

    const ir = computed((): SanIR | TransformDiagnostic => {
        const ranges = blocks();
        if (!ranges.script || !ranges.template) {
            return {
                code: 1001,
                start: 0,
                length: Math.min(1, content().length),
                messageText: 'Expected <script> and <template> blocks.'
            };
        }
        const analysis = script();
        if (!analysis) {
            return {
                code: 1002,
                start: ranges.script.start,
                length: scriptText().length,
                messageText: 'Expected export default defineComponent(...).'
            };
        }
        const compiled = template();
        if (compiled instanceof TemplateError) {
            const { start, end } = compiled.range;
            return {
                code: 1003,
                start: ranges.template.start + start,
                length: end - start,
                messageText: compiled.message
            };
        }
        return {
            content: content(),
            offsets: { script: ranges.script.start, template: ranges.template.start },
            script: analysis,
            template: compiled.nodes,
            skipped: compiled.skipped
        };
    });
    return { ir, update: (text: string) => content(text) };
}

export type SanSource = ReturnType<typeof createSanSource>;
