// A very small DOM for the unit tests that render components with react-dom (0.1.7): elements, text nodes, attributes,
// classes, bubbling events, focus (document.activeElement) and the few selectors the components query with. Not a
// browser: only what react-dom 18 and the dialogs touch. install() puts window and document on globalThis; import
// react-dom only after it (react-dom looks for a DOM when it loads).

type Listener = { fn: (e: MiniEvent) => void; capture: boolean };

export class MiniEvent {
  target: MiniNode | null = null;
  currentTarget: MiniNode | null = null;
  defaultPrevented = false;
  propagationStopped = false;
  eventPhase = 0;
  timeStamp = Date.now();
  isTrusted = true;
  constructor(public type: string, public bubbles = true, init: Record<string, unknown> = {}) {
    Object.assign(this, init);
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
  stopImmediatePropagation() { this.propagationStopped = true; }
}

export class MiniNode {
  childNodes: MiniNode[] = [];
  parentNode: MiniNode | null = null;
  listeners = new Map<string, Listener[]>();
  constructor(public nodeType: number, public nodeName: string, public ownerDocument: MiniDocument | null) {}
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get parentElement(): MiniElement | null { return this.parentNode instanceof MiniElement ? this.parentNode : null; }
  get nextSibling(): MiniNode | null {
    const p = this.parentNode;
    return p ? p.childNodes[p.childNodes.indexOf(this) + 1] ?? null : null;
  }
  get textContent(): string { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(t: string) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (t) this.appendChild(this.doc().createTextNode(t));
  }
  doc(): MiniDocument { return (this.ownerDocument ?? this) as MiniDocument; }
  appendChild<T extends MiniNode>(n: T): T { return this.insertBefore(n, null); }
  insertBefore<T extends MiniNode>(n: T, ref: MiniNode | null): T {
    n.parentNode?.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild<T extends MiniNode>(n: T): T {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    // a focused element that leaves the document gives the focus back to the body, as in a browser
    const d = this.doc();
    if (d.focused && n.contains(d.focused)) d.focused = null;
    return n;
  }
  contains(n: MiniNode | null): boolean {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
  addEventListener(type: string, fn: (e: MiniEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : !!opts?.capture;
    const l = this.listeners.get(type) ?? [];
    l.push({ fn, capture });
    this.listeners.set(type, l);
  }
  removeEventListener(type: string, fn: (e: MiniEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : !!opts?.capture;
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn || l.capture !== capture));
  }
  /** capture from the window down, then bubble back up (the window is the document's parent here) */
  dispatchEvent(e: MiniEvent): boolean {
    e.target = this;
    const path: MiniNode[] = [];
    for (let x: MiniNode | null = this; x; x = x.parentNode ?? (x instanceof MiniDocument ? x.defaultView : null)) path.push(x);
    const run = (n: MiniNode, capture: boolean) => {
      e.currentTarget = n;
      for (const l of [...(n.listeners.get(e.type) ?? [])]) if (l.capture === capture) l.fn(e);
    };
    for (const n of [...path].reverse()) { if (e.propagationStopped) break; run(n, true); }
    for (const n of e.bubbles ? path : [this]) { if (e.propagationStopped) break; run(n, false); }
    e.currentTarget = null;
    return !e.defaultPrevented;
  }
}

export class MiniText extends MiniNode {
  constructor(public data: string, d: MiniDocument) { super(3, "#text", d); }
  get nodeValue() { return this.data; }
  set nodeValue(v: string) { this.data = v; }
  get textContent() { return this.data; }
  set textContent(v: string) { this.data = v; }
}

export class MiniElement extends MiniNode {
  get options() { return this.querySelectorAll("option"); }
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  style: Record<string, string> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  value = "";
  defaultValue = "";
  checked = false;
  defaultChecked = false;
  disabled = false;
  selectionStart = 0;
  selectionEnd = 0;
  scrollTop = 0;
  scrollLeft = 0;
  oninput: unknown = null;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  constructor(public tagName: string, d: MiniDocument) {
    super(1, tagName.toUpperCase(), d);
    const style = {} as MiniElement["style"];
    Object.defineProperty(style, "setProperty", { value: (k: string, v: string) => { style[k] = v; } });
    Object.defineProperty(style, "removeProperty", { value: (k: string) => { delete style[k]; } });
    this.style = style;
  }
  get localName() { return this.tagName.toLowerCase(); }
  get type() { return this.attributes.get("type") ?? (this.localName === "button" ? "submit" : "text"); }
  set type(v: string) { this.attributes.set("type", v); }
  get id() { return this.attributes.get("id") ?? ""; }
  get className() { return this.attributes.get("class") ?? ""; }
  set className(v: string) { this.attributes.set("class", v); }
  get classList() { const cls = this.className.split(/\s+/).filter(Boolean); return { contains: (c: string) => cls.includes(c) }; }
  get offsetParent() { return this.parentNode; }
  setAttribute(k: string, v: unknown) {
    this.attributes.set(k, String(v));
    if (k === "disabled") this.disabled = true;
  }
  getAttribute(k: string) { return this.attributes.get(k) ?? null; }
  hasAttribute(k: string) { return this.attributes.has(k); }
  removeAttribute(k: string) {
    this.attributes.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  setAttributeNS(_ns: string | null, k: string, v: unknown) { this.setAttribute(k, v); }
  removeAttributeNS(_ns: string | null, k: string) { this.removeAttribute(k); }
  focus() {
    const d = this.doc();
    if (!d.documentElement.contains(this) || this.disabled) return;
    const was = d.focused;
    if (was === this) return;
    d.focused = this;
    was?.dispatchEvent(new MiniEvent("focusout"));
    this.dispatchEvent(new MiniEvent("focusin"));
  }
  // old-IE hooks react-dom uses for its input polyfill: when another test file loaded react-dom before install(), it
  // found no DOM and listens for value changes this way (focusin, keyup) instead of the input event
  attachEvent() {}
  detachEvent() {}
  click() { this.dispatchEvent(new MiniEvent("click")); }
  blur() {
    const d = this.doc();
    if (d.focused === this) { d.focused = null; this.dispatchEvent(new MiniEvent("focusout")); }
  }
  matches(selector: string): boolean { return selector.split(",").some((s) => matchesOne(this, s.trim())); }
  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (n: MiniNode) => {
      for (const c of n.childNodes) if (c instanceof MiniElement) { if (c.matches(selector)) out.push(c); walk(c); }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): MiniElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}

/** one compound selector: tag, .class, #id, [attr], [attr='v'] and :not(...) of those */
function matchesOne(el: MiniElement, sel: string): boolean {
  const nots: string[] = [];
  sel = sel.replace(/:not\(([^)]*)\)/g, (_, inner: string) => { nots.push(inner); return ""; });
  if (nots.some((n) => matchesOne(el, n))) return false;
  if (sel.includes(":disabled") && !el.disabled) return false;
  sel = sel.replace(/:disabled/g, "");
  for (const m of sel.matchAll(/\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)) {
    const v = el.getAttribute(m[1]);
    if (v === null || (m[2] !== undefined && v !== m[2])) return false;
  }
  sel = sel.replace(/\[[^\]]*\]/g, "");
  const tag = sel.match(/^[a-zA-Z][\w-]*/)?.[0];
  if (tag && tag.toLowerCase() !== el.localName) return false;
  for (const m of sel.matchAll(/\.([\w-]+)/g)) if (!el.classList.contains(m[1])) return false;
  for (const m of sel.matchAll(/#([\w-]+)/g)) if (el.id !== m[1]) return false;
  return true;
}

export class MiniDocument extends MiniNode {
  documentElement: MiniElement;
  body: MiniElement;
  head: MiniElement;
  focused: MiniElement | null = null;
  defaultView: MiniWindow | null = null;
  oninput: unknown = null;
  constructor() {
    super(9, "#document", null);
    this.documentElement = new MiniElement("html", this);
    this.head = new MiniElement("head", this);
    this.body = new MiniElement("body", this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  get activeElement(): MiniElement { return this.focused ?? this.body; }
  createElement(tag: string) { return new MiniElement(tag, this); }
  createElementNS(_ns: string, tag: string) { return new MiniElement(tag, this); }
  createTextNode(t: string) { return new MiniText(t, this); }
  createComment(t: string) { const n = new MiniText(t, this); n.nodeType = 8; return n; }
  querySelectorAll(s: string) { return this.documentElement.matches(s) ? [this.documentElement, ...this.documentElement.querySelectorAll(s)] : this.documentElement.querySelectorAll(s); }
  querySelector(s: string) { return this.querySelectorAll(s)[0] ?? null; }
  getElementById(id: string) { return this.querySelector(`#${id}`); }
  getSelection() { return null; }
}

export class MiniWindow extends MiniNode {
  HTMLIFrameElement = class {};
  HTMLElement = MiniElement;
  Element = MiniElement;
  Node = MiniNode;
  event: MiniEvent | undefined = undefined;
  constructor(public document: MiniDocument) { super(0, "#window", null); }
  getComputedStyle() { return {}; }
  requestAnimationFrame(f: () => void) { return setTimeout(f, 0); }
  cancelAnimationFrame(id: ReturnType<typeof setTimeout>) { clearTimeout(id); }
}

/** puts a fresh window and document on globalThis (and tells React it runs under act) */
export function install(): MiniDocument {
  const doc = new MiniDocument();
  const win = new MiniWindow(doc);
  doc.defaultView = win;
  const g = globalThis as Record<string, unknown>;
  Object.assign(g, {
    window: win, document: doc, HTMLElement: MiniElement, Element: MiniElement, Node: MiniNode, HTMLIFrameElement: win.HTMLIFrameElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
  });
  return doc;
}

/** what a user's typing does to a field: the new value, then the input event React's onChange listens to (and the
 * keyup its polyfill listens to, see attachEvent) */
export function type(el: MiniElement, text: string) {
  el.value = text;
  el.dispatchEvent(new MiniEvent("input"));
  el.dispatchEvent(new MiniEvent("keyup"));
}
