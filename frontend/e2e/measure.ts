// 게슈탈트 체크리스트 "재는 법"을 브라우저 안에서 잰다. F5 미리보기 common.js measure()를 옮겼다.
// page.evaluate(measureScreen)로 부른다. 바깥 변수를 쓰지 않는다(직렬화되어 브라우저에서 돈다).
export interface Measurement {
  width: number;
  overflowX: boolean;
  filledButtons: number;
  filledLabels: string[];
  primaryBottom: number | null;
  textContrastMin: number;
  contrastFails: string[];
  interactive: number;
  under44: string[];
  groupInsideMaxPx: number;
  groupBetweenMinPx: number | null;
  statusChips: number;
  statusChipsWithoutText: number;
  documentHeight: number;
}

export function measureScreen(): Measurement {
  type RGBA = { r: number; g: number; b: number; a: number };
  const parse = (c: string): RGBA | null => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m || m[1] === undefined) return null;
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { r: p[0] ?? 0, g: p[1] ?? 0, b: p[2] ?? 0, a: p.length > 3 ? (p[3] ?? 1) : 1 };
  };
  const lum = ({ r, g, b }: RGBA): number => {
    const f = (v: number): number => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a: RGBA, b: RGBA): number => {
    const x = lum(a);
    const y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const bgOf = (el: Element): RGBA => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('details:not([open]) > :not(summary)') && !el.closest('.sr-only');
  };

  const app = document.querySelector('[data-app]');
  if (!app) throw new Error('no [data-app]');
  const all = [...app.querySelectorAll('*')].filter(visible);

  const textEls = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim()));
  let minRatio = 99;
  const fails: string[] = [];
  for (const el of textEls) {
    const cs = getComputedStyle(el);
    const fg = parse(cs.color);
    if (!fg) continue;
    const r = ratio(fg, bgOf(el));
    const size = parseFloat(cs.fontSize);
    const bold = parseInt(cs.fontWeight, 10) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (r < minRatio) minRatio = r;
    if (r < need) fails.push(`${(el.textContent ?? '').trim().slice(0, 30)} ${r.toFixed(2)}`);
  }

  const inter = all.filter((el) => el.matches('a[href], button, input:not([type=hidden]), select, summary, textarea'));
  const filled = inter.filter((el) => {
    const c = parse(getComputedStyle(el).backgroundColor);
    return c !== null && c.a > 0.5 && lum(c) < 0.25;
  });
  const small44 = inter.filter((el) => el.getBoundingClientRect().height < 44);
  const primary = filled[0];
  const primaryBottom = primary ? Math.round(primary.getBoundingClientRect().bottom + scrollY) : null;

  let inMax = 0;
  let betweenMin = 9999;
  const groups = [...app.querySelectorAll('[data-group]')].filter(visible);
  for (const g of groups) {
    const kids = [...g.children].filter(visible);
    for (let i = 1; i < kids.length; i++) {
      const prev = kids[i - 1];
      const cur = kids[i];
      if (!prev || !cur) continue;
      const gap = cur.getBoundingClientRect().top - prev.getBoundingClientRect().bottom;
      if (gap > 0 && gap > inMax) inMax = gap;
    }
    const next = g.nextElementSibling;
    if (next && next.hasAttribute('data-group') && visible(next)) {
      const a = g.getBoundingClientRect();
      const b = next.getBoundingClientRect();
      const gap = b.top >= a.bottom - 1 ? b.top - a.bottom : b.left - a.right;
      if (gap >= 0 && gap < betweenMin) betweenMin = gap;
    }
  }

  const chips = [...app.querySelectorAll('.chip')].filter(visible);
  const chipsNoText = chips.filter((c) => !(c.textContent ?? '').replace(/[○◌✓!]/g, '').trim());
  return {
    width: innerWidth,
    overflowX: document.documentElement.scrollWidth > innerWidth,
    filledButtons: filled.length,
    filledLabels: filled.map((e) => (e.textContent ?? '').trim().slice(0, 24)),
    primaryBottom,
    textContrastMin: +minRatio.toFixed(2),
    contrastFails: fails,
    interactive: inter.length,
    under44: small44.map((e) => `${(e.textContent ?? e.tagName).trim().slice(0, 20)} ${Math.round(e.getBoundingClientRect().height)}`),
    groupInsideMaxPx: Math.round(inMax),
    groupBetweenMinPx: betweenMin === 9999 ? null : Math.round(betweenMin),
    statusChips: chips.length,
    statusChipsWithoutText: chipsNoText.length,
    documentHeight: document.documentElement.scrollHeight,
  };
}
