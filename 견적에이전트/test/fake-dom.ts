// 가짜 브라우저 도우미: 화면 시험(quote-pages, cart-page)이 같이 써요. 시험 파일이 아니라서 npm test에 잡히지 않아요.
export const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
export const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };

// ── 가짜 브라우저 ────────────────────────────────────────────

export function fakeDom() {
  const els = new Map<string, any>();
  const mk = (tag = 'div'): any => {
    const e: any = {
      nodeType: 1, tagName: String(tag).toUpperCase(), children: [], style: {}, hidden: false, textContent: '', value: '',
      className: '', disabled: false, listeners: {} as Record<string, any[]>, attrs: {} as Record<string, string>,
      addEventListener(t: string, f: any) { (e.listeners[t] ??= []).push(f); },
      append(...n: any[]) { e.children.push(...n); },
      replaceChildren(...n: any[]) { e.children = n; },
      setAttribute(k: string, v: string) { e.attrs[k] = v; },
      removeAttribute(k: string) { delete e.attrs[k]; },
      getAttribute(k: string) { return k in e.attrs ? e.attrs[k] : null; },
      querySelectorAll: () => [], focus() {}, remove() {},
    };
    return e;
  };
  const document = {
    getElementById(id: string) { if (!els.has(id)) els.set(id, mk()); return els.get(id); },
    createElement: mk,
    createTextNode: (t: string) => ({ nodeType: 3, textContent: t }),
    body: mk('body'),
  };
  return { document, els };
}

export const textOf = (n: any): string => (n.nodeType === 3 ? n.textContent : (n.children ?? []).map(textOf).join(''));
export function findAll(root: any, pred: (e: any) => boolean, out: any[] = []) {
  if (root.nodeType === 1 && pred(root)) out.push(root);
  for (const c of root.children ?? []) findAll(c, pred, out);
  return out;
}
export const button = (root: any, label: string) => findAll(root, e => e.tagName === 'BUTTON' && textOf(e) === label)[0];
export const click = (el: any) => el.listeners.click[0]({ preventDefault() {} });

