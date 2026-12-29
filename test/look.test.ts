// Looking inside regions, on made-up tables and texts. Pictures, colors and tokens are tested in @gaialabs/view.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { GameScenes } from '@gaialabs/core';
import { scenesWith } from '../src/look/scenes.ts';
import { scan } from '../src/look/scan.ts';
import { clip, inRanges, tokensHtml } from '../src/look/section.ts';

test('texts: codes and line breaks as HTML, and the texts of a region', () => {
    assert.equal(tokensHtml(['a<b', { code: 'N' }, { line: true }]), 'a&#60;b<span class="code">N</span><br>');
    const texts = [10, 20, 30].map(at => ({ at, type: 'T', tokens: [] }));
    assert.deepEqual(inRanges(texts, [[10, 11], [25, 31]]).map(t => t.at), [10, 30]);
});

/** A made-up game: `put` loads tiles, `lay` a map. What the real games say is tested with them, in gaia-games */
const game: GameScenes = {
    format: 1,
    step(entry: any) {
        const n = entry?.parts?.filter((p: any) => typeof p?.value === 'number').map((p: any) => p.value) ?? [], file = entry?.parts?.find((p: any) => typeof p?.location === 'number')?.location;
        if (entry?.name === 'put') return { kind: 'tiles', file, from: n[0], to: n[1], dest: n[2], layers: 0 };
        if (entry?.name === 'lay') return { kind: 'map', file, from: 0, to: 0, dest: 0, layers: n[0] };
    },
};
test('scan: finds texts inside other data once, and the scenes as the game\'s own code reads them', () => {
    const type = { name: 'T', layers: [], dictionaries: { d: { base: 0x80, entries: ['ab'] } }, commandLookup: {} }, text = { string: '{80}c', type, location: 50 };
    const entry = { location: 7, parts: [{ value: 3 }, [{ name: 'put', parts: [{ value: 0 }, { value: 256 }, { value: 256 }, { location: 900 }] }, { name: 'lay', parts: [{ value: 2 }, { location: 901 }] }, { name: 'music', parts: [{ location: 902 }] }]] };
    const chunks = [{ parts: [{ objList: [{ object: [text, { operands: [text] }] }, { object: [entry] }] }] }], name = (id: number) => id === 3 ? 'The cave' : undefined;
    const result = scan(chunks, new Uint8Array(4), game, name);
    assert.deepEqual(result.texts, [{ at: 50, type: 'T', tokens: ['abc'] }]);
    assert.deepEqual(result.scenes, [{ at: 7, name: 'Scene $03, The cave', display: { shifted: true }, loads: [{ kind: 'tiles', file: 900, from: 0, to: 256, dest: 256, layers: 0 }, { kind: 'map', file: 901, from: 0, to: 0, dest: 0, layers: 2 }] }]);
    // A game that says nothing about its scenes, or in a format that is not read here, has texts and no scenes
    assert.deepEqual([scan(chunks, new Uint8Array(4), undefined, name).scenes, scan(chunks, new Uint8Array(4), { ...game, format: 2 }, name).scenes, scan(chunks, new Uint8Array(4), undefined, name).texts.length], [[], [], 1]);
    assert.deepEqual([scenesWith(result.scenes, 901).length, scenesWith(result.scenes, 5).length], [1, 0]);
});

test('the explorer knows no game: scenes and sprite frames come from the maps', () => {
    for (const file of ['src/look/scan.ts', 'src/look/worker.ts', 'src/look/section.ts', 'src/look/scenes.ts']) assert.doesNotMatch(readFileSync(new URL(`../${file}`, import.meta.url), 'utf-8'), /\b(iog|blazer|robotrek|bitmap|spritemap|asset8|display_preset_table|SceneProfileList)\b/, file);
    assert.equal(existsSync(new URL('../src/scene', import.meta.url)), false);
});

test('clip keeps the first bytes of several ranges', () => assert.deepEqual(clip([[0, 10], [20, 40]], 15), [[0, 10], [20, 25]]));

