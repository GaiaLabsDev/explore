// The page takes its look from theme/, a copy of the shared theme. These are the rules of the theme for a site that uses it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { KINDS } from '../src/kinds.ts';

const root = join(import.meta.dirname, '..'), read = (path: string) => readFileSync(join(root, path), 'utf-8');
const theme = read('theme/theme.css'), style = read('src/style.css');
const sources = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf-8' }).filter(f => /\.(ts|html|css)$/.test(f)).map(f => read(`src/${f}`)).join('\n');

test('theme: the page has no colors of its own in CSS or HTML', () => {
    assert.deepEqual(style.match(/#[0-9a-f]{3,8}\b(?=[^{]*})|\brgba?\(|\bhsla?\(/gi), null);
    assert.equal(/style="/.test(read('src/index.html')), false);
});

test('theme: every name that the page uses exists', () => {
    const missing = (used: RegExp, exists: (name: string) => boolean) => [...new Set([...sources.matchAll(used)].map(m => m[1]))].filter(name => !exists(name));
    assert.deepEqual(missing(/var\((--gl-[\w-]+)/g, name => theme.includes(`${name}:`)), []);
    assert.deepEqual(missing(/class="(?:[^"]* )?(gl-[\w-]+)/g, name => theme.includes(`.${name}`)), []);
    assert.deepEqual(missing(/theme\/([\w./-]+\.(?:css|js|svg|ico|png))/g, name => { try { read(`theme/${name}`); return true; } catch { return false; } }), []);
});

test('theme: the map has the colors of the theme on navy', () => {
    const deep = /\.gl-deep\{(--gl-bg:[^}]*)\}/.exec(theme)![1], token = (name: string) => new RegExp(`--gl-${name}:(#\\w+)`).exec(deep)?.[1];
    assert.deepEqual(KINDS.map(k => [k.id, k.color]).sort(), [...deep.matchAll(/--gl-kind-([\w-]+):(#\w+)/g)].map(m => [m[1], m[2]]).sort(), 'every kind of the theme, and no other');
    assert.ok(read('src/stage.ts').includes(`BACK = '${token('bg')}'`));
});
