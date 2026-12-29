// The page's side of the look worker: the game worker client of @gaialabs/library, with the explorer's own jobs.
import { Look as GameLook } from '@gaialabs/library';
import type { Music, Scan, Sound, Source } from './types.ts';
export { forgetScans } from '@gaialabs/library';

/** Raise it when a scan holds something else than before, so that stored ones are made again */
export const SCAN_FORMAT = 3;
/** The key of a scan in the store that all GaiaLabs tools share: whose it is, its format, the ROM and the version of the map */
export const scanKey = (sha1: string, stamp: string) => `explore ${SCAN_FORMAT} ${sha1} ${stamp}`;

// Until 0.2.0 the scans were in a store of the explorer's own. They are made again; the old ones only take room
try { indexedDB.deleteDatabase('gaialabs-explore'); } catch { /* no store, or not a page */ }

export class Look extends GameLook<Scan> {
    sound(source: Source): Promise<Sound | undefined> { return this.keep(JSON.stringify(['sound', source]), () => this.ask('sound', { source })); }
    /** Whether the songs of this ROM can be played */
    playable(): Promise<boolean> { return this.keep('playable', () => this.ask('playable')); }
    /** @param from in samples: 0 or where the last stretch ended */
    music(file: string, from: number, seconds: number): Promise<Music> { return this.ask('music', { file, from, seconds }); }
}
