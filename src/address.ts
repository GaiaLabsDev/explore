// SNES addresses and offsets in the ROM file.
export type Layout = 'Lo' | 'Hi';
export const bankSize = (layout: Layout) => layout === 'Hi' ? 0x10000 : 0x8000;
export const hex = (n: number, digits = 1) => n.toString(16).toUpperCase().padStart(digits, '0');

/** The bank in which the CPU sees an offset: $C3 in a HiROM, $83 or $03 in a LoROM (fast or slow) */
export function snesBank(offset: number, layout: Layout, fast = true): number {
    if (layout === 'Hi') return offset < 0x400000 ? 0xC0 + (offset >> 16) : 0x40 + (offset - 0x400000 >> 16);
    return (fast ? 0x80 : 0) + (offset >> 15);
}
export function snesAddress(offset: number, layout: Layout, fast = true): string {
    return `$${hex(snesBank(offset, layout, fast), 2)}:${hex(layout === 'Hi' ? offset & 0xFFFF : 0x8000 | offset & 0x7FFF, 4)}`;
}
/** The offset of a 24-bit address in ROMs of up to 4 MiB; undefined for RAM and registers */
export function romOffset(address: number, layout: Layout): number | undefined {
    const bank = address >> 16 & 0xFF, low = address & 0xFFFF;
    if (bank === 0x7E || bank === 0x7F) return undefined;
    if (layout === 'Hi') return bank & 0x40 || low >= 0x8000 ? (bank & 0x3F) << 16 | low : undefined;
    return low >= 0x8000 ? (bank & 0x7F) << 15 | low & 0x7FFF : undefined;
}
