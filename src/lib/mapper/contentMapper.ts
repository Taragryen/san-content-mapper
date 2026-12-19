import { dirname } from 'node:path';
import { type CodegenPlugin, generateServiceScript } from '../codegen/index.js';
import { createIRPipeline, type IRPipeline } from '../ir/irPipeline.js';
import { createSanSource, type SanSource } from '../ir/sanSource.js';
import type { OpenProjectParams, OpenProjectResult, TransformParams, TransformResult } from '../protocol.js';
import { toTransformResult } from '../result/transformResult.js';
import { loadTypeScript, resolveTypeScriptPackageJson } from '../typescript/loadTypeScript.js';

export interface ContentMapper {
    readonly diagnosticSource: string;
    openProject(this: void, params: OpenProjectParams): OpenProjectResult;
    closeProject(this: void, handle: string): void;
    transform(this: void, params: TransformParams): TransformResult;
    dispose(this: void): void;
}

export interface MapperFrontend {
    createPipeline?: typeof createIRPipeline;
    codegen?: readonly CodegenPlugin[];
}

interface Project {
    pipeline: IRPipeline;
    checkJs: boolean;
    sources: Map<string, SanSource>;
}

// Keep editing state bounded even when the compiler checks a large project once.
const maxSources = 16;

export function createContentMapper(frontend: MapperFrontend = {}): ContentMapper {
    const projects = new Map<string, Project>();

    function closeProject(handle: string) {
        projects.get(handle)?.pipeline.dispose();
        projects.delete(handle);
    }

    return {
        diagnosticSource: 'san',
        openProject({ projectHandle, configFileName, compilerOptions }) {
            const directory = configFileName ? dirname(configFileName) : process.cwd();
            const manifest = resolveTypeScriptPackageJson(directory);
            const ts = loadTypeScript(manifest);
            const pipeline = (frontend.createPipeline ?? createIRPipeline)(ts);
            closeProject(projectHandle);
            const checkJs = compilerOptions.checkJs === true;
            projects.set(projectHandle, { pipeline, sources: new Map(), checkJs });
            return {
                configIdentity: 'typescript@' + ts.version + (checkJs ? ':checkJs' : ''),
                watchedFiles: [manifest]
            };
        },
        closeProject,
        transform({ fileName, content, projectHandle }) {
            const project = projects.get(projectHandle);
            if (!project) throw new Error('Unknown San project: ' + projectHandle);

            const { sources, pipeline } = project;
            let source = sources.get(fileName);
            if (source) {
                sources.delete(fileName);
                source.update(content);
            } else {
                source = createSanSource(pipeline, fileName, content);
                if (sources.size >= maxSources) sources.delete(sources.keys().next().value!);
            }
            sources.set(fileName, source);

            const ir = source.ir();
            if ('code' in ir) {
                return { extension: '.ts', text: 'export {};', mappings: [], diagnostics: [ir] };
            }
            return toTransformResult(generateServiceScript(ir, frontend.codegen), ir, project.checkJs);
        },
        dispose() {
            for (const handle of projects.keys()) closeProject(handle);
        }
    };
}
