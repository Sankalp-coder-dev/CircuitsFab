import { compute, pathD } from './route.ts';
import { getComponentPins } from './catalog.ts';
import { EXTRA, chipSvg, extentOf, extraSvg } from './moreParts.ts';
import type { CircuitComponent, CustomChipDefinition, Wire } from './types.ts';

const INK = '#1F2328';
const S = `stroke="${INK}" stroke-width="3"`;
const lead = (r: number) => `<path d="M-56 0H-${r}M${r} 0H56" ${S}/>`;
const t = (s: string, y = 6, f = INK, n = 16) => `<text y="${y}" text-anchor="middle" font-size="${n}" font-weight="700" fill="${f}">${s}</text>`;
const gate = (d: string, bub: boolean, one = false) => `<path d="${one ? 'M-56 0H-24' : 'M-56 -28H-24M-56 28H-24'}M28 0H56" ${S}/><path d="${d}" fill="#EFF6FF" ${S}/>${bub ? `<circle cx="33" r="5" fill="#fff" ${S}/>` : ''}`;
const AND = 'M-28 -36H-4A36 36 0 0 1 -4 36H-28Z', OR = 'M-32 -36C6 -36 20 -18 28 0C20 18 6 36 -32 36C-18 14 -18 -14 -32 -36Z';
const tran = (n: string) => `<path d="M-56 0H-12M28 -56V-26L-10 -10M28 56V26L-10 10" ${S} fill="none"/><circle cx="6" r="32" fill="#FFF7ED" ${S}/><path d="M-12 -18V18M-12 -8L28 -26M-12 8L28 26" ${S}/>${t(n, 52, INK, 12)}`;

/** Small drawings of the original parts, used in pictures of whole circuits. */
export function partSvg(type: string, c: CircuitComponent | null): string {
  if (EXTRA[type]) return extraSvg(type, c);
  const glow = !!c && !c.blown && c.branchCurrent > 0.001;
  switch (type) {
    case 'R': return `${lead(26)}<rect x="-27" y="-11" width="54" height="22" rx="6" fill="#E6C280" ${S}/><path d="M-14 -10V10M-2 -10V10M10 -10V10" stroke="#7C3F00" stroke-width="5"/>`;
    case 'C': return `<path d="M-56 0H-7M7 0H56M-7 -20V20M7 -20V20" stroke="${INK}" stroke-width="4"/>`;
    case 'L': return `<path d="M-56 0H-32a8 8 0 0 1 16 0a8 8 0 0 1 16 0a8 8 0 0 1 16 0a8 8 0 0 1 16 0H56" fill="none" stroke="#B45309" stroke-width="4"/>`;
    case 'SW': return `<path d="M-56 0H-22L${c?.switchClosed === false ? '16 -22' : '22 0'}M22 0H56" ${S} fill="none"/><circle cx="-22" r="5" fill="#fff" ${S}/><circle cx="22" r="5" fill="#fff" ${S}/>`;
    case 'VDC': return `<path d="M0 -56V-34M0 34V56" ${S}/><rect x="-20" y="-34" width="40" height="68" rx="5" fill="#DC2626" ${S}/>${t(`${c?.value ?? 5}V`, 6, '#fff')}`;
    case 'VAC': return `<path d="M0 -56V-26M0 26V56" ${S}/><circle r="27" fill="#DBEAFE" ${S}/><path d="M-16 0Q-8 -18 0 0T16 0" fill="none" stroke="#1D4ED8" stroke-width="3.4"/>`;
    case 'GND': return `<path d="M0 -28V-4M-20 -4H20M-12 5H12M-5 14H5" ${S}/>`;
    case 'LED': case 'DIODE': case 'ZENER': return `${lead(16)}${glow && type === 'LED' ? '<circle r="36" fill="#F87171" opacity=".4"/>' : ''}<path d="M-16 -18V18L15 0ZM15 -18V18" fill="${type === 'LED' ? '#EF4444' : '#CBD5E1'}" ${S}/>`;
    case 'POT': return `<path d="M-56 -28H-22V-20M-56 28H-22V20M56 0H-8" ${S} fill="none"/><rect x="-32" y="-22" width="20" height="44" rx="4" fill="#93C5FD" ${S}/>`;
    case 'FUSE': return `${lead(28)}<rect x="-28" y="-10" width="56" height="20" rx="9" fill="#F3F4F6" ${S}/><path d="M-28 0Q0 -9 28 0" ${S} fill="none"/>`;
    case 'BUZZER': return `${lead(24)}<circle r="25" fill="#24292F" ${S}/><circle r="6" fill="#9CA3AF"/>`;
    case 'NPN': case 'PNP': return tran(type);
    case 'NMOS': return tran('MOS');
    case 'OPAMP': return `<path d="M-56 -28H-30M-56 28H-30M34 0H56" ${S}/><path d="M-32 -44V44L38 0Z" fill="#E0E7FF" ${S}/>`;
    case 'LOGIC_IN': return `<path d="M26 0H56" ${S}/><rect x="-26" y="-22" width="52" height="44" rx="8" fill="${c?.switchClosed === false ? '#E5E7EB' : '#86EFAC'}" ${S}/>${t(c?.switchClosed === false ? '0' : '1', 8, INK, 22)}`;
    case 'CLK': return `<path d="M26 0H56" ${S}/><rect x="-26" y="-22" width="52" height="44" rx="8" fill="#FDE68A" ${S}/><path d="M-17 9H-8V-9H2V9H11V-9H18" fill="none" ${S}/>`;
    case 'AND': case 'NAND': return gate(AND, type === 'NAND');
    case 'OR': case 'NOR': case 'XOR': return gate(OR, type === 'NOR');
    case 'NOT': return gate('M-24 -24V24L24 0Z', true, true);
    case 'FPGA': case 'ARDUINO': case 'IC555': case 'SEG7': case 'COUNTER4': case 'SHIFT4': case 'DFF': case 'SR_LATCH': {
      const pins = getComponentPins({ type } as CircuitComponent, []);
      if (type === 'SEG7') return `<rect x="-62" y="-72" width="124" height="144" rx="8" fill="#0F172A" ${S}/>${t((c?.state?.hexVal ?? 8).toString(16).toUpperCase(), 30, '#F87171', 84)}`;
      if (type === 'ARDUINO') return `<rect x="-98" y="-76" width="196" height="152" rx="9" fill="#0E7C86" ${S}/><rect x="-40" y="-14" width="80" height="28" fill="#1F2328"/><rect x="-104" y="-66" width="34" height="30" fill="#CBD5E1" ${S}/>${t('ARDUINO', 50, '#fff', 20)}`;
      return chipSvg(pins, type === 'IC555' ? '555' : type, c);
    }
    default: return `<rect x="-58" y="-48" width="116" height="96" rx="6" fill="#24292F" ${S}/>${t(c?.label ?? type, 6, '#fff')}`;
  }
}
/** bounding box in px of a set of parts */
export function boundsOf(cs: CircuitComponent[], chips: CustomChipDefinition[] = []) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cs) {
    const e = extentOf(getComponentPins(c, chips));
    const turned = c.rotation % 180 !== 0;
    const w = turned ? { l: -Math.max(-e.t, e.b), r: Math.max(-e.t, e.b), t: -Math.max(-e.l, e.r), b: Math.max(-e.l, e.r) } : e;
    x0 = Math.min(x0, c.x * 28 + w.l); x1 = Math.max(x1, c.x * 28 + w.r);
    y0 = Math.min(y0, c.y * 28 + w.t); y1 = Math.max(y1, c.y * 28 + w.b);
  }
  return { x0, y0, x1, y1 };
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A picture of a circuit as an SVG string. */
export function thumbSvg(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[] = []): string {
  if (!cs.length) return '';
  const b = boundsOf(cs, chips);
  const pad = 26;
  const routes = compute(cs, ws, chips);
  const colours = ['#DC2626', '#2563EB', '#EA9A00', '#16A34A', '#7C3AED', '#0D9488'];
  const wires = ws.map((w, i) => {
    const r = routes.get(w.id), d = r && pathD(r);
    return d ? `<path d="${d}" fill="none" stroke="${colours[i % 6]}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  }).join('');
  const parts = cs.map((c) => `<g transform="translate(${c.x * 28} ${c.y * 28}) rotate(${Number(c.rotation) || 0})">${partSvg(c.type, c.type === 'CUSTOM_IC' ? { ...c, label: esc(c.label) } : c)}</g>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x0 - pad} ${b.y0 - pad} ${b.x1 - b.x0 + pad * 2} ${b.y1 - b.y0 + pad * 2}" preserveAspectRatio="xMidYMid meet" font-family="Lexend,sans-serif" aria-hidden="true">${wires}${parts}</svg>`;
}
