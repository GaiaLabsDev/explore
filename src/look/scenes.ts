// Scenes on the page. The page loads no code of @gaialabs/core, so this small function of it is here once more.
import type { Scene } from '@gaialabs/core';

/** `scenesWith` of core: the scenes that load a file, those that load the most kinds of things first */
export function scenesWith(scenes: Scene[], file: number): Scene[] {
    const kinds = (s: Scene) => new Set(s.loads.filter(l => !l.aside).map(l => l.kind)).size;
    return scenes.filter(s => s.loads.some(l => l.file === file)).sort((a, b) => kinds(b) - kinds(a));
}
