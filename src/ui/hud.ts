/**
 * HUD kit: icon buttons, segmented controls, switches, tooltips with keyboard
 * hints, collapsible sections, the "?" shortcut overlay, auto-dim when idle, and "hide HUD" with a way back.
 * Pure DOM, no dependencies; the page keeps owning all behaviour (callbacks are passed in).
 */
import { icon, type IconName } from './icons';
import { prefs } from './prefs';

export interface BtnOpts {
  icon?: IconName;
  /** Visible text (omit for an icon-only button). */
  text?: string;
  /** Accessible name + tooltip. */
  label: string;
  /** Keyboard hint shown in the tooltip, e.g. "Space" or "Shift+C". */
  key?: string;
  cls?: string;
  id?: string;
  onClick?: (e: MouseEvent) => void;
}

/** Fill a button/anchor with an icon (+ optional text) and tooltip metadata. */
export function paintBtn(el: HTMLElement, o: Pick<BtnOpts, 'icon' | 'text' | 'label' | 'key'>) {
  el.innerHTML = (o.icon ? icon(o.icon) : '') + (o.text ? `<span class="ui-txt">${o.text}</span>` : '');
  el.setAttribute('aria-label', o.label);
  el.dataset.tip = o.label;
  if (o.key) el.dataset.key = o.key; else delete el.dataset.key;
}

export function iconBtn(o: BtnOpts): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `ui-btn${o.text ? ' has-txt' : ''}${o.cls ? ' ' + o.cls : ''}`;
  if (o.id) b.id = o.id;
  paintBtn(b, o);
  if (o.onClick) b.addEventListener('click', o.onClick);
  return b;
}

/** Last glyph + label painted by setBtnIcon, so per-frame HUD refreshes do not rebuild the SVG every frame. */
const iconPainted = new WeakMap<HTMLElement, string>();

/** Swap just the glyph of an icon button (play <-> pause), keeping text and tooltip. No-op when unchanged. */
export function setBtnIcon(b: HTMLElement, name: IconName, label?: string) {
  const lab = label ?? b.dataset.tip ?? '';
  const sig = `${name}\u0000${lab}`;
  if (iconPainted.get(b) === sig) return;
  const txt = b.querySelector('.ui-txt')?.textContent ?? '';
  paintBtn(b, { icon: name, text: txt || undefined, label: lab, key: b.dataset.key });
  iconPainted.set(b, sig);
}

/** Toggle the "on" state; touches the DOM only when the state changes (cheap to call every frame). */
export function setOn(b: Element | null | undefined, on: boolean) {
  if (!b) return;
  if (b.classList.contains('on') !== on) b.classList.toggle('on', on);
  const attr = b.getAttribute('role') === 'switch' ? 'aria-checked' : b.tagName === 'BUTTON' ? 'aria-pressed' : null;
  if (attr && b.getAttribute(attr) !== String(on)) b.setAttribute(attr, String(on));
}

/** Write textContent only when it changed (a same-value write still invalidates layout in most engines). */
export function setText(el: Element | null | undefined, s: string) {
  if (el && el.textContent !== s) el.textContent = s;
}

/** Write one inline style property only when it changed. */
export function setStyle(el: HTMLElement | null | undefined, prop: 'left' | 'top' | 'width' | 'maxWidth' | 'display', v: string) {
  if (el && el.style[prop] !== v) el.style[prop] = v;
}

/** Turn `<el data-icon="play">` placeholders into inline SVG; `data-tip` / `data-key` are left for the tooltip. */
export function hydrateIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    const name = el.dataset.icon as IconName;
    const size = Number(el.dataset.iconSize ?? 18);
    el.insertAdjacentHTML('afterbegin', icon(name, size));
    if (el.dataset.tip && !el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', el.dataset.tip);
  });
}

export interface SegItem { id: string; text?: string; icon?: IconName; tip: string; key?: string; cls?: string }

/** A row of mutually exclusive buttons; the caller flips active state with `setActive`. */
export function segmented(host: HTMLElement, items: SegItem[], onPick: (id: string) => void) {
  const btns = new Map<string, HTMLButtonElement>();
  host.classList.add('ui-seg');
  host.setAttribute('role', 'group');
  for (const it of items) {
    const b = iconBtn({ icon: it.icon, text: it.text, label: it.tip, key: it.key, cls: `seg ${it.cls ?? ''}`, onClick: () => onPick(it.id) });
    host.appendChild(b);
    btns.set(it.id, b);
  }
  return {
    btns,
    setActive(id: string | null) { btns.forEach((b, k) => setOn(b, k === id)); },
  };
}

// ---------------------------------------------------------------------------------------------- tooltips
export function initTooltips() {
  if (document.getElementById('uiTip')) return;
  const tip = document.createElement('div');
  tip.id = 'uiTip';
  tip.className = 'ui-tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  let timer = 0;
  let cur: HTMLElement | null = null;
  const hide = () => { window.clearTimeout(timer); tip.classList.remove('show'); cur = null; };
  const show = (el: HTMLElement) => {
    cur = el;
    const key = el.dataset.key;
    tip.innerHTML = `<span>${el.dataset.tip}</span>${key ? `<kbd>${key}</kbd>` : ''}`;
    tip.classList.add('show');
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.left + r.width / 2 - tw / 2;
    x = Math.max(8, Math.min(window.innerWidth - tw - 8, x));
    const below = r.top < window.innerHeight / 2;
    const y = below ? r.bottom + 8 : r.top - th - 8;
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(8, y))}px)`;
  };
  const target = (e: Event) => (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
  document.addEventListener('pointerover', (e) => {
    if ((e as PointerEvent).pointerType === 'touch') return;
    const el = target(e);
    if (!el || el === cur) return;
    hide();
    timer = window.setTimeout(() => show(el), 320);
  });
  document.addEventListener('pointerout', (e) => { const el = target(e); if (el && !el.contains(e.relatedTarget as Node)) hide(); });
  document.addEventListener('pointerdown', hide);
  document.addEventListener('keydown', hide);
  // After a mouse/touch click give focus back to the page so Space / shortcut keys keep meaning "play" etc.
  document.addEventListener('click', (e) => {
    if (e.detail > 0) ((e.target as Element | null)?.closest?.('.ui-btn, .ui-switch') as HTMLElement | null)?.blur();
  });
  document.addEventListener('focusin', (e) => { const el = target(e); if (el && (e.target as HTMLElement).matches(':focus-visible')) show(el); });
  document.addEventListener('focusout', hide);
}

// ---------------------------------------------------------------------------------------------- collapsibles
/** `<section class="ui-sec" data-sec="render"><button class="ui-sec-h">..</button><div class="ui-sec-b">..</div></section>`. */
export function initSections(root: ParentNode, ns: string) {
  root.querySelectorAll<HTMLElement>('.ui-sec').forEach((sec) => {
    const id = `${ns}.sec.${sec.dataset.sec}`;
    const head = sec.querySelector<HTMLElement>('.ui-sec-h');
    if (!head) return;
    head.insertAdjacentHTML('beforeend', `<span class="chev">${icon('chevron-down', 14)}</span>`);
    const apply = (collapsed: boolean) => { sec.classList.toggle('collapsed', collapsed); head.setAttribute('aria-expanded', String(!collapsed)); };
    apply(prefs.get<boolean>(id, sec.dataset.collapsed === '1'));
    head.addEventListener('click', () => { const c = !sec.classList.contains('collapsed'); apply(c); prefs.set(id, c); });
  });
}

/** Put every collapsible section back to its authored default and forget the saved choice. */
export function resetSections(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('.ui-sec').forEach((sec) => {
    const collapsed = sec.dataset.collapsed === '1';
    sec.classList.toggle('collapsed', collapsed);
    sec.querySelector('.ui-sec-h')?.setAttribute('aria-expanded', String(!collapsed));
  });
}

// ---------------------------------------------------------------------------------------------- help overlay
export interface HelpRow { keys: string[]; text: string }
export interface HelpSection { title: string; rows: HelpRow[] }

export function initHelp(sections: HelpSection[], opts: { title: string; footnote?: string }) {
  const wrap = document.createElement('div');
  wrap.id = 'uiHelp';
  wrap.className = 'ui-help';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', opts.title);
  wrap.innerHTML = `<div class="ui-help-card" tabindex="-1">
    <div class="ui-help-head"><span>${opts.title}</span><button type="button" class="ui-btn" data-help-close aria-label="Close" data-tip="Close" data-key="Esc">${icon('x')}</button></div>
    <div class="ui-help-grid">${sections.map((s) => `<div class="ui-help-sec"><h4>${s.title}</h4>${s.rows.map((r) =>
      `<div class="ui-help-row"><span class="k">${r.keys.map((k) => `<kbd>${k}</kbd>`).join('')}</span><span>${r.text}</span></div>`).join('')}</div>`).join('')}</div>
    ${opts.footnote ? `<div class="ui-help-foot">${opts.footnote}</div>` : ''}</div>`;
  document.body.appendChild(wrap);
  const card = wrap.querySelector<HTMLElement>('.ui-help-card')!;
  let prevFocus: HTMLElement | null = null;
  const api = {
    isOpen: () => wrap.classList.contains('open'),
    open() { prevFocus = document.activeElement as HTMLElement | null; wrap.classList.add('open'); card.focus(); },
    close() { wrap.classList.remove('open'); prevFocus?.focus?.(); },
    toggle() { api.isOpen() ? api.close() : api.open(); },
  };
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) api.close(); });
  wrap.querySelector('[data-help-close]')!.addEventListener('click', () => api.close());
  return api;
}

// ---------------------------------------------------------------------------------------------- idle dim
/**
 * Fade the HUD (`.dimmable`) after `ms` without pointer/touch/wheel or non-movement key activity.
 * `hold()` can veto dimming (open panel, hovered HUD, ...). `?nodim` and the Interface switch turn it off.
 */
export function initIdleDim(opts: { ms?: number; hold?: () => boolean } = {}) {
  const ms = opts.ms ?? 4500;
  let timer = 0;
  let enabled = prefs.get<boolean>('autoDim', true) && !new URLSearchParams(location.search).has('nodim');
  const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
  const wake = () => {
    document.body.classList.remove('ui-idle');
    window.clearTimeout(timer);
    if (enabled) timer = window.setTimeout(sleep, ms);
  };
  const sleep = () => {
    if (!enabled) return;
    if (opts.hold?.()) { timer = window.setTimeout(sleep, 1200); return; }
    document.body.classList.add('ui-idle');
  };
  const ev = ['pointermove', 'pointerdown', 'touchstart', 'wheel'] as const;
  ev.forEach((n) => window.addEventListener(n, wake, { passive: true }));
  window.addEventListener('keydown', (e) => { if (!MOVE_KEYS.has(e.key.toLowerCase())) wake(); });
  wake();
  return {
    isEnabled: () => enabled,
    setEnabled(v: boolean) { enabled = v; prefs.set('autoDim', v); wake(); },
    wake,
  };
}

// ---------------------------------------------------------------------------------------------- hide HUD
/**
 * User-toggled "hide HUD" (H or the eye button). `?clean` (used by capture tools) stays an absolute, button-less hide.
 * While hidden a faint eye icon fades in on pointer movement so there is always a way back.
 */
export function initHideHud() {
  const btn = iconBtn({ icon: 'eye', label: 'Show interface', key: 'H', cls: 'ui-restore ui-restore-hud' });
  document.body.appendChild(btn);
  let fade = 0;
  const poke = () => {
    if (!document.body.classList.contains('ui-hidden')) return;
    btn.classList.add('show');
    window.clearTimeout(fade);
    fade = window.setTimeout(() => btn.classList.remove('show'), 2600);
  };
  const set = (hidden: boolean) => {
    const body = document.body;
    if (!hidden && body.classList.contains('clean')) body.classList.remove('clean');
    body.classList.toggle('ui-hidden', hidden);
    btn.classList.remove('show');
    if (hidden) poke();
  };
  btn.addEventListener('click', () => set(false));
  ['pointermove', 'pointerdown', 'touchstart'].forEach((n) => window.addEventListener(n, poke, { passive: true }));
  return {
    isHidden: () => document.body.classList.contains('ui-hidden') || document.body.classList.contains('clean'),
    toggle() { set(!(document.body.classList.contains('ui-hidden') || document.body.classList.contains('clean'))); },
    set,
  };
}

/** True while the pointer is over (or focus is inside) any HUD surface, so auto-dim should wait. */
export function hudIsHot(): boolean {
  return !!document.querySelector('.ui-bar:hover, .ui-panel:hover, .card:hover, .ui-bar:focus-within, .ui-panel:focus-within');
}
