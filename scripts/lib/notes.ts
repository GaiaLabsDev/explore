// Block and part notes as HTML, with links to the regions they name. Made at build time, so the page needs no Markdown code.
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.disable('image');
md.renderer.rules.table_open = () => '<div class="scroll"><table>';
md.renderer.rules.table_close = () => '</table></div>';

/**
 * Leaves out quoted sentences: they are lines of the game, which belong to its rights holders.
 * The same rule as on the GaiaLabs site (withoutQuotes in its scripts/lib/markdown.mjs).
 */
export function withoutQuotes(text: string): string {
    const codes: string[] = [];
    return text.replace(/(`+)(?!`)[^\n]*?[^`]\1(?!`)/g, code => `\0${codes.push(code) - 1}\0`)
        .replace(/["“]((?:[^"“”|\n]|\n(?![\n#|*-]))*)["”]/g, (all, quote: string) => {
            const words = quote.trim();
            return words.split(/\s+/).length < 4 && !/\s\S+[.!?…]$/.test(words) ? all : '[quote left out]';
        })
        .replace(/\0(\d+)\0/g, (_, n) => codes[Number(n)]);
}

/** A word that can only be a name from the map, not one of the language */
const LOOKS_LIKE_NAME = /_|\d|[a-z][A-Z]/;

/** @param link address of a region by name, undefined for a word that names none */
export function renderNote(text: string, link: (name: string) => string | undefined): string {
    const source = withoutQuotes(text.replace(/\r\n?/g, '\n')).replace(/^\s*={2,}\s*(.+?)\s*={2,}\s*$/gm, '\n#### $1\n');
    const html = md.render(source).replace(/<(\/?)h[1-6]>/g, '<$1h4>');
    let skip = 0;
    return html.split(/(<[^>]+>)/).map(part => {
        if (part.startsWith('<')) {
            if (/^<(a|pre)\b/.test(part)) skip++; else if (/^<\/(a|pre)>/.test(part)) skip--;
            return part;
        }
        return skip ? part : part.replace(/[A-Za-z_]\w{4,}/g, word => {
            const to = LOOKS_LIKE_NAME.test(word) ? link(word) : undefined;
            return to ? `<a href="${to}">${word}</a>` : word;
        });
    }).join('');
}
