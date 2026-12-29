// What the look worker and the page tell each other. No code of @gaialabs/core gets into the page itself.
import type { Token } from '@gaialabs/view';
import type { Scene } from '../scene/commands.ts';
export type { View, ViewSpec, IndexedImageView, PaletteView, SpritesView, TilemapView } from '@gaialabs/core';
export type { Decoded, Source, Start } from '@gaialabs/library';

export interface Text { at: number; type: string; tokens: Token[] }

export interface Scan { texts: Text[]; scenes: Scene[] }

/** A stretch of a song in two channels, and how many notes started in it */
export interface Music { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; notes: number }
export interface Sound { pcm: Int16Array; blocks: number }
