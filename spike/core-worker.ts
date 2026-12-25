// Runs @gaialabs/core in a worker, on the public map of Illusion of Gaia (USA) and made-up bytes. No ROM is involved.
import { gameModuleFromFiles } from '@gaialabs/core';
import * as core from '@gaialabs/core';

try {
    const files = await (await fetch(new URL('./iog-files.json', import.meta.url))).json();
    const t = performance.now(), { module, manifest } = gameModuleFromFiles(files, 'us');
    const loadMs = performance.now() - t;
    const codec = new (core as any).QuintetLZ(), input = Uint8Array.from({ length: 4096 }, (_, i) => i * i >> 5 & 63);
    const packed = codec.compact(input), back = codec.expand(packed, 0, packed.length);
    postMessage({
        game: `${manifest.id} ${manifest.version}`, loadMs: +loadMs.toFixed(1), blockGroups: Object.keys(module.blocks as object).length, labels: Object.keys(module.names as object).length,
        codecRoundTrip: back.length >= input.length && input.every((v, i) => back[i] === v), packedBytes: packed.length,
    });
} catch (e) { postMessage({ error: String((e as Error).stack) }); }
