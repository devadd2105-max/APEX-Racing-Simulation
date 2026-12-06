type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.style.cssText = String(v);
    else if (v !== false && v !== undefined && v !== null) el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}
export function select(options: [string, string][], value: string, onChange: (v: string) => void, label: string) {
  const el = h('select', { 'aria-label': label, onchange: () => onChange(el.value) }, options.map(([v, t]) => h('option', { value: v }, t)));
  el.value = value;
  return h('label', { class: 'field' }, h('span', {}, label), el);
}
export const button = (text: string, onclick: () => void, cls = '') => h('button', { class: cls, onclick, type: 'button' }, text);
