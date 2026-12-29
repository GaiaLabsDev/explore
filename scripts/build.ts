// Builds the page into dist/: npm run build
// The maps are made from `main` of gaia-games (sources.ts). All addresses are relative, so the result works at any path.
// Files are overwritten, never removed: publish from a fresh checkout, as the workflow does.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, type Plugin } from 'rolldown';
import { encodePng } from '@gaialabs/view';
import { coverCells, type Covers } from '../src/cover.ts';
import { RegionIndex } from '../src/region-index.ts';
import { gameFiles, readJson } from './lib/game-files.ts';
import { makeIndex } from './lib/make-index.ts';
import { previewPicture } from './lib/preview-picture.ts';
import { fetchGames, stampOf } from './sources.ts';

const root = join(import.meta.dirname, '..'), dist = join(root, 'dist');

/** @gaialabs/core imports Node modules for its file access. A page never calls that, so the names only need to exist. */
const nodeStubs: Plugin = {
    name: 'node-stubs',
    resolveId: id => isBuiltin(id) ? `\0node:${id.replace(/^node:/, '')}` : undefined,
    async load(id) {
        if (!id.startsWith('\0node:')) return;
        const names = Object.keys(await import(id.slice(1))).filter(n => n !== 'default' && /^[a-zA-Z_$][\w$]*$/.test(n));
        return `const no = name => () => { throw new Error(name + ' of ${id.slice(1)} does not exist in a browser'); };\n${names.map(n => `const _${n} = no('${n}'); export { _${n} as ${n} };`).join('\n')}`;
    },
};
const packed = (text: string) => `${(gzipSync(text).length / 1024).toFixed(1)} KiB compressed`;

async function bundle(entries: Record<string, string>, dir: string) {
    const { output } = await build({
        input: entries, platform: 'browser', plugins: [nodeStubs], cwd: root,
        // Core tests header conditions with eval(). It works here, but a content security policy would have to allow it.
        onLog: (level, log, next) => { if (log.code !== 'EVAL') next(level, log); },
        output: { dir, format: 'esm', entryFileNames: '[name].js', chunkFileNames: '[name].js', minify: true },
    });
    for (const file of output) if (file.type === 'chunk') console.log(`${file.fileName}: ${packed(file.code)}`);
}

const games = fetchGames(), stamp = games.commit === 'local folder' ? String(Date.now()) : stampOf(games.commit);
console.log(`gaia-games: ${games.dir} (${games.commit})`);
mkdirSync(join(dist, 'spike'), { recursive: true });
const write = (path: string, value: unknown) => { const text = JSON.stringify(value); writeFileSync(join(dist, path), text); return text; };

/** The game's own codecs and types, by the path of the bundle */
const codes: Record<string, string> = {};
async function maps() {
    const list = [], covers: Covers = {};
    for (const id of readdirSync(join(games.dir, 'games'))) {
        const folder = join(games.dir, 'games', id);
        if (!existsSync(join(folder, 'game.json'))) continue;
        const { code, regions } = readJson(join(folder, 'game.json'));
        if (code) codes[`maps/${id}/code`] = join(folder, code);
        for (const region of Object.keys(regions)) {
            // A map is finished once its ROM rebuilds byte-exact: the metrics report of gaia-games says so (game.json no
            // longer has `unfinished`)
            const report = existsSync(join(games.dir, 'metrics', id, `${region}.json`)) ? readJson(join(games.dir, 'metrics', id, `${region}.json`)) : undefined;
            const { index, notes, warnings } = makeIndex(gameFiles(folder, region), region, report?.lists?.mixedFillers), dir = `maps/${id}/${region}`;
            index.unfinished ||= !(report?.test === 'pass' && report.rom?.sha1 === index.sha1);
            mkdirSync(join(dist, dir, 'notes'), { recursive: true });
            const text = write(`${dir}/index.json`, index);
            // What the look worker gives to core: the map without its notes, which decoding does not need
            const map = write(`${dir}/module.json`, Object.fromEntries(Object.entries(gameFiles(folder, region)).filter(([path]) => !path.startsWith('notes/'))));
            for (const [bank, file] of notes) write(`${dir}/notes/${bank}.json`, file);
            covers[`${id}/${region}`] = coverCells(new RegionIndex(index), report?.rom?.size ?? Math.max(...index.rows.map(r => r[3])));
            list.push({ game: id, region, title: index.title, sha1: index.sha1, unfinished: index.unfinished });
            console.log(`${id} ${region}: ${index.rows.length} regions, ${packed(text)}, for decoding ${packed(map)}, notes for ${notes.size} banks${warnings.map(w => `\n  ${w}`).slice(0, 8).join('')}`);
        }
    }
    write('maps/index.json', { stamp, maps: list });
    console.log(`Covers of the library: ${packed(write('maps/covers.json', covers))}`);
    writeFileSync(join(dist, 'preview.png'), await encodePng(previewPicture(covers)));
}

await maps();
await Promise.all([
    bundle({ main: 'src/main.ts', 'rom-worker': 'src/rom-worker.ts', 'copy-worker': 'src/copy-worker.ts', 'look-worker': 'src/look/worker.ts' }, dist),
    ...Object.entries(codes).map(([name, file]) => bundle({ [name]: file }, dist)),
    bundle({ spike: 'spike/spike.ts', 'core-worker': 'spike/core-worker.ts' }, join(dist, 'spike')),
]);
for (const file of ['index.html', 'style.css']) cpSync(join(root, 'src', file), join(dist, file));
cpSync(join(root, 'theme'), join(dist, 'theme'), { recursive: true, filter: file => !file.endsWith('README.md') });
cpSync(join(root, 'spike/index.html'), join(dist, 'spike/index.html'));
write('spike/iog-files.json', gameFiles(join(games.dir, 'games/iog'), 'us'));
// What is deployed. The news of the main site list a version of CHANGELOG.md once the live page says here that it runs it
{
    const { name, version } = readJson(join(root, 'package.json'));
    let sha: string | null = null;
    try { sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a checkout */ }
    write('version.json', { name, version, sha, builtAt: new Date().toISOString(), includes: { 'GaiaLabsDev/gaia-games': games.commit } });
}
