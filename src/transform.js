import { parseDocument } from 'htmlparser2';

export function transform(content) {
    const doc = parseDocument(content, {
        withStartIndices: true, withEndIndices: true, decodeEntities: false
    });
    const template = doc.children.find(n => n.name === 'template');
    const script = doc.children.find(n => n.name === 'script')?.children[0];
    let text = '';
    const mappings = [];
    function copy(start, value) {
        mappings.push([text.length, value.length, start, value.length, 0]);
        text += value;
    }

    const match = script?.data.match(/export\s+default\s+defineComponent\s*\(/);
    if (!match || !template) {
        return { text: 'export {};', extension: '.ts', mappings, diagnostics: [
            { start: 0, length: 1, code: 1001, messageText: 'Expected a template and export default defineComponent(...).' }
        ] };
    }
    const split = match.index + match[0].indexOf('defineComponent');
    if (match.index) copy(script.startIndex, script.data.slice(0, match.index));
    text += 'const __component = ';
    copy(script.startIndex + split, script.data.slice(split));
    text += '\nexport default __component;\n';
    text += 'declare const __ctx: ReturnType<InstanceType<typeof __component>["initData"]>;\n';

    function expression(path, start, scope) {
        if (!scope.has(path.split('.')[0])) text += '__ctx.';
        copy(start, path);
    }

    function visit(node, scope) {
        if (node.type === 'text') {
            for (const m of node.data.matchAll(/{{\s*([\w$]+(?:\.[\w$]+)*)\s*}}/dg)) {
                text += 'void ';
                expression(m[1], node.startIndex + m.indices[1][0], scope);
                text += ';\n';
            }
            return;
        }
        if (node.type !== 'tag') return;
        const loop = node.attribs['s-for']?.match(/^\s*([\w$]+)\s+in\s+([\w$.]+)\s*$/d);
        if (loop) {
            const start = content.indexOf(loop.input, node.startIndex);
            text += 'for (const ';
            copy(start + loop.indices[1][0], loop[1]);
            text += ' of ';
            expression(loop[2], start + loop.indices[2][0], scope);
            text += ') {\n';
            scope = new Set(scope).add(loop[1]);
        }
        for (const child of node.children) visit(child, scope);
        if (loop) text += '}\n';
    }
    visit(template, new Set());
    return { text, extension: '.ts', mappings };
}
