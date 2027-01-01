import { getCatalogItem, getComponentPins, TRACE_COLORS, FPGA_PROFILES } from '../catalog.ts';
import { EXTRA } from '../moreParts.ts';
import type { CircuitComponent, Wire } from '../types.ts';

/** One paragraph, heading, formula or tip. Strings are paragraphs; **bold** is allowed. */
export type Block = string | { h: string } | { f: string; say?: string } | { tip: string };
export interface Step {
  say: string; // the instruction
  why?: string; // shown once the step is done: what just happened and why
  hint?: string;
  do?: string[]; // board actions that complete the step ("Do it for me")
  check?: string; // condition that proves the step is done. None = reading step with a Next button
}
export interface Quiz { q: string; a: string[]; right: number; why: string }
export interface Lesson {
  id: string;
  title: string;
  mins: number;
  goal: string;
  read: Block[];
  start: string[]; // board actions that set the scene
  steps: Step[];
  quiz: Quiz[];
  real?: string; // where this shows up in real life
  oops?: string; // the classic mistake
}
export interface Unit { id: string; title: string; blurb: string; level: 'Beginner' | 'Intermediate' | 'Advanced'; lessons: Lesson[] }
export interface Board { components: CircuitComponent[]; wires: Wire[] }

let uid = 0;
export function makePart(id: string, type: string, x: number, y: number, n = 0): CircuitComponent {
  const cat = getCatalogItem(type);
  return {
    id, type, label: id, x, y, rotation: 0, value: cat.defaultValue, param2: cat.defaultParam2,
    color: type === 'ARDUINO' ? '#008184' : TRACE_COLORS[n % TRACE_COLORS.length],
    probed: false, switchClosed: !EXTRA[type]?.offAtStart,
    fpgaProfile: type === 'FPGA' ? 'FULL-ADD' : undefined,
    fpgaLutY0: type === 'FPGA' ? FPGA_PROFILES['FULL-ADD'].lutY0 : undefined,
    fpgaLutY1: type === 'FPGA' ? FPGA_PROFILES['FULL-ADD'].lutY1 : undefined,
    pinVoltages: {}, branchCurrent: 0, power: 0, tempC: 25, stressRatio: 0, blown: false, state: {},
  };
}
/** Find a part by id, then label, then (for parts a learner added by hand) by the type the lesson expects. */
export function find(b: Board, ref: string, kinds: Record<string, string> = {}): CircuitComponent | undefined {
  return (
    b.components.find((c) => c.id === ref) ??
    b.components.find((c) => c.label === ref) ??
    (kinds[ref] ? [...b.components].reverse().find((c) => c.type === kinds[ref] && !Object.keys(kinds).some((k) => k !== ref && c.id === k)) : undefined)
  );
}
export function kindsOf(l: Lesson): Record<string, string> {
  const k: Record<string, string> = {};
  for (const a of [...l.start, ...l.steps.flatMap((s) => s.do ?? [])]) {
    const w = a.split(/\s+/);
    if (w[0] === 'add') k[w[1]] = w[2];
  }
  return k;
}
const heal = (c: CircuitComponent) => { c.blown = false; c.failureReason = undefined; c.tempC = 25; c.stressRatio = 0; };

/** Apply board actions: add, wire, unwire, set, p2, on, off, click, rot, del, fix, label, probe, lut */
export function act(b: Board, actions: string[], kinds: Record<string, string> = {}): Board {
  const out: Board = { components: b.components.map((c) => ({ ...c, pinVoltages: { ...c.pinVoltages }, state: { ...c.state } })), wires: [...b.wires] };
  const need = (ref: string) => {
    const c = find(out, ref, kinds);
    if (!c) throw new Error(`no part "${ref}"`);
    return c;
  };
  const end = (s: string) => {
    const i = s.lastIndexOf('.');
    const c = need(s.slice(0, i));
    const p = s.slice(i + 1);
    if (!getComponentPins(c, []).some((q) => q.id === p)) throw new Error(`no pin "${s}" (has ${getComponentPins(c, []).map((q) => q.id).join(' ')})`);
    return [c.id, p] as const;
  };
  for (const line of actions) {
    const w = line.trim().split(/\s+/);
    const op = w[0];
    if (op === 'add') {
      if (getCatalogItem(w[2]).type !== w[2]) throw new Error(`no part type "${w[2]}"`);
      const [x, y] = w[3].split(',').map(Number);
      const c = makePart(w[1], w[2], x, y, out.components.length);
      for (const o of w.slice(4)) {
        if (o.startsWith('r')) c.rotation = Number(o.slice(1)) as 0;
        else if (o.startsWith('p2=')) c.param2 = Number(o.slice(3));
        else if (o === 'off') c.switchClosed = false;
        else if (o === 'on') c.switchClosed = true;
        else if (o === 'probe') c.probed = true;
        else if (Number.isFinite(Number(o))) c.value = Number(o);
        else throw new Error(`bad option "${o}" in "${line}"`);
      }
      if (out.components.some((q) => q.id === c.id)) throw new Error(`duplicate id ${c.id}`);
      out.components.push(c);
    } else if (op === 'wire') {
      const [f, fp] = end(w[1]), [t, tp] = end(w[2]);
      out.wires.push({ id: `cw${++uid}`, fromCompId: f, fromPinId: fp, toCompId: t, toPinId: tp, voltage: 0, current: 0 });
    } else if (op === 'unwire') {
      const [f, fp] = end(w[1]), [t, tp] = end(w[2]);
      const same = (x: Wire) => (x.fromCompId === f && x.fromPinId === fp && x.toCompId === t && x.toPinId === tp) || (x.fromCompId === t && x.fromPinId === tp && x.toCompId === f && x.toPinId === fp);
      const n = out.wires.length;
      out.wires = out.wires.filter((x) => !same(x));
      if (n === out.wires.length) throw new Error(`no such wire: ${line}`);
    } else if (op === 'del') {
      const c = need(w[1]);
      out.components = out.components.filter((q) => q !== c);
      out.wires = out.wires.filter((x) => x.fromCompId !== c.id && x.toCompId !== c.id);
    } else {
      const c = need(w[1]);
      if (op === 'set') { c.value = Number(w[2]); heal(c); }
      else if (op === 'p2') c.param2 = Number(w[2]);
      else if (op === 'on') c.switchClosed = true;
      else if (op === 'off') c.switchClosed = false;
      else if (op === 'click') c.switchClosed = c.switchClosed === false;
      else if (op === 'rot') c.rotation = Number(w[2]) as 0;
      else if (op === 'fix') heal(c);
      else if (op === 'probe') c.probed = true;
      else if (op === 'lut') { c.fpgaLutY0 = Number(w[2]); c.fpgaLutY1 = Number(w[3] ?? 0); c.fpgaProfile = undefined; }
      else throw new Error(`unknown action "${line}"`);
    }
  }
  return out;
}

const LED_TYPES = new Set(['LED', 'LED_Y', 'LED_G', 'LED_B', 'LED_W', 'LED_UV', 'LED_IR']);
export const isLit = (c: CircuitComponent) =>
  !c.blown && (LED_TYPES.has(c.type) ? c.branchCurrent > 0.001 : c.type === 'LAMP' ? c.power > 0.1 : c.type === 'BUZZER' ? (c.state?.buzzing ?? 0) === 1 : Math.abs(c.branchCurrent) > 0.001);

/** Watches the running board so checks can ask about frequency and swing as well as instant values. */
export class Watcher {
  private h = new Map<string, { hi: boolean; rises: number[]; min: number; max: number; t0: number; pmin: number; pmax: number }>();
  t = 0;
  kinds: Record<string, string>;
  constructor(kinds: Record<string, string>) { this.kinds = kinds; }
  reset() { this.h.clear(); }
  volt(b: Board, ref: string): number | undefined {
    const i = ref.lastIndexOf('.');
    const c = find(b, ref.slice(0, i), this.kinds);
    return c?.pinVoltages[ref.slice(i + 1)];
  }
  sample(b: Board, check: string, t: number) {
    this.t = t;
    for (const c of check.split('&')) {
      const w = c.trim().split(/\s+/);
      if (w[0] !== 'freq' && w[0] !== 'swing') continue;
      const v = this.volt(b, w[1]);
      if (v === undefined) continue;
      let s = this.h.get(w[1]);
      if (!s) this.h.set(w[1], (s = { hi: false, rises: [], min: v, max: v, t0: t, pmin: v, pmax: v }));
      s.min = Math.min(s.min, v); s.max = Math.max(s.max, v);
      if (t - s.t0 > 1.2) { s.pmin = s.min; s.pmax = s.max; s.min = s.max = v; s.t0 = t; }
      const lo = Math.min(s.min, s.pmin), hiV = Math.max(s.max, s.pmax), mid = (lo + hiV) / 2, band = (hiV - lo) * 0.1;
      if (hiV - lo < 0.3) continue;
      if (!s.hi && v > mid + band) { s.hi = true; s.rises.push(t); if (s.rises.length > 4) s.rises.shift(); } else if (s.hi && v < mid - band) s.hi = false;
    }
  }
  ok(b: Board, check: string): boolean { return check.split('&').every((c) => this.one(b, c.trim())); }
  private one(b: Board, check: string): boolean {
    const w = check.split(/\s+/);
    const within = (v: number | undefined, lo: string, hi: string) => v !== undefined && Number.isFinite(v) && v >= Number(lo) && v <= Number(hi);
    const c = w[1] && !w[1].includes('.') ? find(b, w[1], this.kinds) : undefined;
    switch (w[0]) {
      case 'lit': return !!c && isLit(c);
      case 'dark': return !!c && !isLit(c);
      case 'blown': return !!c?.blown;
      case 'intact': return b.components.every((q) => !q.blown);
      case 'on': return !!c && c.switchClosed !== false;
      case 'off': return !!c && c.switchClosed === false;
      case 'has': return b.components.filter((q) => q.type === w[1]).length >= Number(w[2] ?? 1);
      case 'val': return within(c?.value, w[2], w[3]);
      case 'p2': return within(c?.param2, w[2], w[3]);
      case 'amp': return !!c && !c.blown && within(Math.abs(c.branchCurrent), w[2], w[3]);
      case 'power': return !!c && !c.blown && within(c.power, w[2], w[3]);
      case 'num': return !!c && (c.state?.[c.type === 'SEG7' ? 'hexVal' : 'bits'] ?? -1) === Number(w[2]);
      case 'state': return !!c && within(c.state?.[w[2]], w[3], w[4]);
      case 'volt': return within(this.volt(b, w[1]), w[2], w[3]);
      case 'diff': { const x = this.volt(b, w[1]), y = this.volt(b, w[2]); return x !== undefined && y !== undefined && within(x - y, w[3], w[4]); }
      case 'hi': return (this.volt(b, w[1]) ?? 0) > 2.2;
      case 'lo': { const v = this.volt(b, w[1]); return v !== undefined && v < 1; }
      case 'swing': { const s = this.h.get(w[1]); return !!s && Math.max(s.max, s.pmax) - Math.min(s.min, s.pmin) >= Number(w[2]); }
      case 'freq': { const r = this.h.get(w[1])?.rises ?? []; if (r.length < 2 || this.t - r[r.length - 1] > 3 * (r[r.length - 1] - r[r.length - 2])) return false; const n = Math.min(2, r.length - 1); return within(n / (r[r.length - 1] - r[r.length - 1 - n]), w[2], w[3]); }
      case 'join': return joined(b, this.kinds, w[1], w[2]);
      default: throw new Error(`unknown check "${check}"`);
    }
  }
}
/** Are two pins connected by wire, directly or through other pins? */
export function joined(b: Board, kinds: Record<string, string>, a: string, z: string): boolean {
  const key = (r: string) => { const i = r.lastIndexOf('.'); const c = find(b, r.slice(0, i), kinds); return c ? `${c.id}.${r.slice(i + 1)}` : null; };
  const s = key(a), e = key(z);
  if (!s || !e) return false;
  const gnd = new Set(b.components.filter((c) => c.type === 'GND').map((c) => `${c.id}.GND`));
  const seen = new Set([s]), q = [s];
  while (q.length) {
    const k = q.pop()!;
    if (k === e) return true;
    const push = (n: string) => { if (!seen.has(n)) { seen.add(n); q.push(n); } };
    if (gnd.has(k)) gnd.forEach(push);
    for (const w of b.wires) {
      const f = `${w.fromCompId}.${w.fromPinId}`, t = `${w.toCompId}.${w.toPinId}`;
      if (f === k) push(t); else if (t === k) push(f);
    }
  }
  return false;
}
