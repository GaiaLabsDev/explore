// The parsed JSON files of a game folder by path, as gameModuleFromFiles of @gaialabs/core takes them.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, ''));

/** @param comments line comments too; they are large, and only code pages need them */
export function gameFiles(folder: string, region: string, { comments = false } = {}): Record<string, unknown> {
    const manifest = readJson(join(folder, 'game.json')), files: Record<string, unknown> = { 'game.json': manifest };
    const collect = (dir: string) => {
        if (!existsSync(join(folder, dir))) return;
        for (const entry of readdirSync(join(folder, dir), { withFileTypes: true })) {
            const path = `${dir}/${entry.name}`;
            if (entry.isDirectory()) collect(path);
            else if (entry.name.endsWith('.json')) files[path] = readJson(join(folder, path));
        }
    };
    for (let at: string | undefined = region; at; at = manifest.regions[at].extends) {
        collect(`regions/${at}`);
        for (const kind of ['blockNotes', 'partNotes']) collect(`notes/${at}/${kind}`);
    }
    if (comments) collect(`notes/${region}/comments`);
    return files;
}
