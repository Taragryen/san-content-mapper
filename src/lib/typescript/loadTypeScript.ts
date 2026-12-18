import { createRequire } from 'node:module';
import { resolve } from 'node:path';

export function resolveTypeScriptPackageJson(directory: string): string {
    return createRequire(resolve(directory, 'package.json')).resolve('typescript/package.json');
}

// Resolve both APIs from one installation, even when the mapper is workspace-linked.
export function loadTypeScript(manifest: string) {
    const fromProject = createRequire(manifest);
    const ast: typeof import('typescript/ast') = fromProject('typescript/ast');
    const { API }: typeof import('typescript/sync') = fromProject('typescript/sync');
    const { version }: { version: string } = fromProject(manifest);
    return { ast, API, version };
}

export type TypeScript = ReturnType<typeof loadTypeScript>;
