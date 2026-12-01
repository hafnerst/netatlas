/** What finds a control of a tool window again after its body is redrawn: its id, else its first data-* attribute and value. */
export function focusKey(e: HTMLElement): { attr: string; value: string } | null {
  if (e.id) return { attr: 'id', value: e.id };
  for (let i = 0; i < e.attributes.length; i++) {
    const a = e.attributes[i];
    if (a.name.indexOf('data-') === 0) return { attr: a.name, value: a.value };
  }
  return null;
}

export function findFocusKey(root: HTMLElement, k: { attr: string; value: string }): HTMLElement | null {
  const all = root.querySelectorAll(k.attr === 'id' ? '[id]' : `[${k.attr}]`);
  for (let i = 0; i < all.length; i++) if (all[i].getAttribute(k.attr) === k.value) return all[i] as HTMLElement;
  return null;
}
