// What a region of a ROM holds, from the type names of the maps in gaia-games.
// Colors: raw, code, data, text, gfx and sound are those of the theme (--gl-kind-*) on navy; test/theme.test.ts compares them. The others are made to go with them.
export const KINDS = [
    { id: 'raw', name: 'Not mapped', color: '#123d66' },
    { id: 'binary', name: 'Mapped, meaning unknown', color: '#3a628a' },
    { id: 'code', name: 'Code', color: '#0a86dd' },
    { id: 'data', name: 'Tables and scripts', color: '#6f9cc2' },
    { id: 'text', name: 'Text', color: '#17a77b' },
    { id: 'gfx', name: 'Graphics and sprites', color: '#ffc61a' },
    { id: 'map', name: 'Tile maps', color: '#c48a0c' },
    { id: 'palette', name: 'Palettes', color: '#e58bd0' },
    { id: 'sound', name: 'Music and sound', color: '#f2663f' },
    { id: 'filler', name: 'Filler', color: '#0b3357' },
] as const;
export type KindId = typeof KINDS[number]['id'];
export const kindIndex = (id: KindId) => KINDS.findIndex(k => k.id === id);

/** @param codeStructs structs with instructions in them, such as an actor: a short header, then its code */
export function kindOf(type: string, codeStructs?: Set<string>): KindId {
    const pointer = /^[&@]/.test(type), name = type.replace(/^[&@]/, '').replace(/[($!].*$/, '');
    if (name === 'Filler') return 'filler';
    if (pointer) return 'data';   // a table of addresses, whatever they lead to
    if (name === 'Code' || name === 'SpcProgram' || codeStructs?.has(name)) return 'code';
    if (/^(Binary|Unknown|Packed)$/.test(name)) return 'binary';
    if (/String|^Text$/.test(name)) return 'text';
    if (/palette|map-colour/i.test(name)) return 'palette';
    if (/Sound|Music|Sample|Song|Audio|^Spc/.test(name)) return 'sound';
    if (/Tile_?map|MapStream|RoomMap|WorldMap|Mode7Map|PackedMap|map-tiles|PackedBlocks|Metatiles|CellTiles|CellProps/i.test(name)) return 'map';
    if (/Bitmap|Tile|Graphics|Sprite|frame_def|anim_def|PackedActor$/i.test(name)) return 'gfx';
    return 'data';
}
