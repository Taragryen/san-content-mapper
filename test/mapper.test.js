import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const sample = readFileSync('playground/App.san', 'utf8');
const valid = sample.replace('agee', 'age').replace('item.foo', 'item.title');

function check(source, errors = []) {
    const dir = mkdtempSync('.fixture-');
    try {
        writeFileSync(dir + '/Example.san', source);
        writeFileSync(dir + '/tsconfig.json', readFileSync('playground/tsconfig.json'));
        const run = spawnSync(process.execPath, [
            'node_modules/typescript/bin/tsc', '-p', dir, '--runExternalCode',
            '--noEmit', '--pretty', 'false', '--locale', 'en'
        ], { encoding: 'utf8', timeout: 15000 });
        if (run.error) throw run.error;
        const output = run.stdout + run.stderr;
        assert.equal(run.status, errors.length ? 2 : 0, output);
        const lines = output.trim().split(/\r?\n/).filter(Boolean);
        assert.equal(lines.length, errors.length, output);
        errors.forEach((expected, i) => assert.ok(lines[i].includes(expected), output));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('maps both diagnostics across comments, emoji and CRLF', () => {
    check(sample.replace(/\r?\n/g, '\r\n'), [
        "Example.san(5,28): error TS2551: Property 'agee'",
        "Example.san(9,25): error TS2339: Property 'foo'"
    ]);
});

test('accepts corrected fields', () => check(valid));

test('preserves script diagnostics', () => {
    check(valid.replace('import {', 'const n: number = "x";\nimport {'), [
        'Example.san(16,7): error TS2322'
    ]);
});

test('nested loops respect inner and outer scopes', () => {
    check(valid.replace("title: 'Hello'", "title: 'Hello', children: [{ value: 1 }]")
        .replace('{{ item.title }}', '<b s-for="child in item.children">{{ child.value }} {{ item.title }}</b>'));
});
