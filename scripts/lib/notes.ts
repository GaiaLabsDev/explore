// Block and part notes as HTML, with links to the regions they name. Made at build time, so the page needs no Markdown code.
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.disable('image');
md.renderer.rules.table_open = () => '<div class="scroll"><table>';
md.renderer.rules.table_close = () => '</table></div>';

/** A word that can only be a name from the map, not one of the language */
const LOOKS_LIKE_NAME = /_|\d|[a-z][A-Z]/;

/** @param link address of a region by name, undefined for a word that names none */
export function renderNote(text: string, link: (name: string) => string | undefined): string {
    const source = text.replace(/\r\n?/g, '\n').replace(/^\s*={2,}\s*(.+?)\s*={2,}\s*$/gm, '\n#### $1\n');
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
