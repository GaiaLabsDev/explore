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
    if (/Tile_?map|Tileset|MapStream|RoomMap|WorldMap|Mode7Map|PackedMap|map-tiles|PackedBlocks|Metatiles|CellTiles|CellProps/i.test(name)) return 'map';
    if (/Bitmap|Tile|Graphics|Sprite|frame_def|anim_def|PackedActor$/i.test(name)) return 'gfx';
    return 'data';
}

/** The kind of each built-in file type of core (`type` in fileTypes.json; core guide 10, "Types"). Strings, so that a core from before Filler and SoundProgram works too */
const FILE_KINDS: Readonly<Record<string, KindId>> = {
    Bitmap: 'gfx', Spritemap: 'gfx', Tileset: 'map', Tilemap: 'map', Meta17: 'map', Palette: 'palette',
    Music: 'sound', Sound: 'sound', SoundProgram: 'sound', Filler: 'filler',
};
/** The kind of the built-in view codecs of core */
const VIEW_KINDS: Readonly<Record<string, KindId>> = {
    'snes-planar': 'gfx', 'mode7-tiles': 'gfx', bgr555: 'palette', 'room-map': 'map', 'mode7-map': 'map', 'snes-tilemap': 'map', metatiles: 'map',
};
const ASSET_KINDS: readonly KindId[] = ['gfx', 'map', 'palette', 'sound', 'filler'];

/**
 * The kind of a file: by the `type` of its file type first, then by the codec of its view; only a type that says
 * nothing (Binary, Unknown or one that is not built in) leaves it to the name of the file type, and else it is binary.
 * @param name the file type (the `type` of the file in files.json)
 * @param fileType its entry in fileTypes.json, with the view of the file when it has its own
 */
export function kindOfFile(name: string, fileType?: { type?: unknown; view?: unknown }): KindId {
    const byType = FILE_KINDS[String(fileType?.type)];
    if (byType) return byType;
    const codec = (fileType?.view as { codec?: unknown } | undefined)?.codec, byView = typeof codec === 'string' ? VIEW_KINDS[codec] : undefined;
    if (byView) return byView;
    if (/Spc|Driver/i.test(name)) return 'sound';
    const byName = kindOf(name);
    return ASSET_KINDS.includes(byName) ? byName : 'binary';
}
