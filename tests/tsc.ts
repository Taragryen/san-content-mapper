import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, onTestFinished } from 'vitest';

export function sfc(template: string, script: string) {
    return `<template>\n${template}\n</template>\n<script lang="ts">\n${script}\n</script>`.replaceAll(
        '\n',
        '\r\n'
    );
}

export function createProject(compilerOptions: Record<string, unknown> = { noEmit: true }, mapper = true) {
    const dir = mkdtempSync('.fixture-');
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
        dir + '/tsconfig.json',
        JSON.stringify({
            compilerOptions: { strict: true, ...compilerOptions },
            contentMappers: mapper ? [{ package: '..' }] : undefined,
            include: mapper ? ['**/*.san'] : ['*.ts']
        })
    );
    const args = ['node_modules/typescript/bin/tsc', '-p', dir, '--pretty', 'false', '--locale', 'en'];
    if (mapper) args.push('--runExternalCode');
    function write(files: Record<string, string>) {
        for (const [file, source] of Object.entries(files)) {
            const path = dir + '/' + file;
            if (dirname(path) !== dir) mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, source);
        }
    }
    function check(files: Record<string, string>, errors: string[] = []) {
        write(files);
        const run = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 15000 });
        if (run.error) throw run.error;
        const output = run.stdout + run.stderr;
        const lines = output.split(/\r?\n/).filter(line => line && !/^\s/.test(line));
        expect(lines, output).toEqual(errors.map(error => expect.stringContaining(error)));
        expect(run.status, output).toBe(errors.length ? 2 : 0);
    }
    return { dir, args, write, check };
}
