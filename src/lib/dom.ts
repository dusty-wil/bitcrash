/** `getElementById` that fails loudly: a missing element is a broken page, not a null to check everywhere. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`#${id} missing from index.html`);
    return el as T;
}

/** Restart a CSS animation that's driven by a class (remove, force reflow, re-add). */
export function retrigger(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
}
