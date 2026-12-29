// Reads what an analysis of core found: every text with its place, and the scenes, which say which files belong together.
// What a scene is, the game's own code says (its export `scenes`); `readScenes` of core runs the scripts.
import { readScenes, SCENES_FORMAT, type GameScenes } from '@gaialabs/core';
import { dictionaryOf, tokens } from '@gaialabs/view';
import type { Scan, Text } from './types.ts';

/**
 * @param chunks what BlockReader.analyzeAndResolve returns
 * @param scenes what the game says about its scenes; without it, or in a format that is not read here, there are none
 * @param sceneName the name the map has for a scene number
 */
export function scan(chunks: any[], rom: Uint8Array, scenes: GameScenes | undefined, sceneName: (id: number) => string | undefined): Scan {
    const texts = new Map<number, Text>(), seen = new Set<object>(), words = new Map<object, (code: string) => string | undefined>();
    const walk = (o: any): void => {
        if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o)) return;
        seen.add(o);
        if (typeof o.string === 'string' && o.type?.layers) {
            if (!words.has(o.type)) words.set(o.type, dictionaryOf(o.type));
            if (!texts.has(o.location)) texts.set(o.location, { at: o.location, type: o.type.name, tokens: tokens(o.string, words.get(o.type)!) });
            return;
        }
        if (Array.isArray(o)) return o.forEach(walk);
        walk(o.object); walk(o.objList); walk(o.parts); walk(o.operands);
    };
    for (const chunk of chunks) for (const part of chunk.parts ?? []) walk(part.objList);
    const read = scenes?.format === SCENES_FORMAT;
    return { texts: [...texts.values()].sort((a, b) => a.at - b.at), scenes: read ? readScenes(chunks, scenes, sceneName, rom) : [], ...(read && scenes.metatile ? { metatile: scenes.metatile } : {}) };
}
