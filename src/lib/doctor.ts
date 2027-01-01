import { getCatalogItem, getComponentPins } from './catalog.ts';
import { EXTRA } from './moreParts.ts';
import type { CircuitComponent, CustomChipDefinition, Wire } from './types.ts';

export interface Finding {
  level: 'bad' | 'warn' | 'tip';
  title: string;
  text: string;
  compId?: string;
  fix?: { label: string; run: (cs: CircuitComponent[]) => CircuitComponent[] };
}
const mA = (i: number) => `${(Math.abs(i) * 1000).toFixed(Math.abs(i) < 0.01 ? 1 : 0)} mA`;
const E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
/** next standard resistor value at or above r */
export function nextStandard(r: number): number {
  for (let d = 1; d < 1e7; d *= 10) for (const e of E12) if (e * d >= r * 0.999) return e * d;
  return r;
}
export const ohms = (r: number) => (r >= 1e6 ? `${+(r / 1e6).toFixed(2)}MΩ` : r >= 1000 ? `${+(r / 1000).toFixed(2)}kΩ` : `${Math.round(r)}Ω`);
const isLed = (c: CircuitComponent) => c.type === 'LED' || /^LED_/.test(c.type);
const isSource = (c: CircuitComponent) => c.type === 'VDC' || c.type === 'VAC' || !!EXTRA[c.type]?.source;
const revive = (c: CircuitComponent): CircuitComponent => ({ ...c, blown: false, failureReason: undefined, tempC: 25, stressRatio: 0 });

/** Look at a running circuit and say, in plain words with real numbers, what is wrong and how to fix it. */
export function diagnose(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[] = []): Finding[] {
  const out: Finding[] = [];
  if (!cs.length) return out;
  const name = (c: CircuitComponent) => c.label;
  const byId = new Map(cs.map((c) => [c.id, c]));
  const wired = new Set(ws.flatMap((w) => [`${w.fromCompId}.${w.fromPinId}`, `${w.toCompId}.${w.toPinId}`]));
  // nets
  const par = new Map<string, string>();
  const root = (k: string): string => { let p = k; while (par.get(p) !== undefined && par.get(p) !== p) p = par.get(p)!; return p; };
  const join = (a: string, b: string) => { const x = root(a), y = root(b); if (x !== y) par.set(x, y); };
  ws.forEach((w) => join(`${w.fromCompId}.${w.fromPinId}`, `${w.toCompId}.${w.toPinId}`));
  cs.filter((c) => c.type === 'GND').forEach((c) => join(`${c.id}.GND`, '#gnd'));
  const on = (c: CircuitComponent, p: string) => root(`${c.id}.${p}`);
  const neighbours = (c: CircuitComponent) => {
    const nets = new Set(getComponentPins(c, chips).map((p) => on(c, p.id)));
    return cs.filter((o) => o !== c && getComponentPins(o, chips).some((p) => nets.has(on(o, p.id))));
  };
  const sources = cs.filter(isSource);
  const supply = Math.max(0, ...cs.map((c) => (c.type === 'ARDUINO' || c.type === 'LOGIC_IN' || c.type === 'CLK' || getCatalogItem(c.type).category === 'digital' ? (c.type === 'GND' ? 0 : 5) : isSource(c) ? Math.abs((c.pinVoltages.POS ?? 0) - (c.pinVoltages.NEG ?? 0)) : 0)));

  for (const c of cs.filter((q) => q.blown)) {
    // a resistor that died alongside its LED is one problem, not two
    if (c.type === 'R' && neighbours(c).some((o) => o.blown && isLed(o))) continue;
    const why = c.failureReason ?? '';
    const got = /([\d.]+)(mA|mW|V)\b/.exec(why);
    const cat = getCatalogItem(c.type);
    if (isLed(c)) {
      const series = neighbours(c).find((o) => o.type === 'R' || o.type === 'RHEO');
      const need = nextStandard(Math.max(1, supply - c.value) / 0.015);
      out.push({
        level: 'bad', compId: c.id, title: `${name(c)} burned out`,
        text: `It got ${got && got[2] === 'mA' ? `${Math.round(Number(got[1]))} mA` : 'far too much current'} and can only take ${mA(cat.maxCurrentA ?? 0.03)}. ${series ? `${name(series)} is ${ohms(series.value)}, which is too small` : 'Nothing was holding the current back'}. With a ${supply.toFixed(supply % 1 ? 1 : 0)}V supply, use about ${ohms(need)}: (${supply.toFixed(1)} − ${c.value.toFixed(1)}) ÷ 0.015 A.`,
        fix: series ? { label: `Set ${name(series)} to ${ohms(need)} and replace ${name(c)}`, run: (l) => l.map((q) => (q.id === series.id ? { ...revive(q), value: need } : q.id === c.id ? revive(q) : q)) } : undefined,
      });
    } else if (c.type === 'FUSE') {
      out.push({ level: 'bad', compId: c.id, title: `${name(c)} did its job`, text: `More than ${mA(c.value)} tried to get through, so the fuse broke the circuit before anything else could burn. Find what is drawing too much, then replace it.`, fix: { label: 'Replace fuse', run: (l) => l.map((q) => (q.id === c.id ? revive(q) : q)) } });
    } else if (c.type === 'R') {
      out.push({ level: 'bad', compId: c.id, title: `${name(c)} overheated`, text: `It had to turn ${got && got[2] === 'mW' ? `${(Number(got[1]) / 1000).toFixed(2)} W` : 'too much power'} into heat, and a small resistor can only manage 0.25 W. Use a bigger value, or swap in a Power Resistor from Basics.`, fix: { label: 'Replace it', run: (l) => l.map((q) => (q.id === c.id ? { ...revive(q), value: Math.max(q.value, nextStandard((supply * supply) / 0.2)) } : q)) } });
    } else {
      const kind = /VOLTAGE/.test(why) ? `saw ${got?.[1] ?? 'too many'} V and is rated for ${cat.maxVoltageV} V` : /CURRENT/.test(why) ? `carried ${got?.[1] ?? 'too many'} mA and is rated for ${mA(cat.maxCurrentA ?? 0)}` : /POWER/.test(why) ? `was turning ${got ? (Number(got[1]) / 1000).toFixed(2) : 'too many'} W into heat and can handle ${cat.maxPowerW} W` : 'got too hot';
      out.push({ level: 'bad', compId: c.id, title: `${name(c)} burned out`, text: `The ${cat.label.toLowerCase()} ${kind}. Lower the supply voltage or add something to limit the current, then replace it.`, fix: { label: `Replace ${name(c)}`, run: (l) => l.map((q) => (q.id === c.id ? revive(q) : q)) } });
    }
  }
  for (const s of sources) {
    const i = Math.abs(s.branchCurrent ?? 0);
    const v = Math.abs((s.pinVoltages.POS ?? 0) - (s.pinVoltages.NEG ?? 0));
    const shorted = on(s, 'POS') === on(s, 'NEG') && wired.has(`${s.id}.POS`);
    if (shorted || i > 8) out.push({ level: 'bad', compId: s.id, title: `${name(s)} is short-circuited`, text: `There is a path from + to − with almost nothing in the way${shorted ? ' (they are wired straight together)' : ''}. A real battery would get dangerously hot. Put a load in that path.` });
    else if (s.value > 0 && (s.type === 'BATT9' || s.type === 'COIN' || s.type === 'AA')) {
      const emf = s.type === 'AA' ? 1.5 * s.value : s.value;
      if (v < emf * 0.8) out.push({ level: 'warn', compId: s.id, title: `${name(s)} is sagging`, text: `It should give ${emf.toFixed(1)}V but is down to ${v.toFixed(1)}V because you are drawing ${mA(i)}. The battery’s own internal resistance is eating the rest.` });
    }
  }
  for (const c of cs) {
    if (c.blown) continue;
    const pins = getComponentPins(c, chips);
    const loose = pins.filter((p) => !wired.has(`${c.id}.${p.id}`));
    if (isLed(c) || c.type === 'DIODE') {
      const v = (c.pinVoltages.A ?? 0) - (c.pinVoltages.K ?? 0);
      if (!loose.length && isLed(c) && v < -1) out.push({ level: 'warn', compId: c.id, title: `${name(c)} is in backwards`, text: `Its − leg is ${Math.abs(v).toFixed(1)}V higher than its + leg. LEDs are one-way streets, so nothing flows. Turn it round.`, fix: { label: 'Turn it round', run: (l) => l.map((q) => (q.id === c.id ? { ...q, rotation: ((q.rotation + 180) % 360) as 0 } : q)) } });
      else if (!loose.length && isLed(c) && supply > 0 && supply < c.value - 0.25 && sources.length) out.push({ level: 'warn', compId: c.id, title: `Not enough push for ${name(c)}`, text: `It needs about ${c.value.toFixed(1)}V to light and the supply only gives ${supply.toFixed(1)}V.` });
    }
    if (c.type === 'AMETER' && Math.abs(c.branchCurrent) > 5) out.push({ level: 'bad', compId: c.id, title: `${name(c)} is across the supply`, text: 'An ammeter is almost a bare wire. Put it in the path of the current, never side by side with a battery.' });
    if (c.type === 'VMETER' && !loose.length && supply > 1) {
      const d = Math.abs((c.pinVoltages.A ?? 0) - (c.pinVoltages.B ?? 0));
      const alone = ['A', 'B'].some((p) => cs.reduce((n, o) => n + getComponentPins(o, chips).filter((q) => on(o, q.id) === on(c, p)).length, 0) === 2);
      if (alone && d > supply * 0.95 && !sources.some((s) => on(s, 'POS') === on(c, 'A') && on(s, 'NEG') === on(c, 'B')) && neighbours(c).some((o) => o.type === 'R')) out.push({ level: 'tip', compId: c.id, title: `${name(c)} may be in the path`, text: 'A voltmeter barely lets any current through. Connect it side by side with a part, not in line with it.' });
    }
    if (pins.length <= 3 && c.type !== 'GND' && loose.length && loose.length < pins.length && !/^(VMETER|FREQ|PROBE1|POT|SPDT|LOGIC_IN|CLK)$/.test(c.type))
      out.push({ level: 'tip', compId: c.id, title: `${name(c)} has a loose end`, text: `Pin ${loose.map((p) => p.label).join(' and ')} is not connected, so no current can pass through it.` });
  }
  const floating = sources.filter((s) => wired.has(`${s.id}.NEG`) && cs.some((c) => c.type === 'GND' || c.type === 'ARDUINO' || c.type === 'IC555') && root(`${s.id}.NEG`) !== root('#gnd') && !cs.some((c) => (c.type === 'ARDUINO' || c.type === 'IC555') && on(c, 'GND') === on(s, 'NEG')));
  for (const s of floating) if (cs.some((c) => getCatalogItem(c.type).category !== 'analog' && c.type !== 'GND') && !['BRIDGE', 'XFMR'].some((k) => cs.some((c) => c.type === k))) out.push({ level: 'warn', compId: s.id, title: `${name(s)} shares no ground`, text: 'Chips and batteries must share a 0V wire or they cannot agree what a voltage means. Connect its − end to Ground.' });
  const idle = cs.filter((c) => !getComponentPins(c, chips).some((p) => wired.has(`${c.id}.${p.id}`)));
  if (idle.length) out.push({ level: 'tip', compId: idle[0].id, title: idle.length === 1 ? `${name(idle[0])} is not wired yet` : `${idle.length} parts are not wired yet`, text: 'Drag from one white circle to another to connect them. Current needs a full loop, out of the battery and back.' });
  if (!sources.length && !cs.some((c) => /^(ARDUINO|IC555|LOGIC_IN|CLK|DIP4)$/.test(c.type))) out.push({ level: 'tip', title: 'Nothing is supplying power', text: 'Add a battery from the Power group and wire it in a loop with your parts.' });
  const rank = { bad: 0, warn: 1, tip: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]).filter((f, _i, l) => f.level !== 'tip' || l.filter((q) => q.level === 'tip').indexOf(f) < 2);
}
