// Reads what an analysis of core found: every text with its place, and the scene tables that say which files belong together.
import { runScripts, stepOf, type SceneScript } from '../scene/commands.ts';
import type { Scan, Text, Token } from './types.ts';

/** `[NAME:1,2]` and `{NAME:1F}` are codes, a backslash before a line end is a line break of the text */
const MARKS = /\[[^\]]*\]|\{[^}]*\}|\\?\r?\n|[^[{\\\r\n]+|\\/g;

/** @param word the dictionary entry behind a code in braces, undefined when it is none */
export function tokens(text: string, word: (code: string) => string | undefined, depth = 0): Token[] {
    const list: Token[] = [], add = (t: Token) => { if (typeof t === 'string' && typeof list.at(-1) === 'string') list.push(list.pop() + t); else list.push(t); };
    for (const [mark] of text.matchAll(MARKS)) {
        const entry = mark.startsWith('{') && depth < 4 ? word(mark.slice(1, -1)) : undefined;
        if (entry !== undefined) tokens(entry, word, depth + 1).forEach(add);
        // [N] is the new line of every mapped game; a line end that the extractor writes after it is the same one
        else if (/^[[{]/.test(mark) && mark.length > 1) { add({ code: mark.slice(1, -1) }); if (mark === '[N]') add({ line: true }); }
        else if (/\n$/.test(mark)) { if (typeof list.at(-1) !== 'object' || !('line' in (list.at(-1) as object))) add({ line: true }); }
        else add(mark);
    }
    return list;
}

/** The dictionaries of a string type: `{1F}` counts from the base of a dictionary, `{NAME:1F}` names a command that has one */
function dictionary(type: any): (code: string) => string | undefined {
    const all = Object.values<any>(type.dictionaries ?? {}), commands = Object.values<any>(type.commandLookup ?? {}).filter(c => c?.dictionary);
    return code => {
        const [name, value] = code.split(':'), n = parseInt(value ?? name, 16);
        if (Number.isNaN(n)) return;
        if (value === undefined) { const d = all.find(d => typeof d.base === 'number' && n >= d.base && n < d.base + d.entries.length); return d?.entries[n - d.base] ?? undefined; }
        const wanted = commands.find(c => c.name === name)?.dictionary, d = typeof wanted === 'string' ? type.dictionaries[wanted] : wanted;
        return d?.entries?.[n - (d.base ?? 0)] ?? undefined;
    };
}

/** @param chunks what BlockReader.analyzeAndResolve returns, @param sceneName the name the map has for a scene number */
export function scan(chunks: any[], sceneName: (id: number) => string | undefined, isShifted?: (display: number | undefined) => boolean): Scan {
    const texts = new Map<number, Text>(), scripts: SceneScript[] = [], seen = new Set<object>(), words = new Map<object, (code: string) => string | undefined>();
    const walk = (o: any): void => {
        if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o)) return;
        seen.add(o);
        if (typeof o.string === 'string' && o.type?.layers) {
            if (!words.has(o.type)) words.set(o.type, dictionary(o.type));
            if (!texts.has(o.location)) texts.set(o.location, { at: o.location, type: o.type.name, tokens: tokens(o.string, words.get(o.type)!) });
            return;
        }
        if (Array.isArray(o)) return o.forEach(walk);
        if (Array.isArray(o.parts)) for (const list of o.parts) {
            const steps = Array.isArray(list) ? list.map(stepOf).filter(s => s !== undefined) : [];
            if (!steps.length) continue;
            // One number, or in Soul Blazer the area and the scene
            const ids: number[] = o.parts.filter((p: any) => typeof p?.value === 'number').map((p: any) => p.value);
            const number = `Scene ${(ids.length ? ids : [scripts.length]).map(n => `$${n.toString(16).toUpperCase().padStart(2, '0')}`).join(' / ')}`, name = ids.length === 1 ? sceneName(ids[0]) : undefined;
            scripts.push({ at: o.location ?? list[0].location, name: name ? `${number}, ${name}` : number, steps });
        }
        walk(o.object); walk(o.objList); walk(o.parts); walk(o.operands);
    };
    for (const chunk of chunks) for (const part of chunk.parts ?? []) walk(part.objList);
    return { texts: [...texts.values()].sort((a, b) => a.at - b.at), scenes: runScripts(scripts, isShifted) };
}
