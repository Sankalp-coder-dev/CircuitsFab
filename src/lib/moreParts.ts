import type { CatalogItem, CircuitComponent, PinDef } from './types.ts';

/**
 * Extended parts library.
 * Every part is described by data: its pins, its limits, how it behaves electrically
 * (built from engine primitives, a logic function, or both) and how it is drawn.
 */
export interface Prim {
  t: string; // engine primitive
  p: { [pin: string]: string | undefined }; // primitive pin -> part pin, internal node name, or '0' for ground
  v: number;
  v2?: number;
  on?: boolean;
}
type St = Record<string, number>;
export interface ExtraPart {
  item: CatalogItem;
  group: string;
  click?: boolean; // clicking on the board toggles it
  offAtStart?: boolean;
  source?: boolean; // has POS / NEG and never burns out
  theta?: number; // degrees C per watt
  prefix: string;
  prims?: (c: CircuitComponent, t: number) => Prim[];
  logic?: {
    in: string[];
    out: string[];
    f: (b: number[], s: St, c: CircuitComponent) => number[];
    clock?: (b: number[], prev: number[], s: St, c: CircuitComponent) => void;
    analog?: boolean; // outputs are volts rather than bits
    oe?: (b: number[]) => boolean;
  };
  measure?: (v: Record<string, number>, c: CircuitComponent) => { v: number; i: number };
  post?: (c: CircuitComponent, dt: number) => void;
  draw?: (c: CircuitComponent | null) => string;
  box?: [number, number]; // half width, half height of a chip body, in px
  read?: (c: CircuitComponent) => string; // live readout under the part
}

const pin = (id: string, dx: number, dy: number, label = id, description = label): PinDef => ({ id, label, dx, dy, description });
const H2 = (a = 'Terminal A', b = 'Terminal B') => [pin('A', -2, 0, 'A', a), pin('B', 2, 0, 'B', b)];
const AK = () => [pin('A', -2, 0, 'A', 'Anode (+)'), pin('K', 2, 0, 'K', 'Cathode (−)')];
const PN = () => [pin('POS', 0, -2, '+', 'Positive (+)'), pin('NEG', 0, 2, '−', 'Negative (−)')];
/** chip pins: left and right columns, spaced one grid unit, centred */
function chipPins(left: string[], right: string[], dx = 3): PinDef[] {
  const col = (names: string[], x: number) => {
    const off = Math.floor((names.length - 1) / 2);
    const even = names.length === 2;
    return names.map((n, i) => {
      const [id, d] = n.split('|');
      return pin(id, x, even ? (i ? 1 : -1) : i - off, id, d ?? id);
    });
  };
  return [...col(left, -dx), ...col(right, dx)];
}

export const EXTRA: Record<string, ExtraPart> = {};
export const EXTRA_ITEMS: CatalogItem[] = [];

interface Opt extends Omit<ExtraPart, 'item' | 'group' | 'prefix'> {
  prefix?: string;
  unit?: string;
  val?: [number, number, number, number]; // default, min, max, step
  log?: boolean;
  p2?: [string, number, number, number, number];
  w?: number;
  a?: number;
  vmax?: number;
}
function part(type: string, group: string, label: string, title: string, tip: string, pins: PinDef[], o: Opt): void {
  const [d, mn, mx, st] = o.val ?? [5, 5, 5, 1];
  const item: CatalogItem = {
    type,
    label,
    shortUnit: o.unit ?? '',
    category: group === 'Logic' ? 'digital' : group === 'Chips' ? 'chips' : 'analog',
    defaultValue: d,
    minVal: mn,
    maxVal: mx,
    stepVal: st,
    logScale: o.log,
    maxPowerW: o.w ?? 0.5,
    maxCurrentA: o.a,
    maxVoltageV: o.vmax ?? 40,
    tooltipTitle: title,
    tooltipPhysics: tip,
    pins,
  };
  if (o.p2) {
    item.param2Label = o.p2[0];
    item.defaultParam2 = o.p2[1];
    item.minParam2 = o.p2[2];
    item.maxParam2 = o.p2[3];
    item.stepParam2 = o.p2[4];
  }
  EXTRA[type] = { ...o, item, group, prefix: o.prefix ?? type.slice(0, 4) };
  EXTRA_ITEMS.push(item);
}

// ---------- drawing helpers (28 px per grid unit) ----------
const INK = '#1F2328';
const lead2 = (r = 26) => `<path d="M-56 0H-${r}M${r} 0H56" stroke="${INK}" stroke-width="3" fill="none"/>`;
const S = `stroke="${INK}" stroke-width="2.6"`;
const txt = (s: string, y = 5, size = 13, fill = INK) =>
  `<text x="0" y="${y}" text-anchor="middle" font-size="${size}" font-weight="700" fill="${fill}">${s}</text>`;
const rvar = (body: string, mark: string) => `${lead2(24)}<rect x="-24" y="-12" width="48" height="24" rx="5" fill="${body}" ${S}/>${mark}`;
const ac = (c: CircuitComponent | null) => Math.abs(c?.branchCurrent ?? 0);
const alive = (c: CircuitComponent | null) => !!c && !c.blown;

// ---------- two-terminal building blocks ----------
type N = (c: CircuitComponent) => number;
const res = (r: N): Pick<ExtraPart, 'prims' | 'measure'> => ({
  prims: (c) => [{ t: 'R', p: { A: 'A', B: 'B' }, v: r(c) }],
  measure: (v, c) => ({ v: v.A - v.B, i: (v.A - v.B) / r(c) }),
});
const batt = (emf: N, rInt: N): Pick<ExtraPart, 'prims' | 'measure' | 'source'> => ({
  source: true,
  prims: (c) => [{ t: 'VSRC', p: { P: 'POS', N: 'NEG' }, v: emf(c), v2: rInt(c) }],
  measure: (v, c) => ({ v: v.POS - v.NEG, i: (emf(c) - (v.POS - v.NEG)) / rInt(c) }),
});
const ledDraw = (col: string) => (c: CircuitComponent | null) => {
  const g = alive(c) ? Math.min(1, ac(c) / 0.012) : 0;
  return `${lead2(16)}${g > 0.03 ? `<circle r="${26 + 12 * g}" fill="${col}" opacity="${0.15 + 0.3 * g}"/>` : ''}<path d="M-16 -17V17L15 0Z" fill="${col}" fill-opacity="${0.45 + 0.55 * g}" ${S}/><path d="M15 -17V17" ${S}/><path d="M4 -21l8 -9m-3 0h4v4M14 -17l8 -9m-3 0h4v4" stroke="${INK}" stroke-width="1.8" fill="none"/>`;
};
const diodeM = (vf: N) => ({
  prims: (c: CircuitComponent): Prim[] => [{ t: 'DV', p: { A: 'A', K: 'K' }, v: vf(c) }],
  measure: (v: Record<string, number>, c: CircuitComponent) => ({ v: v.A - v.K, i: c.state?.iDV ?? 0 }),
});

// =================== POWER ===================
const cell = (w: number, label: string, col: string) =>
  `<path d="M0 -56V-34M0 34V56" ${S}/><rect x="${-w}" y="-34" width="${w * 2}" height="68" rx="5" fill="${col}" ${S}/><rect x="-8" y="-40" width="16" height="7" rx="2" fill="#D4AF37" ${S}/>${txt(label, 5, 14, '#fff')}${txt('+', -17, 15, '#fff')}${txt('−', 27, 15, '#fff')}`;
part('BATT9', 'Power', '9V Battery', '9V block battery', 'Real 9V battery with about 1.5Ω hiding inside, so its voltage sags when you ask for a lot of current.', PN(), {
  prefix: 'BT', unit: 'V', val: [9, 6, 9.6, 0.1], ...batt((c) => c.value, () => 1.5), draw: () => cell(22, '9V', '#24292F'),
});
part('AA', 'Power', 'AA Pack', 'AA battery pack', 'A stack of 1.5V AA cells in series. The slider sets how many cells.', PN(), {
  prefix: 'BT', unit: ' cells', val: [2, 1, 8, 1], ...batt((c) => 1.5 * c.value, (c) => 0.15 * c.value), draw: (c) => cell(25, `${c?.value ?? 2}×AA`.replace('×', 'x'), '#B45309'),
});
part('COIN', 'Power', 'Coin Cell', 'CR2032 coin cell', '3V coin cell. About 15Ω inside, which is why throwies can run an LED with no resistor.', PN(), {
  prefix: 'BT', unit: 'V', val: [3, 2, 3.3, 0.1], ...batt((c) => c.value, () => 15),
  draw: () => `<path d="M0 -56V-24M0 24V56" ${S}/><circle r="25" fill="#C9D1D9" ${S}/><circle r="18" fill="none" stroke="#8C959F" stroke-width="1.6"/>${txt('3V', 5, 14)}`,
});
const isun: N = (c) => 0.1 * (c.value / 100);
part('SOLAR', 'Power', 'Solar Panel', '6V solar panel', 'Turns light into current. In full sun it gives about 100 mA and 6V; load it too hard and the voltage collapses.', PN(), {
  prefix: 'PV', unit: '%', val: [80, 0, 100, 1], source: true,
  prims: (c) => [{ t: 'ISRC', p: { A: 'NEG', B: 'POS' }, v: isun(c) }, { t: 'DV', p: { A: 'POS', K: 'NEG' }, v: 5.9 }, { t: 'R', p: { A: 'POS', B: 'NEG' }, v: 2000 }],
  measure: (v, c) => ({ v: v.POS - v.NEG, i: isun(c) - (c.state?.iDV ?? 0) - (v.POS - v.NEG) / 2000 }),
  draw: (c) => `<path d="M0 -56V-32M0 32V56" ${S}/><rect x="-38" y="-32" width="76" height="64" rx="3" fill="#1E3A8A" ${S}/><path d="M-13 -32V32M13 -32V32M-38 -11H38M-38 11H38" stroke="#BFDBFE" stroke-width="1.5"/>${txt(`${c?.value ?? 80}%`, 5, 13, '#fff')}`,
});
part('IDC', 'Power', 'Current Source', 'Constant current source', 'Pushes the same current no matter what it is connected to, up to a 24V limit. Current comes out of +.', PN(), {
  prefix: 'I', unit: 'mA', val: [10, 0, 100, 1], source: true,
  prims: (c) => [{ t: 'ISRC', p: { A: 'NEG', B: 'POS' }, v: c.value / 1000 }, { t: 'DV', p: { A: 'POS', K: 'NEG' }, v: 24 }],
  measure: (v, c) => ({ v: v.POS - v.NEG, i: c.value / 1000 }),
  draw: () => `<path d="M0 -56V-26M0 26V56" ${S}/><circle r="26" fill="#FDE68A" ${S}/><path d="M0 15V-13M-7 -6L0 -15L7 -6" ${S} fill="none"/>`,
});
const wave = (path: string) => () => `<path d="M0 -56V-26M0 26V56" ${S}/><circle r="26" fill="#DBEAFE" ${S}/><path d="${path}" stroke="#1D4ED8" stroke-width="3" fill="none"/>`;
const gen = (f: (ph: number) => number): Pick<ExtraPart, 'prims' | 'measure' | 'source' | 'post'> => ({
  source: true,
  prims: (c, t) => {
    const e = c.value * f((t * (c.param2 || 2)) % 1);
    if (c.state) c.state.emf = e;
    return [{ t: 'VSRC', p: { P: 'POS', N: 'NEG' }, v: e, v2: 0.05 }];
  },
  measure: (v, c) => ({ v: v.POS - v.NEG, i: ((c.state?.emf ?? 0) - (v.POS - v.NEG)) / 0.05 }),
});
part('SQUARE', 'Power', 'Square Wave', 'Square wave generator', 'Jumps between 0V and its set voltage. Useful for testing filters and clocks.', PN(), {
  prefix: 'FG', unit: 'V', val: [5, 1, 12, 0.5], p2: ['Hz', 4, 0.5, 50, 0.5], ...gen((x) => (x < 0.5 ? 1 : 0)), draw: wave('M-16 8H-8V-9H0V8H8V-9H16'),
});
part('TRIANGLE', 'Power', 'Triangle Wave', 'Triangle wave generator', 'Ramps smoothly from minus to plus its set voltage and back.', PN(), {
  prefix: 'FG', unit: 'V', val: [5, 1, 12, 0.5], p2: ['Hz', 4, 0.5, 50, 0.5], ...gen((x) => (x < 0.5 ? 4 * x - 1 : 3 - 4 * x)), draw: wave('M-17 8L-8 -9L0 8L8 -9L17 8'),
});
const regPins = (mid: string) => [pin('IN', -3, 0, 'IN', 'Unregulated input'), pin(mid, 0, 2, mid, mid === 'ADJ' ? 'Adjust pin' : 'Ground'), pin('OUT', 3, 0, 'OUT', 'Regulated output')];
const regDraw = (n: string) => () =>
  `<path d="M-84 0H-44M44 0H84M0 24V56" ${S}/><rect x="-44" y="-26" width="88" height="50" rx="4" fill="#24292F" ${S}/><rect x="-44" y="-36" width="88" height="11" fill="#9CA3AF" ${S}/><circle cy="-30" r="3" fill="${INK}"/>${txt(n, 4, 14, '#fff')}`;
const regulator = (set: N, drop: number, mid: string): Pick<ExtraPart, 'prims' | 'measure' | 'post'> => ({
  prims: (c) => {
    const s = c.state ?? {};
    const room = (c.pinVoltages.IN ?? 0) - drop;
    const limited = (c.pinVoltages[mid] ?? 0) + set(c) > room;
    return [
      limited
        ? { t: 'VCVS', p: { P: 'OUT', N: '0', CP: 'IN', CN: '0' }, v: room > 0 ? 1 : 0, v2: room > 0 ? -drop : 0 }
        : { t: 'VCVS', p: { P: 'OUT', N: '0', CP: mid, CN: '0' }, v: 1, v2: set(c) },
      { t: 'ISRC', p: { A: 'IN', B: '0' }, v: Math.max(0, s.iout ?? 0) + (room > 0 ? 0.004 : 0) },
    ];
  },
  post: (c) => {
    const s = (c.state ??= {});
    s.iout = Math.max(0, Math.min(2, s.iVC ?? 0));
  },
  measure: (v, c) => ({ v: v.IN - v.OUT, i: c.state?.iout ?? 0 }),
});
part('REG5', 'Power', '5V Regulator', '7805 linear regulator', 'Takes 7V to 20V in and holds a steady 5V out. The extra voltage turns into heat, so it gets hot at high current.', regPins('GND'), {
  prefix: 'VR', w: 1.5, theta: 60, vmax: 30, ...regulator(() => 5, 2, 'GND'), draw: regDraw('7805'),
});
part('REG33', 'Power', '3.3V Regulator', 'AMS1117-3.3 regulator', 'Low-dropout regulator that makes 3.3V for sensors and radios from a 5V rail.', regPins('GND'), {
  prefix: 'VR', w: 1, theta: 80, vmax: 15, ...regulator(() => 3.3, 1.1, 'GND'), draw: regDraw('3V3'),
});
part('LM317', 'Power', 'LM317', 'LM317 adjustable regulator', 'Holds exactly 1.25V between OUT and ADJ. Two resistors then set any output voltage you like.', regPins('ADJ'), {
  prefix: 'VR', w: 1.5, theta: 60, vmax: 30, ...regulator(() => 1.25, 1.7, 'ADJ'), draw: regDraw('LM317'),
});
part('BUCK', 'Power', 'Buck Converter', 'DC-DC step-down module', 'Steps voltage down by switching instead of burning the extra as heat. About 90% efficient.', regPins('GND'), {
  prefix: 'DC', unit: 'V', val: [5, 1, 12, 0.1], w: 5, vmax: 30,
  ...regulator((c) => c.value, 1, 'GND'),
  prims: (c) => {
    const s = c.state ?? {};
    const vin = c.pinVoltages.IN ?? 0;
    const tgt = Math.max(0, Math.min(c.value, vin - 1));
    return [
      { t: 'VCVS', p: { P: 'OUT', N: '0', CP: '0', CN: '0' }, v: 0, v2: tgt },
      { t: 'ISRC', p: { A: 'IN', B: '0' }, v: vin > 1.5 ? ((s.iout ?? 0) * tgt) / (0.9 * vin) + 0.002 : 0 },
    ];
  },
  measure: (v, c) => ({ v: 0.1 * v.OUT, i: c.state?.iout ?? 0 }),
  draw: () => `<path d="M-84 0H-44M44 0H84M0 24V56" ${S}/><rect x="-44" y="-28" width="88" height="52" rx="4" fill="#1D4ED8" ${S}/><circle cx="-18" cy="-3" r="13" fill="#4B5563" ${S}/><circle cx="-18" cy="-3" r="5" fill="#B45309"/>${`<text x="16" y="3" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">BUCK</text>`}`,
});

// =================== PASSIVES ===================
part('RHEO', 'Basics', 'Rheostat', 'Two-pin variable resistor', 'A resistor you can turn. The slider sets the resistance directly.', H2(), {
  prefix: 'RH', unit: 'Ω', val: [1000, 10, 100000, 10], log: true, w: 0.5, vmax: 200, ...res((c) => c.value),
  draw: () => rvar('#E6C280', `<path d="M-22 22L22 -22M12 -22H22V-12" ${S} fill="none"/>`),
});
part('PWR_R', 'Basics', 'Power Resistor', '10W ceramic resistor', 'A big ceramic resistor for real loads. Survives 10W where a normal resistor burns at a quarter watt.', H2(), {
  prefix: 'R', unit: 'Ω', val: [10, 1, 1000, 1], log: true, w: 10, theta: 9, vmax: 200, ...res((c) => c.value),
  draw: () => `${lead2(32)}<rect x="-32" y="-14" width="64" height="28" fill="#F3F4F6" ${S}/>${txt('10W', 5, 14)}`,
});
part('CERCAP', 'Basics', 'Ceramic Cap', 'Small ceramic capacitor', 'Tiny non-polarised capacitor used next to every chip to steady its supply.', H2(), {
  prefix: 'C', unit: 'F', val: [1e-7, 1e-9, 1e-6, 1e-9], log: true, w: 1, vmax: 50,
  prims: (c) => [{ t: 'C', p: { A: 'A', B: 'B' }, v: c.value }],
  measure: (v, c) => ({ v: v.A - v.B, i: c.state?.iC ?? 0 }),
  draw: () => `${lead2(16)}<ellipse rx="19" ry="17" fill="#F59E0B" ${S}/>${txt('104', 5, 13)}`,
});
part('SUPERCAP', 'Basics', 'Supercapacitor', '5.5V supercapacitor', 'Stores thousands of times more than a normal capacitor. Can run an LED for a while after the power goes.', H2('Positive (+)', 'Negative (−)'), {
  prefix: 'SC', unit: 'F', val: [0.01, 0.002, 0.1, 0.002], log: true, w: 5, vmax: 5.5,
  prims: (c) => [{ t: 'C', p: { A: 'A', B: 'M' }, v: c.value }, { t: 'R', p: { A: 'M', B: 'B' }, v: 1 }],
  measure: (v, c) => ({ v: v.A - v.B, i: c.state?.iC ?? 0 }),
  draw: () => `${lead2(24)}<circle r="25" fill="#0F766E" ${S}/>${txt('5.5V', 5, 13, '#fff')}<path d="M-44 -16h10m-5 -5v10" ${S}/>`,
});
part('XFMR', 'Basics', 'Transformer', 'Transformer', 'Two coils sharing a magnetic core. Changes AC voltage by its turns ratio and blocks DC.', [pin('P1', -2, -1, 'P1', 'Primary'), pin('P2', -2, 1, 'P2', 'Primary'), pin('S1', 2, -1, 'S1', 'Secondary'), pin('S2', 2, 1, 'S2', 'Secondary')], {
  prefix: 'T', unit: ':1 turns', val: [2, 0.5, 5, 0.5], w: 20, vmax: 60,
  prims: (c) => [
    { t: 'L', p: { A: 'P1', B: 'P2' }, v: 5 },
    { t: 'R', p: { A: 'P1', B: 'P2' }, v: 1e5 },
    { t: 'R', p: { A: 'S2', B: '0' }, v: 1e7 },
    { t: 'VCVS', p: { P: 'S1', N: 'S2', CP: 'P1', CN: 'P2' }, v: 1 / c.value, v2: 0 },
    { t: 'ISRC', p: { A: 'P1', B: 'P2' }, v: (c.state?.iVC ?? 0) / c.value },
  ],
  measure: (v, c) => ({ v: 0.1, i: c.state?.iVC ?? 0 }),
  draw: (c) => `<path d="M-56 -28H-16M-56 28H-16M56 -28H16M56 28H16" ${S}/><path d="M-16 -28a7 7 0 0 1 0 14a7 7 0 0 1 0 14a7 7 0 0 1 0 14a7 7 0 0 1 0 14M16 -28a7 7 0 0 0 0 14a7 7 0 0 0 0 14a7 7 0 0 0 0 14a7 7 0 0 0 0 14" fill="none" stroke="#B45309" stroke-width="3.4"/><path d="M-3 -30V30M3 -30V30" ${S}/>${txt(`${c?.value ?? 2}:1`, 48, 13)}`,
});

// =================== INPUTS ===================
const contact = (a: string, b: string, on: boolean): Prim => ({ t: 'R', p: { A: a, B: b }, v: on ? 0.01 : 1e9 });
const swDraw = (body: (on: boolean) => string) => (c: CircuitComponent | null) => body(!!c && c.switchClosed !== false);
const simpleSwitch = (nc = false): Partial<Opt> => ({
  click: true, offAtStart: true, w: 5,
  prims: (c) => [contact('A', 'B', (c.switchClosed !== false) !== nc)],
  measure: (v, c) => ({ v: v.A - v.B, i: (v.A - v.B) / ((c.switchClosed !== false) !== nc ? 0.01 : 1e9) }),
});
part('PUSH', 'Inputs', 'Push Button', 'Push button (normally open)', 'Connects its two legs while pressed. Click it on the board to press, click again to let go.', H2(), {
  prefix: 'PB', ...simpleSwitch(),
  draw: swDraw((on) => `${lead2(22)}<rect x="-22" y="-20" width="44" height="40" rx="5" fill="#374151" ${S}/><circle r="${on ? 11 : 14}" fill="${on ? '#16A34A' : '#DC2626'}" ${S}/>`),
});
part('PUSH_NC', 'Inputs', 'NC Button', 'Push button (normally closed)', 'The opposite of a normal button: connected until you press it. Used for stop buttons.', H2(), {
  prefix: 'PB', ...simpleSwitch(true),
  draw: swDraw((on) => `${lead2(22)}<rect x="-22" y="-20" width="44" height="40" rx="5" fill="#374151" ${S}/><rect x="-11" y="-11" width="22" height="22" rx="3" fill="${on ? '#7F1D1D' : '#DC2626'}" ${S}/>${txt(on ? 'OFF' : 'STOP', 34, 12)}`),
});
part('REED', 'Inputs', 'Reed Switch', 'Magnetic reed switch', 'Closes when a magnet comes near. Used in door alarms. Click to bring the magnet in or out.', H2(), {
  prefix: 'RS', ...simpleSwitch(),
  draw: swDraw((on) => `${lead2(30)}<rect x="-30" y="-9" width="60" height="18" rx="9" fill="#D1FAE5" ${S}/><path d="M-30 0H4M30 0H-4L-4 ${on ? 0 : -6}" ${S}/>${on ? `<rect x="-14" y="-28" width="14" height="13" fill="#DC2626" ${S}/><rect x="0" y="-28" width="14" height="13" fill="#2563EB" ${S}/>` : ''}`),
});
part('TILT', 'Inputs', 'Tilt Switch', 'Ball tilt switch', 'A metal ball rolls onto two contacts when tipped. Click to tilt it.', H2(), {
  prefix: 'TS', ...simpleSwitch(),
  draw: swDraw((on) => `${lead2(26)}<g transform="rotate(${on ? 14 : -14})"><rect x="-26" y="-12" width="52" height="24" rx="11" fill="#F3F4F6" ${S}/><circle cx="${on ? 14 : -14}" r="8" fill="#6B7280" ${S}/></g>`),
});
part('SPDT', 'Inputs', 'SPDT Switch', 'Two-way slide switch', 'Connects the common pin to either side. Click to flip between 1 and 2.', [pin('COM', -2, 0, 'C', 'Common'), pin('T1', 2, -1, '1', 'Throw 1'), pin('T2', 2, 1, '2', 'Throw 2')], {
  prefix: 'SW', click: true, w: 5,
  prims: (c) => [contact('COM', 'T1', c.switchClosed !== false), contact('COM', 'T2', c.switchClosed === false)],
  measure: (v, c) => { const d = v.COM - (c.switchClosed !== false ? v.T1 : v.T2); return { v: d, i: d / 0.01 }; },
  draw: swDraw((on) => `<path d="M-56 0H-20M20 -28H56M20 28H56M-20 0L20 ${on ? -28 : 28}" ${S} fill="none"/><circle cx="-20" r="5" fill="#fff" ${S}/><circle cx="20" cy="-28" r="5" fill="#fff" ${S}/><circle cx="20" cy="28" r="5" fill="#fff" ${S}/>`),
});
part('RELAY', 'Inputs', '5V Relay', '5V relay', 'A coil pulls a metal switch across. Lets a small current control a completely separate, bigger circuit.', [pin('C1', -3, -1, '+', 'Coil +'), pin('C2', -3, 1, '−', 'Coil −'), pin('NO', 3, -1, 'NO', 'Normally open'), pin('COM', 3, 0, 'COM', 'Common'), pin('NC', 3, 1, 'NC', 'Normally closed')], {
  prefix: 'K', w: 2, vmax: 12,
  prims: (c) => [
    { t: 'L', p: { A: 'C1', B: 'M' }, v: 0.05 }, { t: 'R', p: { A: 'M', B: 'C2' }, v: 70 },
    contact('COM', 'NO', c.state?.on === 1), contact('COM', 'NC', c.state?.on !== 1),
  ],
  measure: (v, c) => ({ v: v.C1 - v.C2, i: c.state?.iL ?? 0 }),
  post: (c) => { const s = (c.state ??= {}); const i = Math.abs(s.iL ?? 0); if (i > 0.05) s.on = 1; else if (i < 0.015) s.on = 0; },
  draw: (c) => { const on = c?.state?.on === 1; return `<path d="M-84 -28H-44M-84 28H-44M44 -28H84M44 0H84M44 28H84" ${S}/><rect x="-52" y="-44" width="104" height="88" rx="6" fill="#2563EB" ${S}/><rect x="-42" y="-28" width="26" height="56" fill="${on ? '#F59E0B' : '#B45309'}" ${S}/><path d="M-42 -14H-16M-42 0H-16M-42 14H-16" stroke="#FDE68A" stroke-width="2"/><path d="M40 0H20L10 ${on ? -22 : 22}M40 -28H14M40 28H14" stroke="#fff" stroke-width="3" fill="none"/>`; },
});
part('DIP4', 'Inputs', '4-bit Switches', 'Four-bit input block', 'Gives four logic bits at once. The slider sets the number, 0 to 15.', [pin('Q0', 2, -2, '1', 'Bit 0'), pin('Q1', 2, -1, '2', 'Bit 1'), pin('Q2', 2, 1, '4', 'Bit 2'), pin('Q3', 2, 2, '8', 'Bit 3')], {
  prefix: 'SW', unit: '', val: [5, 0, 15, 1],
  logic: { in: [], out: ['Q0', 'Q1', 'Q2', 'Q3'], f: (_b, _s, c) => [0, 1, 2, 3].map((i) => (c.value >> i) & 1) },
  draw: (c) => `<rect x="-30" y="-68" width="62" height="136" rx="5" fill="#DC2626" ${S}/>${[-2, -1, 1, 2].map((y, i) => { const on = ((c?.value ?? 5) >> i) & 1; return `<path d="M32 ${y * 28}H56" ${S}/><rect x="-22" y="${y * 28 - 8}" width="42" height="16" rx="3" fill="#F9FAFB" ${S}/><rect x="${on ? 2 : -20}" y="${y * 28 - 6}" width="16" height="12" rx="2" fill="${on ? '#16A34A' : '#6B7280'}"/>`; }).join('')}${txt(String(c?.value ?? 5), 6, 15, '#fff')}`,
});

// =================== SENSORS ===================
const rLDR: N = (c) => 100000 * Math.pow(0.002, c.value / 100);
part('LDR', 'Sensors', 'Light Sensor', 'Photoresistor (LDR)', 'Resistance falls as light rises: about 100kΩ in the dark, 200Ω in bright light. The slider is the light level.', H2(), {
  prefix: 'LDR', unit: '% light', val: [50, 0, 100, 1], w: 0.1, ...res(rLDR), vmax: 100,
  draw: () => `${lead2(23)}<circle r="23" fill="#FDE68A" ${S}/><path d="M-13 -9H13V-2H-13V6H13V12" fill="none" stroke="#B45309" stroke-width="3"/><path d="M-32 -34l9 10m-7 0h7v-7M-20 -38l7 9" stroke="${INK}" stroke-width="2" fill="none"/>`,
});
const rNTC: N = (c) => 10000 * Math.exp(3950 * (1 / (c.value + 273.15) - 1 / 298.15));
part('NTC', 'Sensors', 'Thermistor', '10k NTC thermistor', 'Resistance falls as it warms: 10kΩ at 25°C. The slider is the temperature around it.', H2(), {
  prefix: 'TH', unit: '°C', val: [25, -20, 100, 1], w: 0.1, ...res(rNTC), vmax: 50, draw: () => rvar('#93C5FD', `<path d="M-20 20H-10L14 -20" ${S} fill="none"/>${txt('−t°', 32, 13)}`),
});
const rFSR: N = (c) => (c.value <= 0 ? 1e7 : Math.min(1e7, 30000 / Math.pow(c.value, 0.9)));
part('FSR', 'Sensors', 'Force Sensor', 'Force-sensitive pad', 'Nearly an open circuit until you press it. The slider is how hard, in newtons.', H2(), {
  prefix: 'FSR', unit: 'N', val: [5, 0, 50, 1], w: 0.1, ...res(rFSR), draw: () => `${lead2(26)}<circle r="26" fill="#4B5563" ${S}/><circle r="18" fill="#9CA3AF"/><path d="M0 -12V8M-7 1L0 9L7 1" ${S} fill="none"/>`,
});
const rFLEX: N = (c) => 25000 + 800 * c.value;
part('FLEX', 'Sensors', 'Flex Sensor', 'Bend sensor', 'Resistance rises as it bends, from 25kΩ flat to about 97kΩ at 90°. Used in robot gloves.', H2(), {
  prefix: 'FX', unit: '° bend', val: [0, 0, 90, 1], w: 0.1, ...res(rFLEX), draw: (c) => `${lead2(36)}<path d="M-36 4Q0 ${4 - (c?.value ?? 0) * 0.5} 36 4" stroke="#B45309" stroke-width="11" fill="none"/><path d="M-36 4Q0 ${4 - (c?.value ?? 0) * 0.5} 36 4" stroke="#FDE68A" stroke-width="3" stroke-dasharray="4 4" fill="none"/>`,
});
const rSOIL: N = (c) => 200000 * Math.pow(0.005, c.value / 100);
part('SOIL', 'Sensors', 'Soil Probe', 'Resistive soil moisture probe', 'Two metal prongs. Wet soil conducts better, so resistance drops as it gets wetter.', H2(), {
  prefix: 'SM', unit: '% wet', val: [40, 0, 100, 1], w: 0.1, ...res(rSOIL), draw: () => `${lead2(24)}<path d="M-24 -18H24V4H14V30L9 36L4 30V4H-4V30L-9 36L-14 30V4H-24Z" fill="#0F766E" ${S}/>`,
});
const box = (w: number, h: number, fill: string, label: string, sub = '', ink = '#fff') =>
  `<rect x="${-w}" y="${-h}" width="${2 * w}" height="${2 * h}" rx="6" fill="${fill}" ${S}/>${label ? txt(label, sub ? -2 : 5, 14, ink) : ''}${sub ? txt(sub, 15, 13, ink) : ''}`;
const sensor3 = [pin('VCC', -3, -1, '+', 'Supply, 3V to 6V'), pin('GND', -3, 1, '−', 'Ground'), pin('OUT', 3, 0, 'OUT', 'Signal output')];
const leads3 = `<path d="M-84 -28H-40M-84 28H-40M40 0H84" ${S}/>`;
const sensorOut = (out: (c: CircuitComponent, t: number) => number): Pick<ExtraPart, 'prims' | 'measure'> => ({
  prims: (c, t) => {
    const s = (c.pinVoltages.VCC ?? 0) - (c.pinVoltages.GND ?? 0);
    return [{ t: 'R', p: { A: 'VCC', B: 'GND' }, v: 10000 }, { t: 'VSRC', p: { P: 'OUT', N: 'GND' }, v: s > 2.6 ? Math.min(s, out(c, t)) : 0, v2: 50 }];
  },
  measure: (v) => ({ v: v.VCC - v.GND, i: (v.VCC - v.GND) / 10000 }),
});
part('TMP36', 'Sensors', 'Temp Sensor', 'TMP36 temperature sensor', 'Gives a voltage you can read straight off: 0.5V at 0°C, plus 10 mV per degree.', sensor3, {
  prefix: 'TMP', unit: '°C', val: [25, -40, 125, 1], vmax: 6, ...sensorOut((c) => 0.5 + 0.01 * c.value), draw: (c) => `${leads3}<path d="M-40 34V-12A40 30 0 0 1 40 -12V34Z" fill="#24292F" ${S}/>${txt('TMP36', 2, 14, '#fff')}${txt(`${c?.value ?? 25}°C`, 22, 13, '#FDE68A')}`,
});
part('PIR', 'Sensors', 'Motion Sensor', 'PIR motion sensor', 'Sends 3.3V when something warm moves. Click it to wave a hand in front.', sensor3, {
  prefix: 'PIR', click: true, offAtStart: true, vmax: 12, ...sensorOut((c) => (c.switchClosed !== false ? 3.3 : 0)), draw: (c) => `${leads3}${box(40, 36, '#15803D', '')}<circle r="25" fill="#F9FAFB" ${S}/><path d="M-25 0H25M0 -25V25M-18 -18L18 18M18 -18L-18 18" stroke="#CBD5E1" stroke-width="1.5"/>${c && c.switchClosed !== false ? '<circle r="8" fill="#DC2626"/>' : ''}`,
});
part('HALL', 'Sensors', 'Hall Sensor', 'Linear magnetic sensor', 'Sits at half the supply with no magnet, and moves up or down with field strength and direction.', sensor3, {
  prefix: 'HE', unit: ' mT', val: [0, -100, 100, 1], vmax: 6, ...sensorOut((c) => Math.max(0.1, ((c.pinVoltages.VCC ?? 0) - (c.pinVoltages.GND ?? 0)) * (0.5 + c.value / 250))), draw: () => `${leads3}${box(40, 32, '#24292F', 'HALL', 'N ↔ S')}`,
});
part('MIC', 'Sensors', 'Microphone', 'Microphone module', 'A tiny audio signal riding on half the supply. The slider is loudness. Needs an amplifier to be useful.', sensor3, {
  prefix: 'MIC', unit: '% loud', val: [50, 0, 100, 1], p2: ['Hz', 6, 1, 25, 1], vmax: 6, ...sensorOut((c, t) => ((c.pinVoltages.VCC ?? 0) - (c.pinVoltages.GND ?? 0)) / 2 + 0.001 * c.value * Math.sin(2 * Math.PI * (c.param2 || 6) * t)), draw: () => `${leads3}${box(40, 34, '#7C2D12', '')}<circle r="22" fill="#9CA3AF" ${S}/><circle r="15" fill="#1F2937"/><circle r="4" fill="#9CA3AF"/>`,
});
const iph: N = (c) => 5e-5 * (c.value / 100);
part('PHOTOD', 'Sensors', 'Photodiode', 'Photodiode', 'Light pushes a tiny current backwards through it, up to 50 µA. Fast, and very linear.', AK(), {
  prefix: 'PD', unit: '% light', val: [50, 0, 100, 1], w: 0.1, a: 0.1,
  prims: (c) => [{ t: 'DV', p: { A: 'A', K: 'K' }, v: 0.7 }, { t: 'ISRC', p: { A: 'K', B: 'A' }, v: iph(c) }],
  measure: (v, c) => ({ v: v.A - v.K, i: (c.state?.iDV ?? 0) - iph(c) }),
  draw: () => `${lead2(16)}<path d="M-16 -17V17L15 0Z" fill="#FDE68A" ${S}/><path d="M15 -17V17" ${S}/><path d="M26 -34l-9 9m0 -6v6h6M14 -38l-9 9" stroke="${INK}" stroke-width="2" fill="none"/>`,
});
part('PHOTOT', 'Sensors', 'Phototransistor', 'Phototransistor', 'A transistor whose base is light. Brighter light lets more current through, up to about 5 mA.', [pin('C', 0, -2, 'C', 'Collector'), pin('E', 0, 2, 'E', 'Emitter')], {
  prefix: 'PT', unit: '% light', val: [50, 0, 100, 1], w: 0.15, vmax: 30,
  prims: (c) => [{ t: 'NPN', p: { B: 'BX', C: 'C', E: 'E' }, v: 100 }, { t: 'ISRC', p: { A: 'C', B: 'BX' }, v: iph(c) }],
  measure: (v, c) => ({ v: v.C - v.E, i: v.C - v.E > 0.2 ? iph(c) * 101 : 0 }),
  draw: () => `<path d="M0 -56V-24M0 24V56" ${S}/><circle r="25" fill="#FEF3C7" ${S}/><path d="M-8 -12V12M-8 -5L0 -24M-8 5L0 24M-4 19L0 24L2 16" ${S} fill="none"/><path d="M-36 -14l10 7m-7 1h7v-7" stroke="${INK}" stroke-width="2" fill="none"/>`,
});

// =================== OUTPUTS ===================
const colourLed = (type: string, name: string, vf: number, col: string, note: string) =>
  part(type, 'Outputs', name, name, `${note} Needs about ${vf}V. Always use a series resistor.`, AK(), {
    prefix: 'LED', unit: 'V', val: [vf, vf - 0.2, vf + 0.3, 0.1], w: 0.11, a: 0.03, vmax: 5, ...diodeM((c) => c.value), draw: ledDraw(col),
  });
colourLed('LED_Y', 'Yellow LED', 2.1, '#FACC15', 'Yellow light.');
colourLed('LED_G', 'Green LED', 2.2, '#22C55E', 'Green light.');
colourLed('LED_B', 'Blue LED', 3.1, '#3B82F6', 'Blue light takes more energy per photon, so it needs more voltage.');
colourLed('LED_W', 'White LED', 3.1, '#F1F5F9', 'A blue LED under yellow phosphor.');
colourLed('LED_UV', 'UV LED', 3.4, '#8B5CF6', 'Ultraviolet, just past violet. Never look into a real one.');
part('LED_IR', 'Outputs', 'IR LED', 'Infrared LED', 'Invisible light used in TV remotes. Takes up to 50 mA and only needs 1.2V.', AK(), {
  prefix: 'IR', unit: 'V', val: [1.2, 1.1, 1.5, 0.1], w: 0.12, a: 0.05, vmax: 5, ...diodeM((c) => c.value), draw: ledDraw('#9F1239'),
});
part('RGB', 'Outputs', 'RGB LED', 'RGB LED (common cathode)', 'Three LEDs in one package sharing a − leg. Mix red, green and blue to get any colour. One resistor per colour.', [pin('R', -2, -1, 'R', 'Red anode'), pin('G', -2, 0, 'G', 'Green anode'), pin('B', -2, 1, 'B', 'Blue anode'), pin('K', 2, 0, '−', 'Common cathode')], {
  prefix: 'RGB', w: 0.25, a: 0.03, vmax: 5,
  prims: () => [{ t: 'DV', p: { A: 'R', K: 'K' }, v: 1.9 }, { t: 'DV', p: { A: 'G', K: 'K' }, v: 2.9 }, { t: 'DV', p: { A: 'B', K: 'K' }, v: 3.1 }],
  measure: (v, c) => { const s = c.state ?? {}; const i = [s.iDV ?? 0, s.iDV1 ?? 0, s.iDV2 ?? 0].map((x) => Math.max(0, x)); return { v: 2.2, i: Math.max(...i) }; },
  draw: (c) => { const s = c?.state ?? {}; const l = [s.iDV, s.iDV1, s.iDV2].map((x) => Math.round(255 * Math.min(1, Math.sqrt(Math.max(0, x ?? 0) / 0.012)))); const on = l.some((x) => x > 12) && alive(c); const col = on ? `rgb(${l})` : '#E5E7EB'; return `<path d="M-56 -28H-20M-56 0H-24M-56 28H-20M24 0H56" ${S}/>${on ? `<circle r="44" fill="${col}" opacity=".35"/>` : ''}<circle r="28" fill="${col}" ${S}/><path d="M-14 -12A18 18 0 0 1 4 -18" stroke="#fff" stroke-width="4" fill="none" opacity=".8"/>`; },
});
part('LAMP', 'Outputs', 'Light Bulb', 'Filament bulb (6V, 0.3A)', 'A wire so hot it glows. Its resistance climbs as it heats up, so it is not a simple resistor.', H2(), {
  prefix: 'LA', w: 40, theta: 1, vmax: 8,
  prims: (c) => [{ t: 'R', p: { A: 'A', B: 'B' }, v: c.state?.r ?? 3 }],
  post: (c, dt) => { const s = (c.state ??= {}); const v = (c.pinVoltages.A ?? 0) - (c.pinVoltages.B ?? 0); const hot = 3 + 17 * Math.min(1.6, Math.pow(Math.abs(v) / 6, 0.6)); s.r = (s.r ?? 3) + (hot - (s.r ?? 3)) * Math.min(1, dt / 0.03); },
  measure: (v, c) => ({ v: v.A - v.B, i: (v.A - v.B) / (c.state?.r ?? 3) }),
  draw: (c) => { const g = alive(c) ? Math.min(1, (c?.power ?? 0) / 1.6) : 0; return `${lead2(24)}${g > 0.02 ? `<circle r="${26 + 22 * g}" fill="#FDE047" opacity="${0.5 * g}"/>` : ''}<circle r="24" fill="#FEF9C3" ${S}/><path d="M-24 0H-12C-12 -16 0 -16 0 -3S12 -16 12 0H24" stroke="${g > 0.1 ? '#EA580C' : INK}" stroke-width="2.6" fill="none"/>`; },
});
const motor = (type: string, name: string, title: string, tip: string, col: string, label: string) =>
  part(type, 'Outputs', name, title, tip, H2('Motor +', 'Motor −'), {
    prefix: 'M', w: 30, theta: 3, vmax: 13,
    prims: (c) => [{ t: 'R', p: { A: 'A', B: 'E' }, v: 10 }, { t: 'VSRC', p: { P: 'E', N: 'B' }, v: c.state?.emf ?? 0, v2: 0.01 }],
    post: (c, dt) => { const s = (c.state ??= {}); const v = (c.pinVoltages.A ?? 0) - (c.pinVoltages.B ?? 0); const i = (v - (s.emf ?? 0)) / 10; const drag = Math.abs(i) < 0.04 && Math.abs(s.emf ?? 0) < 0.2 ? i : 0.04 * Math.sign(s.emf || i); s.emf = (s.emf ?? 0) + ((i - drag) * 10 * dt) / 0.06; s.ang = ((s.ang ?? 0) + (s.emf ?? 0) * 60 * dt * 40) % 360; },
    measure: (v, c) => { const i = (v.A - v.B - (c.state?.emf ?? 0)) / 10; return { v: v.A - v.B, i }; },
    draw: (c) => `${lead2(28)}<circle r="28" fill="${col}" ${S}/><g transform="rotate(${Math.round(c?.state?.ang ?? 0)})"><path d="M0 0C10 -8 8 -22 0 -24C-8 -22 -3 -8 0 0C3 12 16 16 20 11C22 4 8 -3 0 0C-13 -3 -22 4 -20 11C-15 17 -5 11 0 0Z" fill="#fff" ${S}/></g><circle r="4" fill="${INK}"/>${txt(label, 46, 13)}`,
    read: (c) => `${Math.round(Math.abs(c.state?.emf ?? 0) * 1000)} rpm`,
  });
motor('MOTOR', 'DC Motor', 'DC motor', 'Spins with speed set by voltage. Takes a big gulp of current to start, then settles. Swap the wires to reverse it.', '#9CA3AF', 'M');
motor('FAN', 'Fan', 'Cooling fan', 'A small DC motor with blades, like the one cooling a computer.', '#60A5FA', 'FAN');
part('SPEAKER', 'Outputs', 'Speaker', '8Ω speaker', 'A coil that pushes a paper cone. Only 8Ω, so it needs an amplifier, never a bare chip pin.', H2('Speaker +', 'Speaker −'), {
  prefix: 'SP', w: 2, theta: 20, ...res(() => 8), draw: (c) => { const x = alive(c) ? Math.max(-6, Math.min(6, (c?.branchCurrent ?? 0) * 60)) : 0; return `${lead2(20)}<rect x="-20" y="-14" width="14" height="28" fill="#4B5563" ${S}/><path d="M-6 -12L${18 + x} -28V28L-6 12Z" fill="#E5E7EB" ${S}/>`; },
});
part('HEATER', 'Outputs', 'Heater', 'Heating element', 'A resistor whose whole job is to get hot, like a toaster wire.', H2(), {
  prefix: 'HT', unit: 'Ω', val: [20, 4, 100, 1], w: 20, theta: 2, ...res((c) => c.value), draw: (c) => { const g = alive(c) ? Math.min(1, (c?.power ?? 0) / 4) : 0; return `${lead2(30)}<rect x="-32" y="-18" width="64" height="36" rx="4" fill="#FEF2F2" ${S}/><path d="M-30 0L-24 -11L-16 11L-8 -11L0 11L8 -11L16 11L24 -11L30 0" stroke="rgb(${Math.round(90 + 150 * g)},${Math.round(60 * (1 - g) + 30)},30)" stroke-width="4" fill="none"/>`; },
});
part('TRAFFIC', 'Outputs', 'Traffic Light', 'Traffic light module', 'Red, yellow and green LEDs with resistors built in. Drive each pin with 5V.', [pin('R', -2, -1, 'R', 'Red'), pin('Y', -2, 0, 'Y', 'Yellow'), pin('G', -2, 1, 'G', 'Green'), pin('K', 2, 0, '−', 'Ground')], {
  prefix: 'TL', w: 0.6, vmax: 8,
  prims: () => [{ t: 'R', p: { A: 'R', B: 'r' }, v: 220 }, { t: 'DV', p: { A: 'r', K: 'K' }, v: 1.9 }, { t: 'R', p: { A: 'Y', B: 'y' }, v: 220 }, { t: 'DV', p: { A: 'y', K: 'K' }, v: 2.1 }, { t: 'R', p: { A: 'G', B: 'g' }, v: 220 }, { t: 'DV', p: { A: 'g', K: 'K' }, v: 2.2 }],
  measure: (v, c) => { const s = c.state ?? {}; return { v: 3, i: Math.max(0, s.iDV ?? 0) + Math.max(0, s.iDV1 ?? 0) + Math.max(0, s.iDV2 ?? 0) }; },
  draw: (c) => { const s = c?.state ?? {}; const o = [s.iDV, s.iDV1, s.iDV2]; return `<path d="M-56 -28H-22M-56 0H-22M-56 28H-22M22 0H56" ${S}/><rect x="-22" y="-44" width="44" height="88" rx="8" fill="#24292F" ${S}/>${['#EF4444', '#FACC15', '#22C55E'].map((k, i) => { const on = alive(c) && (o[i] ?? 0) > 0.002; return `${on ? `<circle cy="${(i - 1) * 27}" r="19" fill="${k}" opacity=".4"/>` : ''}<circle cy="${(i - 1) * 27}" r="11" fill="${k}" opacity="${on ? 1 : 0.25}"/>`; }).join('')}`; },
});
const bits8 = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'];
part('BAR8', 'Outputs', 'LED Bar', '8-LED logic bar', 'Eight indicator lights with built-in resistors. Each one shows whether its pin is high.', bits8.map((d, i) => pin(d, -2, i - 3, d, `Light ${i}`)), {
  prefix: 'BAR', logic: { in: bits8, out: [], f: (b, s) => { s.bits = b.reduce((a, x, i) => a | (x << i), 0); return []; } },
  draw: (c) => `<rect x="-28" y="-100" width="56" height="228" rx="6" fill="#24292F" ${S}/>${bits8.map((_, i) => `<path d="M-56 ${(i - 3) * 28}H-28" ${S}/><rect x="-18" y="${(i - 3) * 28 - 8}" width="36" height="16" rx="3" fill="${((c?.state?.bits ?? 0) >> i) & 1 ? '#EF4444' : '#4B1D1D'}"/>`).join('')}`,
});
part('NUM8', 'Outputs', 'Number Display', '8-bit number display', 'Reads 8 binary wires and shows them as an ordinary number from 0 to 255.', bits8.map((d, i) => pin(d, -3, i - 3, String(1 << i), `Bit ${i}, worth ${1 << i}`)), {
  prefix: 'DSP', logic: { in: bits8, out: [], f: (b, s) => { s.bits = b.reduce((a, x, i) => a | (x << i), 0); return []; } },
  draw: (c) => `<rect x="-56" y="-100" width="112" height="228" rx="8" fill="#0F172A" ${S}/><rect x="-24" y="-20" width="72" height="56" rx="4" fill="#1F0A0A"/><text x="12" y="20" text-anchor="middle" font-size="34" font-weight="800" fill="#F87171">${c?.state?.bits ?? 0}</text>${bits8.map((_, i) => `<path d="M-84 ${(i - 3) * 28}H-56" ${S}/><text x="-50" y="${(i - 3) * 28 + 5}" font-size="13" font-weight="700" fill="#fff">${1 << i}</text>`).join('')}`,
});

// =================== SEMICONDUCTORS ===================
part('SCHOTTKY', 'Semiconductors', 'Schottky Diode', 'Schottky diode (1N5817)', 'A faster diode that wastes only about 0.3V. Used where every bit of battery counts.', AK(), {
  prefix: 'D', unit: 'V', val: [0.3, 0.2, 0.45, 0.05], w: 0.8, a: 1, vmax: 20, ...diodeM((c) => c.value),
  draw: () => `${lead2(16)}<path d="M-16 -17V17L15 0Z" fill="#CBD5E1" ${S}/><path d="M8 -12V-17H15V17H22V12" ${S} fill="none"/>`,
});
part('PWR_D', 'Semiconductors', 'Power Diode', 'Rectifier diode (1N4007)', 'Tough 1 amp diode used to turn AC into DC and to catch motor kickback.', AK(), {
  prefix: 'D', w: 1.2, a: 1, theta: 50, vmax: 1000, ...diodeM(() => 0.7), draw: () => `${lead2(24)}<rect x="-24" y="-12" width="48" height="24" rx="3" fill="#24292F" ${S}/><rect x="12" y="-12" width="6" height="24" fill="#E5E7EB"/>`,
});
part('BRIDGE', 'Semiconductors', 'Bridge Rectifier', 'Four-diode bridge', 'Four diodes arranged so the output is always the same way round, whichever way the input goes.', [pin('AC1', -2, -1, '~', 'AC input'), pin('AC2', -2, 1, '~', 'AC input'), pin('POS', 2, -1, '+', 'DC +'), pin('NEG', 2, 1, '−', 'DC −')], {
  prefix: 'BR', w: 3, vmax: 100,
  prims: () => [{ t: 'DV', p: { A: 'AC1', K: 'POS' }, v: 0.7 }, { t: 'DV', p: { A: 'AC2', K: 'POS' }, v: 0.7 }, { t: 'DV', p: { A: 'NEG', K: 'AC1' }, v: 0.7 }, { t: 'DV', p: { A: 'NEG', K: 'AC2' }, v: 0.7 }],
  measure: (_v, c) => ({ v: 1.4, i: Math.max(0, c.state?.iDV ?? 0) + Math.max(0, c.state?.iDV1 ?? 0) }),
  draw: () => `<path d="M-56 -28H-30M-56 28H-30M30 -28H56M30 28H56" ${S}/><rect x="-34" y="-40" width="68" height="80" rx="6" fill="#24292F" ${S}/><path d="M0 -24L24 0L0 24L-24 0Z" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M-5 -13h10l-5 -8zM-5 21h10l-5 -8z" fill="#fff"/><text x="-26" y="-24" font-size="14" font-weight="700" fill="#FDE68A">~</text><text x="18" y="-22" font-size="15" font-weight="700" fill="#F87171">+</text>`,
});
const bjtPins = [pin('B', -2, 0, 'B', 'Base'), pin('C', 1, -2, 'C', 'Collector'), pin('E', 1, 2, 'E', 'Emitter')];
const fetPins = (top: string, bot: string) => [pin('G', -2, 0, 'G', 'Gate'), pin(top, 1, -2, top, top === 'D' ? 'Drain' : 'Source'), pin(bot, 1, 2, bot, bot === 'D' ? 'Drain' : 'Source')];
const canDraw = (t: string, body = '#24292F') => () => `<path d="M-56 0H-26M28 -56V-20M28 56V20" ${S}/><rect x="-26" y="-28" width="70" height="56" rx="5" fill="${body}" ${S}/><rect x="36" y="-28" width="10" height="56" fill="#9CA3AF" ${S}/><text x="6" y="5" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">${t}</text>`;
part('TIP31', 'Semiconductors', 'Power NPN', 'TIP31 power transistor', 'An NPN built for heavy loads, up to 3 amps. Needs more base current than a small one.', bjtPins, {
  prefix: 'Q', unit: 'β', val: [50, 20, 100, 5], w: 2, a: 3, theta: 40, vmax: 40, prims: (c) => [{ t: 'NPN', p: { B: 'B', C: 'C', E: 'E' }, v: c.value }], measure: (v, c) => ({ v: v.C - v.E, i: c.state?.iCE ?? 0 }), draw: canDraw('TIP31'),
});
part('TIP120', 'Semiconductors', 'Darlington', 'TIP120 Darlington transistor', 'Two transistors in one. A gain of 1000 or more, at the cost of about 1V lost when on.', bjtPins, {
  prefix: 'Q', unit: 'β', val: [1000, 500, 2500, 100], w: 2, a: 5, theta: 40, vmax: 60,
  prims: (c) => [{ t: 'NPN', p: { B: 'B', C: 'C', E: 'X' }, v: Math.sqrt(c.value) }, { t: 'NPN', p: { B: 'X', C: 'C', E: 'E' }, v: Math.sqrt(c.value) }, { t: 'R', p: { A: 'X', B: 'E' }, v: 5000 }],
  measure: (v, c) => ({ v: v.C - v.E, i: (c.state?.iCE ?? 0) + (c.state?.iCE1 ?? 0) }), draw: canDraw('TIP120'),
});
part('PMOS', 'Semiconductors', 'P-MOSFET', 'P-channel MOSFET', 'Turns on when its gate is pulled below its source. Used to switch the + side of a load.', fetPins('S', 'D'), {
  prefix: 'M', unit: 'Vth', val: [1.5, 0.5, 3.5, 0.1], w: 1.5, theta: 50, vmax: 25, prims: (c) => [{ t: 'PMOS', p: { G: 'G', S: 'S', D: 'D' }, v: c.value, v2: 1 }], measure: (v, c) => ({ v: v.S - v.D, i: c.state?.iDS ?? 0 }), draw: canDraw('PMOS', '#7C2D12'),
});
part('NMOS_P', 'Semiconductors', 'Power MOSFET', 'Logic-level power MOSFET (IRLZ44)', 'Switches amps straight from a 5V logic pin and barely warms up.', fetPins('D', 'S'), {
  prefix: 'M', unit: 'Vth', val: [1.8, 1, 3, 0.1], w: 2, theta: 40, a: 20, vmax: 55, prims: (c) => [{ t: 'NMOS', p: { G: 'G', D: 'D', S: 'S' }, v: c.value, v2: 8 }, { t: 'R', p: { A: 'G', B: 'S' }, v: 1e8 }], measure: (v, c) => ({ v: v.D - v.S, i: c.state?.iDS ?? 0 }), draw: canDraw('IRLZ44'),
});
part('SCR', 'Semiconductors', 'SCR Thyristor', 'Silicon controlled rectifier', 'A switch that latches. One pulse on the gate turns it on, and it stays on until the current stops.', [pin('A', 0, -2, 'A', 'Anode'), pin('G', -2, 1, 'G', 'Gate'), pin('K', 0, 2, 'K', 'Cathode')], {
  prefix: 'SCR', w: 2, a: 2, theta: 40, vmax: 100,
  prims: (c) => [c.state?.on === 1 ? { t: 'DV', p: { A: 'A', K: 'K' }, v: 0.9 } : { t: 'R', p: { A: 'A', B: 'K' }, v: 1e8 }, { t: 'R', p: { A: 'G', B: 'K' }, v: 1000 }],
  post: (c) => { const s = (c.state ??= {}); const g = (c.pinVoltages.G ?? 0) - (c.pinVoltages.K ?? 0); const v = (c.pinVoltages.A ?? 0) - (c.pinVoltages.K ?? 0); if (s.on === 1) { if ((s.iDV ?? 0) < 0.002 && g < 0.7) { s.hold = (s.hold ?? 0) + 1; if (s.hold > 4) s.on = 0; } else s.hold = 0; } else if (g > 0.7 && v > 0.9) { s.on = 1; s.hold = 0; } },
  measure: (v, c) => ({ v: v.A - v.K, i: c.state?.on === 1 ? c.state?.iDV ?? 0 : 0 }),
  draw: (c) => `<path d="M0 -56V-16M0 16V56M-56 28H-22L-4 16" ${S} fill="none"/><path d="M-19 -16H19L0 15Z" fill="${c?.state?.on ? '#FDE047' : '#CBD5E1'}" ${S}/><path d="M-19 16H19" ${S}/>`,
});
part('OPTO', 'Semiconductors', 'Optocoupler', 'Optocoupler (PC817)', 'An LED facing a light-sensitive transistor. Passes a signal with no wire between the two sides.', [pin('A', -2, -1, 'A', 'LED +'), pin('K', -2, 1, 'K', 'LED −'), pin('C', 2, -1, 'C', 'Collector'), pin('E', 2, 1, 'E', 'Emitter')], {
  prefix: 'OK', w: 0.2, a: 0.05, vmax: 35,
  prims: (c) => [{ t: 'DV', p: { A: 'A', K: 'K' }, v: 1.2 }, { t: 'NPN', p: { B: 'BX', C: 'C', E: 'E' }, v: 100 }, { t: 'ISRC', p: { A: 'C', B: 'BX' }, v: Math.min(5e-4, Math.max(0, c.state?.iDV ?? 0) * 0.01) }, { t: 'R', p: { A: 'E', B: '0' }, v: 1e8 }],
  measure: (v, c) => ({ v: v.A - v.K, i: c.state?.iDV ?? 0 }),
  draw: (c) => { const on = (c?.state?.iDV ?? 0) > 0.001; return `<path d="M-56 -28H-36M-56 28H-36M36 -28H56M36 28H56" ${S}/><rect x="-40" y="-40" width="80" height="80" rx="5" fill="#F3F4F6" ${S}/><path d="M-36 -28H-22V-8M-36 28H-22V9M-31 -8H-13L-22 7ZM-31 8H-13" ${S} fill="${on ? '#F87171' : 'none'}"/><path d="M36 -28H28L16 -8M36 28H28L16 8M16 -14V14" ${S} fill="none"/><path d="M-6 -5H6M3 -8L7 -5L3 -2M-6 5H6M3 2L7 5L3 8" stroke="${on ? '#DC2626' : INK}" stroke-width="2" fill="none"/>`; },
});

// =================== ANALOG CHIPS ===================
const amp = (label: string) => () => `<path d="M-56 -28H-30M-56 28H-30M34 0H56" ${S}/><path d="M-32 -46V46L40 0Z" fill="#E0E7FF" ${S}/><text x="-22" y="-20" font-size="18" font-weight="700" fill="${INK}">+</text><text x="-22" y="34" font-size="18" font-weight="700" fill="${INK}">−</text><text x="-4" y="5" text-anchor="middle" font-size="12" font-weight="700" fill="${INK}">${label}</text>`;
const ampPins = [pin('INP', -2, -1, '+', 'Non-inverting input (+)'), pin('INN', -2, 1, '−', 'Inverting input (−)'), pin('OUT', 2, 0, 'OUT', 'Output')];
part('OPAMP5', 'Chips', 'Rail Op-Amp', 'Single-supply op-amp (MCP6002)', 'An op-amp that runs on 5V. Its output can reach almost 0V and 5V, and no further.', ampPins, {
  prefix: 'U', prims: () => [{ t: 'OPA', p: { INP: 'INP', INN: 'INN', OUT: 'OUT' }, v: 20000, v2: 5 }], measure: (_v, c) => ({ v: 0.5, i: c.state?.iOA ?? 0 }), a: 0.04, draw: amp('5V'),
});
part('COMP', 'Chips', 'Comparator', 'Comparator (push-pull)', 'Answers one question: is + higher than −? Output is 5V for yes, 0V for no. Works with feedback for a clean snap.', ampPins, {
  prefix: 'U', prims: (c) => [{ t: 'VSRC', p: { P: 'OUT', N: '0' }, v: c.state?.on === 1 ? 5 : 0, v2: 25 }, { t: 'R', p: { A: 'INP', B: 'INN' }, v: 1e8 }],
  post: (c) => { const d = (c.pinVoltages.INP ?? 0) - (c.pinVoltages.INN ?? 0); if (Math.abs(d) > 0.0005) (c.state ??= {}).on = d > 0 ? 1 : 0; }, measure: (v, c) => ({ v: 0.2, i: ((c.state?.on === 1 ? 5 : 0) - v.OUT) / 25 }), draw: amp('CMP'),
});
part('INAMP', 'Chips', 'Instrument Amp', 'Instrumentation amplifier', 'Amplifies only the difference between two wires and ignores noise on both. Used for strain gauges and heart monitors.', ampPins, {
  prefix: 'U', unit: '× gain', val: [10, 1, 500, 1], log: true, prims: (c) => [{ t: 'OPL', p: { INP: 'INP', INN: 'INN', OUT: 'OUT' }, v: c.value, v2: 12 }], measure: (_v, c) => ({ v: 0.5, i: c.state?.iOA ?? 0 }), a: 0.04, draw: amp('IA'),
});
part('AMP386', 'Chips', 'Audio Amp', 'LM386 style audio amplifier', 'Boosts a small audio signal 20 times with enough muscle to move a speaker.', ampPins, {
  prefix: 'U', unit: '× gain', val: [20, 10, 200, 5], w: 3, theta: 20, prims: (c) => [{ t: 'OPL', p: { INP: 'INP', INN: 'INN', OUT: 'OUT' }, v: c.value, v2: 6 }], measure: (_v, c) => ({ v: 0.5, i: c.state?.iOA ?? 0 }), a: 1, draw: amp('386'),
});
const hi = (c: CircuitComponent, p: string) => (c.pinVoltages[p] ?? 0) >= 1.8;
part('HBRIDGE', 'Chips', 'Motor Driver', 'H-bridge motor driver (DRV8871)', 'Four switches around a motor. IN1 spins it one way, IN2 the other, so logic pins can control direction.', [pin('VM', -3, -2, 'VM', 'Motor supply'), pin('IN1', -3, -1, 'IN1', 'Forward'), pin('IN2', -3, 1, 'IN2', 'Reverse'), pin('GND', -3, 2, 'GND', 'Ground'), pin('O1', 3, -1, 'O1', 'Motor'), pin('O2', 3, 1, 'O2', 'Motor')], {
  prefix: 'DRV', w: 4, vmax: 30, box: [62, 72],
  prims: (c) => { const a = hi(c, 'IN1'), b = hi(c, 'IN2'); return [['O1', a], ['O2', b]].flatMap(([o, h]) => [{ t: 'R', p: { A: 'VM', B: o as string }, v: h ? 0.3 : 1e8 }, { t: 'R', p: { A: 'GND', B: o as string }, v: h ? 1e8 : 0.3 }]).concat([{ t: 'R', p: { A: 'IN1', B: 'GND' }, v: 1e5 }, { t: 'R', p: { A: 'IN2', B: 'GND' }, v: 1e5 }]); },
  measure: (v, c) => { const d = Math.min(Math.abs(v.VM - v.O1), Math.abs(v.O1 - v.GND)); return { v: d, i: d / 0.3 }; },
});

// =================== LOGIC ===================
const any = (b: number[]) => (b.some(Boolean) ? 1 : 0);
const all = (b: number[]) => (b.every(Boolean) ? 1 : 0);
const num = (b: number[]) => b.reduce((a, x, i) => a + (x << i), 0);
const bin = (n: number, w: number) => Array.from({ length: w }, (_, i) => (n >> i) & 1);
const edge = (b: number[], p: number[], i: number) => b[i] === 1 && p[i] === 0;
const gateShape = (d: string, bub: boolean, label = '') => () => `<path d="M-56 -28H-22M-56 28H-22${bub ? 'M38 0H56' : 'M28 0H56'}" ${S}/><path d="${d}" fill="#EFF6FF" ${S}/>${bub ? `<circle cx="33" r="5" fill="#fff" ${S}/>` : ''}${label ? txt(label, 5, 13) : ''}`;
const AND_D = 'M-28 -40H-4A40 40 0 0 1 -4 40H-28Z';
const OR_D = 'M-32 -40C6 -40 20 -18 28 0C20 18 6 40 -32 40C-18 14 -18 -14 -32 -40Z';
const g1 = (type: string, label: string, title: string, tip: string, pins: PinDef[], f: (b: number[], s: St) => number, draw: ExtraPart['draw'], clock?: NonNullable<ExtraPart['logic']>['clock']) =>
  part(type, 'Logic', label, title, tip, pins, { prefix: 'U', w: 0.25, vmax: 14, logic: { in: pins.slice(0, -1).map((p) => p.id), out: ['Y'], f: (b, s) => [f(b, s)], clock }, draw });
const in2 = [pin('A', -2, -1), pin('B', -2, 1), pin('Y', 2, 0, 'Y', 'Output')];
const in3 = [pin('A', -2, -1), pin('B', -2, 0), pin('C', -2, 1), pin('Y', 2, 0, 'Y', 'Output')];
const in1 = [pin('A', -2, 0), pin('Y', 2, 0, 'Y', 'Output')];
const buf = (bub: boolean, mark = '') => () => `<path d="M-56 0H-24M${bub ? 32 : 22} 0H56" ${S}/><path d="M-24 -26V26L22 0Z" fill="#EFF6FF" ${S}/>${bub ? `<circle cx="27" r="5" fill="#fff" ${S}/>` : ''}${mark}`;
g1('XNOR', 'XNOR', 'XNOR gate', 'Outputs 1 when both inputs match. A one-bit equality check.', in2, (b) => (b[0] === b[1] ? 1 : 0), () => gateShape(OR_D, true)() + `<path d="M-40 -40C-26 -14 -26 14 -40 40" ${S} fill="none"/>`);
g1('BUF', 'Buffer', 'Buffer', 'Copies its input. Used to give a weak signal more strength.', in1, (b) => b[0], buf(false));
const mid3 = `<path d="M-56 0H-20" ${S}/>`;
g1('AND3', 'AND 3', '3-input AND gate', 'Outputs 1 only when all three inputs are 1.', in3, all, () => mid3 + gateShape(AND_D, false)());
g1('OR3', 'OR 3', '3-input OR gate', 'Outputs 1 when any of its three inputs is 1.', in3, any, () => mid3 + gateShape(OR_D, false)());
g1('NAND3', 'NAND 3', '3-input NAND gate', 'Outputs 0 only when all three inputs are 1.', in3, (b) => 1 - all(b), () => mid3 + gateShape(AND_D, true)());
g1('NOR3', 'NOR 3', '3-input NOR gate', 'Outputs 1 only when all three inputs are 0.', in3, (b) => 1 - any(b), () => mid3 + gateShape(OR_D, true)());
part('SCHMITT', 'Logic', 'Schmitt NOT', 'Schmitt trigger inverter (74HC14)', 'An inverter with two different switching points (1.7V and 3.3V), so slow or noisy signals flip it cleanly. One resistor and one capacitor make it an oscillator.', in1, {
  prefix: 'U', w: 0.25, vmax: 14,
  prims: (c) => [{ t: 'VSRC', p: { P: 'Y', N: '0' }, v: c.state?.hi === 1 ? 0 : 5, v2: 25 }, { t: 'R', p: { A: 'A', B: '0' }, v: 1e8 }],
  post: (c) => { const s = (c.state ??= {}); const a = c.pinVoltages.A ?? 0; if (a > 3.3) s.hi = 1; else if (a < 1.7) s.hi = 0; },
  measure: (v, c) => ({ v: 0.2, i: ((c.state?.hi === 1 ? 0 : 5) - v.Y) / 25 }),
  draw: buf(true, `<path d="M-18 7H-8V-7H0M-12 7H-4V-7" stroke="${INK}" stroke-width="2" fill="none"/>`),
});
part('TRIBUF', 'Logic', 'Tri-State', 'Tri-state buffer', 'Copies its input while EN is 1. When EN is 0 it lets go of the wire, so many chips can share one line.', [pin('A', -2, 0), pin('EN', 0, 2, 'EN', 'Enable'), pin('Y', 2, 0, 'Y', 'Output')], {
  prefix: 'U', w: 0.25, vmax: 14, logic: { in: ['A', 'EN'], out: ['Y'], f: (b) => [b[0]], oe: (b) => b[1] === 1 }, draw: () => `<path d="M0 13V56" ${S}/>` + buf(false)(),
});
/** chips drawn as a labelled block */
const chip = (type: string, label: string, title: string, tip: string, l: string[], r: string[], f: (b: number[], s: St, c: CircuitComponent) => number[], clock?: NonNullable<ExtraPart['logic']>['clock'], o: Partial<Opt> = {}) => {
  const ids = (a: string[]) => a.map((x) => x.split('|')[0]);
  part(type, 'Logic', label, title, tip, chipPins(l, r), { prefix: 'U', w: 0.4, vmax: 14, logic: { in: ids(l), out: ids(r), f, clock }, ...o });
};
chip('MUX2', '2:1 Selector', '2-to-1 multiplexer', 'S picks which input reaches the output. S = 0 gives A, S = 1 gives B.', ['A', 'B', 'S|Select'], ['Y'], (b) => [b[2] ? b[1] : b[0]]);
chip('MUX4', '4:1 Selector', '4-to-1 multiplexer', 'Two select bits pick one of four inputs.', ['D0', 'D1', 'D2', 'D3', 'S0', 'S1'], ['Y'], (b) => [b[num(b.slice(4))]]);
chip('DEC2', '2:4 Decoder', '2-to-4 decoder', 'Turns a 2-bit number into one of four lines. Used to pick which memory chip is listening.', ['A0', 'A1', 'EN|Enable'], ['Y0', 'Y1', 'Y2', 'Y3'], (b) => [0, 1, 2, 3].map((i) => (b[2] && num(b.slice(0, 2)) === i ? 1 : 0)));
chip('DEC3', '3:8 Decoder', '3-to-8 decoder (74HC138 style)', 'Turns a 3-bit number into one of eight lines.', ['A0', 'A1', 'A2', 'EN|Enable'], ['Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7'], (b) => bin(b[3] ? 1 << num(b.slice(0, 3)) : 0, 8));
chip('ENC4', '4:2 Encoder', '4-to-2 priority encoder', 'Says which input is on, as a 2-bit number. If several are on, the highest wins. V says at least one is on.', ['D0', 'D1', 'D2', 'D3'], ['A0', 'A1', 'V|Valid'], (b) => { const n = b.lastIndexOf(1); return n < 0 ? [0, 0, 0] : [n & 1, n >> 1, 1]; });
chip('HADD', 'Half Adder', 'Half adder', 'Adds two bits. S is the sum bit, C is the carry.', ['A', 'B'], ['S|Sum', 'C|Carry'], (b) => [b[0] ^ b[1], b[0] & b[1]]);
chip('FADD', 'Full Adder', 'Full adder', 'Adds two bits plus a carry from the column before.', ['A', 'B', 'CI|Carry in'], ['S|Sum', 'CO|Carry out'], (b) => bin(b[0] + b[1] + b[2], 2));
chip('ADD4', '4-bit Adder', '4-bit adder (74HC283)', 'Adds two 4-bit numbers. Chain the carry pins to add bigger ones.', ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'CI|Carry in'], ['S0', 'S1', 'S2', 'S3', 'CO|Carry out'], (b) => bin(num(b.slice(0, 4)) + num(b.slice(4, 8)) + b[8], 5));
chip('CMP4', '4-bit Compare', '4-bit comparator', 'Compares two 4-bit numbers and says greater, equal or less.', ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3'], ['GT|A > B', 'EQ|A = B', 'LT|A < B'], (b) => { const a = num(b.slice(0, 4)), c = num(b.slice(4)); return [+(a > c), +(a === c), +(a < c)]; });
chip('ALU4', '4-bit ALU', '4-bit arithmetic logic unit', 'The heart of a processor. OP picks the job: 0 add, 1 subtract, 2 AND, 3 OR. Z lights when the answer is zero.', ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'OP0', 'OP1'], ['F0', 'F1', 'F2', 'F3', 'C|Carry', 'Z|Zero'], (b) => { const a = num(b.slice(0, 4)), c = num(b.slice(4, 8)), op = num(b.slice(8)); const r = op === 0 ? a + c : op === 1 ? a + (15 - c) + 1 : op === 2 ? a & c : a | c; return [...bin(r, 5), +((r & 15) === 0)]; });
const store = (k: string) => (b: number[], s: St) => [s[k] ?? 0, 1 - (s[k] ?? 0)];
chip('DLATCH', 'D Latch', 'D latch', 'While EN is 1, Q follows D. When EN drops, Q freezes.', ['D', 'EN|Enable'], ['Q', 'NQ|Not Q'], store('q'), (b, _p, s) => { if (b[1]) s.q = b[0]; });
chip('TFF', 'T Flip-Flop', 'Toggle flip-flop', 'If T is 1, the output flips on each clock tick. This halves the clock speed.', ['T', 'CLK'], ['Q', 'NQ|Not Q'], store('q'), (b, p, s) => { if (edge(b, p, 1) && b[0]) s.q = 1 - (s.q ?? 0); });
chip('JKFF', 'JK Flip-Flop', 'JK flip-flop', 'On a clock tick: J sets, K clears, both together toggle.', ['J', 'CLK', 'K'], ['Q', 'NQ|Not Q'], store('q'), (b, p, s) => { if (!edge(b, p, 1)) return; if (b[0] && b[2]) s.q = 1 - (s.q ?? 0); else if (b[0]) s.q = 1; else if (b[2]) s.q = 0; });
chip('REG4', '4-bit Register', '4-bit register', 'Four flip-flops with a load pin. Saves a number on the clock tick when LD is 1.', ['D0', 'D1', 'D2', 'D3', 'LD|Load', 'CLK', 'RST|Reset'], ['Q0', 'Q1', 'Q2', 'Q3'], (_b, s) => bin(s.n ?? 0, 4), (b, p, s) => { if (b[6]) s.n = 0; else if (edge(b, p, 5) && b[4]) s.n = num(b.slice(0, 4)); });
chip('UPDN4', 'Up/Down Counter', '4-bit up/down counter', 'Counts up when UP is 1 and down when it is 0.', ['CLK', 'UP', 'RST|Reset'], ['Q0', 'Q1', 'Q2', 'Q3'], (_b, s) => bin(s.n ?? 0, 4), (b, p, s) => { if (b[2]) s.n = 0; else if (edge(b, p, 0)) s.n = ((s.n ?? 0) + (b[1] ? 1 : 15)) & 15; });
chip('BCD', 'Decade Counter', 'Decade counter (0 to 9)', 'Counts 0 to 9 then wraps. CO ticks when it wraps, so you can chain digits.', ['CLK', 'RST|Reset'], ['Q0', 'Q1', 'Q2', 'Q3', 'CO|Carry out'], (_b, s) => [...bin(s.n ?? 0, 4), +((s.n ?? 0) < 5)], (b, p, s) => { if (b[1]) s.n = 0; else if (edge(b, p, 0)) s.n = ((s.n ?? 0) + 1) % 10; });
chip('CD4017', 'Chaser', '4017 decade sequencer', 'Lights one output at a time, stepping on every clock tick. The classic LED chaser chip.', ['CLK', 'RST|Reset', 'EN|Hold when 1'], ['Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7', 'Y8', 'Y9'], (_b, s) => bin(1 << (s.n ?? 0), 10), (b, p, s) => { if (b[1]) s.n = 0; else if (edge(b, p, 0) && !b[2]) s.n = ((s.n ?? 0) + 1) % 10; });
chip('HC595', '8-bit Shift Out', '74HC595 shift register', 'Send 8 bits down one wire, then show them all at once. Turns 3 pins into 8.', ['SER|Serial data', 'SCK|Shift clock', 'RCK|Output latch', 'CLR|Clear when 1'], ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'], (_b, s) => bin(s.out ?? 0, 8), (b, p, s) => { if (b[3]) s.sh = 0; else if (edge(b, p, 1)) s.sh = (((s.sh ?? 0) << 1) | b[0]) & 255; if (edge(b, p, 2)) s.out = s.sh ?? 0; });
chip('RAM16', '16x4 RAM', '16 by 4 bit RAM', 'Sixteen boxes that each hold a 4-bit number. The address picks a box, WE and a clock tick write to it.', ['A0', 'A1', 'A2', 'A3', 'D0', 'D1', 'D2', 'D3', 'WE|Write', 'CLK'], ['Q0', 'Q1', 'Q2', 'Q3'], (b, s) => bin(s[`m${num(b.slice(0, 4))}`] ?? 0, 4), (b, p, s) => { if (edge(b, p, 9) && b[8]) s[`m${num(b.slice(0, 4))}`] = num(b.slice(4, 8)); });
chip('RNG', 'Random Bits', 'Random bit generator (LFSR)', 'A shift register with feedback that looks random. Gives a new 4-bit number every tick.', ['CLK'], ['Q0', 'Q1', 'Q2', 'Q3'], (_b, s) => bin(s.r ?? 37, 4), (b, p, s) => { if (!edge(b, p, 0)) return; let r = s.r ?? 37; for (let i = 0; i < 4; i++) r = ((r << 1) | (((r >> 6) ^ (r >> 5)) & 1)) & 127; s.r = r || 37; });
part('DAC4', 'Chips', '4-bit DAC', 'Digital to analog converter', 'Turns a 4-bit number into a voltage: 0 is 0V, 15 is 5V.', chipPins(['D0', 'D1', 'D2', 'D3'], ['OUT']), { prefix: 'U', vmax: 14, logic: { in: ['D0', 'D1', 'D2', 'D3'], out: ['OUT'], analog: true, f: (b) => [(num(b) / 15) * 5] } });
part('ADC4', 'Chips', '4-bit ADC', 'Analog to digital converter', 'Measures a 0V to 5V signal and reports it as a 4-bit number.', chipPins(['IN'], ['D0', 'D1', 'D2', 'D3']), {
  prefix: 'U', vmax: 14, logic: { in: [], out: ['D0', 'D1', 'D2', 'D3'], f: (_b, _s, c) => bin(Math.max(0, Math.min(15, Math.round(((c.pinVoltages.IN ?? 0) / 5) * 15))), 4) },
});
part('ONESHOT', 'Chips', 'Timer Pulse', 'One-shot pulse timer', 'One press in, one clean pulse out. The slider sets how long the pulse lasts.', chipPins(['TRG|Trigger'], ['Q|Pulse out']), {
  prefix: 'U', unit: 's', val: [0.5, 0.05, 3, 0.05], vmax: 14, logic: { in: ['TRG'], out: ['Q'], f: (_b, s) => [(s.left ?? 0) > 0 ? 1 : 0], clock: (b, p, s, c) => { if (edge(b, p, 0)) s.left = c.value; } }, post: (c, dt) => { const s = (c.state ??= {}); s.left = Math.max(0, (s.left ?? 0) - dt); },
});

// =================== METERS ===================
const si = (x: number, u: string) => { const a = Math.abs(x); return a >= 1 ? `${x.toFixed(2)} ${u}` : a >= 1e-3 ? `${(x * 1e3).toFixed(1)} m${u}` : a >= 1e-6 ? `${(x * 1e6).toFixed(0)} µ${u}` : `0 ${u}`; };
const meter = (sym: string, col: string, val: (c: CircuitComponent) => string) => (c: CircuitComponent | null) =>
  `${lead2(40)}<rect x="-42" y="-30" width="84" height="60" rx="8" fill="${col}" ${S}/><rect x="-35" y="-23" width="70" height="26" rx="3" fill="#D9F99D" ${S}/>${txt(c ? val(c) : sym, -5, 14)}${txt(sym, 22, 15, '#fff')}`;
part('VMETER', 'Meters', 'Voltmeter', 'Voltmeter', 'Shows the voltage between its legs. Connect it across a part, side by side.', H2('+ probe', '− probe'), { prefix: 'VM', w: 100, vmax: 1000, ...res(() => 1e7), draw: meter('V', '#B91C1C', (c) => si((c.pinVoltages.A ?? 0) - (c.pinVoltages.B ?? 0), 'V')) });
part('AMETER', 'Meters', 'Ammeter', 'Ammeter', 'Shows the current flowing through it. Put it in the path, like a toll gate. Across a battery it is a dead short.', H2('In', 'Out'), { prefix: 'AM', w: 100, vmax: 1000, ...res(() => 0.01), draw: meter('A', '#1D4ED8', (c) => si(c.branchCurrent ?? 0, 'A')) });
part('FREQ', 'Meters', 'Frequency Meter', 'Frequency counter', 'Counts how many times per second a signal crosses halfway.', H2('Signal', 'Ground'), {
  prefix: 'FM', w: 100, vmax: 1000, ...res(() => 1e7),
  post: (c, dt) => { const s = (c.state ??= {}); const v = (c.pinVoltages.A ?? 0) - (c.pinVoltages.B ?? 0); s.t = (s.t ?? 0) + dt; s.max = Math.max(v, (s.max ?? v) - dt * 2); s.min = Math.min(v, (s.min ?? v) + dt * 2); const mid = (s.max + s.min) / 2; const h = s.max - s.min > 0.2 ? (v > mid + 0.05 ? 1 : v < mid - 0.05 ? 0 : (s.h ?? 0)) : 0; if (h && !s.h) { if (s.last !== undefined) s.hz = 1 / Math.max(1e-6, s.t - s.last); s.last = s.t; } s.h = h; if (s.last !== undefined && s.t - s.last > 4) s.hz = 0; },
  draw: meter('Hz', '#7C3AED', (c) => `${(c.state?.hz ?? 0).toFixed(1)} Hz`),
});
part('PROBE1', 'Meters', 'Logic Probe', 'Logic probe', 'Touch it to a wire: red for 1, green for 0.', [pin('A', -2, 0, 'IN', 'Probe tip')], {
  prefix: 'LP', logic: { in: ['A'], out: [], f: (b, s) => { s.hi = b[0]; return []; } }, draw: (c) => `<path d="M-56 0H-20" ${S}/><circle r="22" fill="${c?.state?.hi ? '#EF4444' : '#22C55E'}" ${S}/>${txt(c?.state?.hi ? '1' : '0', 7, 20, '#fff')}`,
});

// =================== groups, drawing, palette ===================
export const GROUPS = ['Power', 'Basics', 'Inputs', 'Sensors', 'Outputs', 'Semiconductors', 'Logic', 'Chips', 'Meters'];
const CORE_GROUP: Record<string, string> = {
  VDC: 'Power', VAC: 'Power', GND: 'Power', R: 'Basics', C: 'Basics', L: 'Basics', POT: 'Basics', FUSE: 'Basics', SW: 'Inputs', LOGIC_IN: 'Inputs', CLK: 'Inputs',
  LED: 'Outputs', BUZZER: 'Outputs', SEG7: 'Outputs', DIODE: 'Semiconductors', ZENER: 'Semiconductors', NPN: 'Semiconductors', PNP: 'Semiconductors', NMOS: 'Semiconductors',
  OPAMP: 'Chips', FPGA: 'Chips', ARDUINO: 'Chips', IC555: 'Chips',
};
export const groupOf = (type: string) => EXTRA[type]?.group ?? CORE_GROUP[type] ?? 'Logic';

/** Block drawing for any chip that has no drawing of its own. */
export function chipSvg(pins: PinDef[], label: string, c: CircuitComponent | null): string {
  const ys = pins.map((p) => p.dy);
  const top = Math.min(...ys) * 28 - 22;
  const bot = Math.max(...ys) * 28 + 22;
  const w = 58;
  return `<rect x="${-w}" y="${top}" width="${2 * w}" height="${bot - top}" rx="6" fill="#24292F" ${S}/><path d="M-9 ${top}a9 9 0 0 0 18 0" fill="#57606A"/>${pins
    .map((p) => {
      const l = p.dx < 0;
      const y = p.dy * 28;
      const on = c && (c.pinVoltages[p.id] ?? 0) > 2.2;
      return `<path d="M${l ? -84 : w} ${y}H${l ? -w : 84}" ${S}/><circle cx="${l ? -w + 8 : w - 8}" cy="${y}" r="3.4" fill="${on ? '#F87171' : '#57606A'}"/><text x="${l ? -w + 16 : w - 16}" y="${y + 4.5}" text-anchor="${l ? 'start' : 'end'}" font-size="13" font-weight="700" fill="#fff">${p.label}</text>`;
    })
    .join('')}${`<text x="0" y="${bot + 17}" text-anchor="middle" font-size="13" font-weight="700" fill="${INK}">${label}</text>`}`;
}
export function extraSvg(type: string, c: CircuitComponent | null): string {
  const p = EXTRA[type];
  if (!p) return '';
  return p.draw ? p.draw(c) : chipSvg(p.item.pins, p.item.label, c);
}
/** half-extents in px, used for selection boxes, labels and thumbnails */
export function extentOf(pins: PinDef[]): { l: number; r: number; t: number; b: number } {
  const xs = pins.map((p) => p.dx * 28), ys = pins.map((p) => p.dy * 28);
  return { l: Math.min(-46, ...xs) - 4, r: Math.max(46, ...xs) + 4, t: Math.min(-34, ...ys.map((y) => y - 24)), b: Math.max(34, ...ys.map((y) => y + 24)) };
}
export function primaryVoltage(c: CircuitComponent): number {
  const p = EXTRA[c.type];
  const v = c.pinVoltages;
  if (!p) return 0;
  if (p.source) return (v.POS ?? 0) - (v.NEG ?? 0);
  for (const k of ['OUT', 'Y', 'Q', 'Q0', 'S', 'S0', 'F0', 'O1', 'NO', 'C', 'D']) if (v[k] !== undefined) return v[k];
  return (v.A ?? 0) - (v.B ?? v.K ?? 0);
}
