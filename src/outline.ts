// The same regions as the stage, as a tree for keyboards and screen readers: bank, then block, part or file, then label.
import { hex, snesBank } from './address.ts';
import { KINDS } from './kinds.ts';
import type { Region, RegionIndex } from './region-index.ts';

interface Node { label: string; detail: string; region?: Region; children: () => Node[]; parent?: Node; item?: HTMLLIElement; built?: Node[] }

export class Outline {
    readonly #root: HTMLElement; readonly #pick: (region: Region) => void;
    #banks: Node[] = []; #size = 0; #current?: Node;

    constructor(root: HTMLElement, pick: (region: Region) => void) {
        this.#root = root; this.#pick = pick;
        root.addEventListener('click', e => {
            const node = this.#of(e.target as HTMLElement);
            if (!node) return;
            this.#focus(node);
            // A node without a region only opens and closes; on the arrow the others do too
            if (!node.region || (e.target as HTMLElement).closest('.twist')) this.#toggle(node); else this.#pick(node.region);
        });
        root.addEventListener('keydown', e => this.#key(e));
    }

    show(index: RegionIndex, bankSize: number, banks: number) {
        const { layout, fast } = index.file, byBank: Region[][] = Array.from({ length: banks }, () => []);
        for (const region of index.regions) if (!region.parent) byBank[Math.floor(region.start / bankSize)]?.push(region);
        const node = (region: Region, parent: Node): Node => {
            const own: Node = { label: region.name, detail: KINDS[region.kind].name, region, parent, children: () => region.children.map(c => node(c, own)) };
            return own;
        };
        this.#size = bankSize; this.#current = undefined;
        this.#banks = byBank.map((list, bank) => {
            const own: Node = { label: `Bank $${hex(snesBank(bank * bankSize, layout, fast), 2)}`, detail: `${list.length} ${list.length === 1 ? 'region' : 'regions'}`, children: () => list.sort((a, b) => a.start - b.start).map(r => node(r, own)) };
            return own;
        }).filter((_, bank) => byBank[bank].length);
        this.#root.replaceChildren(...this.#banks.map((n, i) => this.#item(n, 1, i, this.#banks.length)));
        if (this.#banks[0]) this.#banks[0].item!.tabIndex = 0;
    }

    /** Opens the way to a region and marks it. Moves no focus */
    mark(region: Region | undefined) {
        this.#root.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false');
        if (!region) return;
        const path = [region];
        while (path[0].parent) path.unshift(path[0].parent);
        let node = this.#banks.find(b => this.#children(b).some(n => n.region === path[0]));
        for (const step of path) { if (!node) return; this.#open(node, true); node = this.#children(node).find(n => n.region === step); }
        if (!node?.item) return;
        node.item.setAttribute('aria-selected', 'true');
        this.#tabStop(node);
        this.#scroll();
    }
    /** For when the tree becomes visible */
    scroll() { this.#scroll(); }
    #scroll() { (this.#root.querySelector('[aria-selected=true]>.row') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }); }

    #children(node: Node) { return node.built ??= node.children(); }
    readonly #nodes = new WeakMap<Element, Node>();
    #of(target: HTMLElement): Node | undefined { const item = target.closest('li'); return item ? this.#nodes.get(item) : undefined; }

    #item(node: Node, level: number, at: number, of: number): HTMLLIElement {
        const li = document.createElement('li'), row = document.createElement('span'), twist = document.createElement('span'), name = document.createElement('span'), detail = document.createElement('small');
        const opens = node.region ? node.region.children.length > 0 : true;
        li.role = 'treeitem'; li.tabIndex = -1; li.ariaLevel = String(level); li.ariaPosInSet = String(at + 1); li.ariaSetSize = String(of);
        if (node.region) { li.ariaSelected = 'false'; name.className = 'name'; row.style.setProperty('--kind', KINDS[node.region.kind].color); }
        if (opens) li.ariaExpanded = 'false';
        li.setAttribute('aria-label', `${node.label}, ${node.detail}`);
        row.className = 'row'; twist.className = opens ? 'twist' : 'twist none'; twist.ariaHidden = 'true';
        name.textContent = node.label; detail.textContent = node.detail;
        row.append(twist, name, detail); li.append(row);
        node.item = li; this.#nodes.set(li, node);
        return li;
    }
    #open(node: Node, open: boolean) {
        const li = node.item!;
        if (!li.ariaExpanded || li.ariaExpanded === String(open)) return;
        li.ariaExpanded = String(open);
        if (open && !li.querySelector(':scope>ul')) {
            const list = document.createElement('ul'), children = this.#children(node), level = Number(li.ariaLevel) + 1;
            list.role = 'group';
            list.append(...children.map((c, i) => this.#item(c, level, i, children.length)));
            li.append(list);
        }
    }
    #toggle(node: Node) { this.#open(node, node.item!.ariaExpanded !== 'true'); }
    #tabStop(node: Node) {
        const old = this.#current?.item ?? this.#banks[0]?.item;
        if (old) old.tabIndex = -1;
        node.item!.tabIndex = 0; this.#current = node;
    }
    #focus(node: Node) { this.#tabStop(node); node.item!.focus({ preventScroll: true }); node.item!.firstElementChild!.scrollIntoView({ block: 'nearest' }); }

    #key(e: KeyboardEvent) {
        const node = this.#of(e.target as HTMLElement);
        if (!node || e.ctrlKey || e.metaKey || e.altKey) return;
        const open = node.item!.ariaExpanded === 'true', items = () => [...this.#root.querySelectorAll('li')].filter(li => !li.parentElement!.closest('li[aria-expanded=false]'));
        const step = (n: number) => { const list = items(), to = this.#nodes.get(list[list.indexOf(node.item!) + n]); if (to) this.#focus(to); };
        switch (e.key) {
            case 'ArrowDown': step(1); break;
            case 'ArrowUp': step(-1); break;
            case 'ArrowRight': if (open) step(1); else this.#open(node, true); break;
            case 'ArrowLeft': if (open) this.#open(node, false); else if (node.parent) this.#focus(node.parent); break;
            case 'Home': this.#focus(this.#banks[0]); break;
            case 'End': { const to = this.#nodes.get(items().at(-1)!); if (to) this.#focus(to); break; }
            case 'Enter': case ' ': if (node.region) this.#pick(node.region); else this.#toggle(node); break;
            default: return;
        }
        e.preventDefault(); e.stopPropagation();
    }
}
