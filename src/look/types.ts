// What the look worker and the page tell each other. No code of @gaialabs/core gets into the page itself.
import type { View, ViewSpec } from '@gaialabs/core';
import type { Token } from '@gaialabs/view';
import type { Scene } from '../scene/commands.ts';
export type { View, ViewSpec, IndexedImageView, PaletteView, TilemapView } from '@gaialabs/core';

export interface Text { at: number; type: string; tokens: Token[] }

export interface Scan { texts: Text[]; scenes: Scene[] }

export interface Start { game: string; region: string; stamp: string; code: boolean; mapped: boolean; rom: Uint8Array<ArrayBuffer> }
/** What to decode: a file of the map by its name, or any bytes of the ROM */
export type Source = { file: string } | { ranges: [number, number][] };
export interface Decoded { view: View; spec: ViewSpec; bytes: Uint8Array; packed: boolean }
export interface Sound { pcm: Int16Array; blocks: number }
