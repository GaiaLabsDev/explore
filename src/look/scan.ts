// Reads what an analysis of core found: every text with its place, and the scene tables that say which files belong together.
import { dictionaryOf, tokens } from '@gaialabs/view';
import { runScripts, SETUP_LISTS, setupOf, stepOf, type Scene, type SceneScript } from '../scene/commands.ts';
import type { Scan, Text } from './types.ts';

/** @param chunks what BlockReader.analyzeAndResolve returns, @param sceneName the name the map has for a scene number */
export function scan(chunks: any[], sceneName: (id: number) => string | undefined, isShifted?: (display: number | undefined) => boolean): Scan {
    const texts = new Map<number, Text>(), scripts: SceneScript[] = [], setups: Scene[] = [], lists: Record<string, number[]> = {}, seen = new Set<object>(), words = new Map<object, (code: string) => string | undefined>();
    for (const chunk of chunks) for (const part of chunk.parts ?? []) if (SETUP_LISTS.includes(part.label)) lists[part.label] = (part.objList ?? []).flatMap((o: any) => o?.object ?? []).map((o: any) => o?.location);
    const walk = (o: any): void => {
        if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o)) return;
        seen.add(o);
        if (typeof o.string === 'string' && o.type?.layers) {
            if (!words.has(o.type)) words.set(o.type, dictionaryOf(o.type));
            if (!texts.has(o.location)) texts.set(o.location, { at: o.location, type: o.type.name, tokens: tokens(o.string, words.get(o.type)!) });
            return;
        }
        if (Array.isArray(o)) return o.forEach(walk);
        const setup = setupOf(o, lists);
        if (setup) return void setups.push(setup);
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
    return { texts: [...texts.values()].sort((a, b) => a.at - b.at), scenes: [...runScripts(scripts, isShifted), ...setups] };
}
