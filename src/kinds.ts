// What a ROM is made of: the kinds of the main site, with the same ids, names and colors (scripts/lib/kinds.mjs in GaiaLabsDev.github.io), so that both maps of a ROM look alike.
// The colors are those of the theme (--gl-kind-*) on navy; test/theme.test.ts compares them all.
export const KINDS = [
    { id: 'raw', name: 'Not in the map', color: '#123d66' },
    { id: 'unknown', name: 'Not understood yet', color: '#3a628a' },
    { id: 'mixed', name: 'Filler, not checked', color: '#4d5358' },
    { id: 'code', name: 'Code', color: '#0a86dd' },
    { id: 'script', name: 'Scripts and events', color: '#7541d1' },
    { id: 'data', name: 'Tables and records', color: '#6f9cc2' },
    { id: 'text', name: 'Text', color: '#17a77b' },
    { id: 'gfx', name: 'Tile graphics', color: '#ffc61a' },
    { id: 'sprite', name: 'Sprite layouts', color: '#befe72' },
    { id: 'tileset', name: 'Tile sets', color: '#63521a' },
    { id: 'tilemap', name: 'Tile maps', color: '#b25b00' },
    { id: 'screen', name: 'Full-screen maps', color: '#f1b088' },
    { id: 'palette', name: 'Palettes', color: '#f79df9' },
    { id: 'music', name: 'Music', color: '#c10049' },
    { id: 'sound', name: 'Samples and effects', color: '#f2663f' },
    { id: 'spc', name: 'Sound program', color: '#75022c' },
    { id: 'other', name: 'Other files', color: '#5bd8b3' },
    { id: 'filler', name: 'Filler', color: '#787979' },
    { id: 'header', name: 'Cartridge header', color: '#eaf3fb' },
] as const;
export type KindId = typeof KINDS[number]['id'];
export const kindIndex = (id: KindId) => KINDS.findIndex(k => k.id === id);

/** The kind of each built-in file type of core (`type` in fileTypes.json; core guide 10, "Types"). Binary says nothing, so its view decides */
const FILE_KINDS: Readonly<Record<string, KindId>> = {
    Assembly: 'code', Bitmap: 'gfx', Spritemap: 'sprite', Tileset: 'tileset', Tilemap: 'tilemap', Meta17: 'screen', Palette: 'palette',
    Music: 'music', Sound: 'sound', SoundProgram: 'spc', Filler: 'filler',
};
/** The kind of the built-in view codecs of core */
const VIEW_KINDS: Readonly<Record<string, KindId>> = {
    'snes-planar': 'gfx', 'mode7-tiles': 'gfx', bgr555: 'palette', 'room-map': 'tilemap', 'mode7-map': 'tilemap', 'snes-tilemap': 'tilemap', metatiles: 'tileset',
};

/**
 * The kind of a file: by the built-in type of its file type, then by the codec of its view.
 * @param name the file type (the `type` of the file in files.json)
 * @param fileType its entry in fileTypes.json, with the view of the file when it has its own
 */
export function kindOfFile(name: string, fileType?: { type?: unknown; view?: unknown }): KindId {
    if (name === 'Filler') return 'filler';
    if (/^(Binary|Unknown)$/.test(name)) return 'unknown';
    const codec = (fileType?.view as { codec?: unknown } | undefined)?.codec;
    return FILE_KINDS[String(fileType?.type)] ?? VIEW_KINDS[String(codec)] ?? (/MapStream/.test(name) ? 'tilemap' : 'other');
}

/** Types of block parts are names that each game chose. The first line that fits decides */
const BY_NAME: readonly (readonly [RegExp, KindId])[] = [
    [/^(Binary|Unknown)$/, 'unknown'], [/^Filler$/, 'filler'], [/^Code$/, 'code'],
    [/Ref(High|Low)?$|[-_]ref$/, 'data'],   // addresses of something, not the thing
    [/palette|(^|[-_])pal[-_]|colou?r/i, 'palette'], [/String|^Text$|Text$/, 'text'],
    [/script|event/i, 'script'],
    [/tile[-_]?set|metatile|tile[-_]?anim|tile[-_]frames|tile[-_]pieces/i, 'tileset'],
    [/tile[-_]?map|room[-_]?map|world[-_]?map/i, 'tilemap'],
    [/sprite|frame[-_]def|anim|effect[-_]frame/i, 'sprite'], [/bitmap|icontiles|graphics/i, 'gfx'],
    [/song[-_]samples|sound|sample|instrument/i, 'sound'], [/song|music/i, 'music'],
];
/**
 * The kind of a part of a block, or of an entry in types.json.
 * @param structs of the region: one with code in it, such as an actor (a few settings, then its code), is code
 * @param strings its string types
 */
export function kindOfPart(type: string, structs: Readonly<Record<string, { types?: string[] }>> = {}, strings: Readonly<Record<string, unknown>> = {}): KindId {
    const name = type.replace(/^[&@*^~]+/, '').replace(/[($!].*$/, '');
    if (Object.hasOwn(structs, name) && structs[name].types?.some(t => /^Code\b/.test(t))) return 'code';
    if (Object.hasOwn(strings, name)) return 'text';
    return BY_NAME.find(([test]) => test.test(name))?.[1] ?? 'data';
}
