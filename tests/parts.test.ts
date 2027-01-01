import test from 'node:test';
import assert from 'node:assert/strict';
import { stepCircuitPhysics } from '../src/lib/physics.ts';
import { act, type Board } from '../src/lib/course/engine.ts';
import { CATALOG } from '../src/lib/catalog.ts';
import { EXTRA, extraSvg } from '../src/lib/moreParts.ts';
const sim = (a: string[], sec = 0.5, each?: (b: Board, t: number) => void, b0?: Board) => {
  const b = act(b0 ?? { components: [], wires: [] }, a);
  for (let t = 0; t < sec; t += 0.000625) { stepCircuitPhysics(b.components, b.wires, [], t, 0.000625); each?.(b, t); }
  return b;
};
const P = (b: Board, r: string) => { const [c, p] = r.split('.'); return b.components.find((q) => q.id === c)!.pinVoltages[p]; };
const I = (b: Board, r: string) => b.components.find((q) => q.id === r)!.branchCurrent;
const near = (x: number, y: number, tol: number, m = '') => assert.ok(Math.abs(x - y) <= tol, `${m} got ${x}, want ${y}`);
const G = ['add G GND 0,0', 'add V VDC 0,9 5', 'wire V.NEG G.GND'];
let n = 0;
const bitsIn = (pins: string[], v: number, u: string) => pins.flatMap((p, i) => { const id = `b${n++}`; return [`add ${id} LOGIC_IN 0,0 ${(v >> i) & 1 ? 'on' : 'off'}`, `wire ${id}.Y ${u}.${p}`]; });
const bitsOut = (b: Board, u: string, pins: string[]) => pins.reduce((a, p, i) => a + ((P(b, `${u}.${p}`) > 2.2 ? 1 : 0) << i), 0);
const Q = (k: string, w: number) => Array.from({ length: w }, (_, i) => k + i);

test('every part has unique pins, draws, and survives sitting alone on a board', () => {
  for (const c of CATALOG) {
    assert.equal(new Set(c.pins.map((p) => p.id)).size, c.pins.length, c.type);
    assert.equal(new Set(c.pins.map((p) => `${p.dx},${p.dy}`)).size, c.pins.length, `${c.type} pins overlap`);
    if (EXTRA[c.type]) assert.ok(!/NaN|undefined/.test(extraSvg(c.type, null)), c.type);
    const b = sim([`add X ${c.type} 5,5`, 'add G GND 0,0'], 0.05);
    for (const v of Object.values(b.components[0].pinVoltages)) assert.ok(Number.isFinite(v), c.type);
    assert.ok(!b.components[0].blown, `${c.type} blew up alone`);
    if (EXTRA[c.type]) assert.ok(!/NaN|undefined/.test(extraSvg(c.type, b.components[0])), c.type + ' live');
  }
});
test('batteries sag by their internal resistance', () => {
  const b = sim(['add B BATT9 0,0 9', 'add R PWR_R 5,0 7.5', 'wire B.POS R.A', 'wire R.B B.NEG']);
  near(P(b, 'R.A') - P(b, 'R.B'), 7.5, 0.05);
});
test('current source, solar panel', () => {
  near(I(sim(['add S IDC 0,0 10', 'add R R 5,0 100', 'wire S.POS R.A', 'wire R.B S.NEG']), 'R'), 0.01, 1e-5);
  const b = sim(['add S SOLAR 0,0 100', 'add R PWR_R 5,0 20', 'wire S.POS R.A', 'wire R.B S.NEG']);
  near(I(b, 'R'), 0.1, 0.003);
});
test('regulators hold their voltage under load, and draw that load from the input', () => {
  for (const [t, v] of [['REG5', 5], ['REG33', 3.3]] as const) {
    const b = sim(['add G GND 0,0', 'add V VDC 0,9 9', 'wire V.NEG G.GND', `add U ${t} 5,5`, 'add R PWR_R 9,9 50', 'wire V.POS U.IN', 'wire U.GND G.GND', 'wire U.OUT R.A', 'wire R.B G.GND']);
    near(P(b, 'U.OUT'), v, 0.03, t); near(I(b, 'V'), v / 50 + 0.004, 0.003, t);
  }
  const d = sim(['add G GND 0,0', 'add V VDC 0,9 5', 'wire V.NEG G.GND', 'add U REG5 5,5', 'add R R 9,9 1000', 'wire V.POS U.IN', 'wire U.GND G.GND', 'wire U.OUT R.A', 'wire R.B G.GND']);
  near(P(d, 'U.OUT'), 3, 0.1, 'dropout');
});
test('LM317 follows 1.25(1 + R2/R1)', () => {
  const b = sim(['add G GND 0,0', 'add V VDC 0,9 12', 'wire V.NEG G.GND', 'add U LM317 5,5', 'add R1 R 9,9 240', 'add R2 R 9,15 720', 'wire V.POS U.IN', 'wire U.OUT R1.A', 'wire R1.B U.ADJ', 'wire U.ADJ R2.A', 'wire R2.B G.GND']);
  near(P(b, 'U.OUT'), 5, 0.05);
});
test('buck converter trades voltage for current', () => {
  const b = sim(['add G GND 0,0', 'add V VDC 0,9 12', 'wire V.NEG G.GND', 'add U BUCK 5,5 5', 'add R PWR_R 9,9 10', 'wire V.POS U.IN', 'wire U.GND G.GND', 'wire U.OUT R.A', 'wire R.B G.GND']);
  near(P(b, 'U.OUT'), 5, 0.1); near(I(b, 'V'), 0.5 * 5 / (0.9 * 12), 0.01);
});
test('sensors', () => {
  const div = (s: string) => P(sim([...G, `add S ${s}`, 'add R R 5,5 10000', 'wire V.POS S.A', 'wire S.B R.A', 'wire R.B G.GND']), 'R.A');
  assert.ok(div('LDR 9,9 95') > 4.5 && div('LDR 9,9 0') < 0.6); near(div('NTC 9,9 25'), 2.5, 0.01); assert.ok(div('NTC 9,9 80') > 4);
  const t = (k: string) => P(sim([...G, `add S ${k}`, 'wire V.POS S.VCC', 'wire S.GND G.GND']), 'S.OUT');
  near(t('TMP36 9,9 25'), 0.75, 0.002); near(t('PIR 9,9 on'), 3.3, 0.01); near(t('PIR 9,9 off'), 0, 0.01); near(t('HALL 9,9 0'), 2.5, 0.02);
  const ph = sim([...G, 'add T PHOTOT 5,5 100', 'add R R 9,9 470', 'wire V.POS T.C', 'wire T.E R.A', 'wire R.B G.GND']); near(I(ph, 'R'), 0.005, 0.0006);
  const pd = sim([...G, 'add D PHOTOD 5,5 100', 'add R R 9,9 10000', 'wire V.POS D.K', 'wire D.A R.A', 'wire R.B G.GND']); near(P(pd, 'R.A'), 0.5, 0.02);
});
test('LED colours drop their rated voltage; RGB and traffic light work', () => {
  for (const k of ['LED_Y', 'LED_G', 'LED_B', 'LED_W', 'LED_UV']) { const b = sim([...G, `add D ${k} 5,5`, 'add R R 9,9 150', 'wire V.POS R.A', 'wire R.B D.A', 'wire D.K G.GND']); assert.ok(I(b, 'D') > 0.008 && !b.components[2].blown, k); }
  const t = sim([...G, 'add T TRAFFIC 5,5', 'wire V.POS T.G', 'wire T.K G.GND']); assert.ok((t.components[2].state!.iDV2 ?? 0) > 0.008 && (t.components[2].state!.iDV ?? 0) < 1e-4);
});
test('motor draws a surge, then settles near no-load speed; bulb warms up', () => {
  let peak = 0; const b = sim(['add B AA 0,0 4', 'add M MOTOR 5,0', 'wire B.POS M.A', 'wire M.B B.NEG'], 3, (q) => { peak = Math.max(peak, I(q, 'M')); });
  assert.ok(peak > 0.4, `peak ${peak}`); near(I(b, 'M'), 0.04, 0.01); near(b.components[1].state!.emf, 5.56, 0.2);
  const l = sim(['add B VDC 0,0 6', 'add L LAMP 5,0', 'wire B.POS L.A', 'wire L.B B.NEG']); near(I(l, 'L'), 0.3, 0.01);
});
test('relay, SPDT, buttons', () => {
  const r = (v: number) => sim(['add G GND 0,0', `add V VDC 0,9 ${v}`, 'wire V.NEG G.GND', 'add K RELAY 5,5', 'wire V.POS K.C1', 'wire K.C2 G.GND', 'add W VDC 9,9 3', 'wire W.NEG G.GND', 'wire W.POS K.COM', 'add R R 15,9 1000', 'wire K.NO R.A', 'wire R.B G.GND']);
  near(P(r(5), 'R.A'), 3, 0.01); near(P(r(1), 'R.A'), 0, 0.01);
  const s = (o: string) => sim([...G, `add S SPDT 5,5 ${o}`, 'add R R 9,9 1000', 'wire V.POS S.COM', 'wire S.T2 R.A', 'wire R.B G.GND']);
  near(P(s('off'), 'R.A'), 5, 0.01); near(P(s('on'), 'R.A'), 0, 0.01);
});
test('power transistors', () => {
  const d = (k: string, gate: string, o = 'on') => sim([...G, `add Q ${k} 9,9`, `add S LOGIC_IN 1,1 ${o}`, 'add RB R 3,3 1000', 'add L PWR_R 9,2 10', `wire S.Y RB.A`, `wire RB.B Q.${gate}`, 'wire V.POS L.A', `wire L.B Q.${gate === 'G' ? 'D' : 'C'}`, `wire Q.${gate === 'G' ? 'S' : 'E'} G.GND`]);
  assert.ok(I(d('NMOS_P', 'G'), 'L') > 0.47); assert.ok(Math.abs(I(d('NMOS_P', 'G', 'off'), 'L')) < 1e-4); assert.ok(I(d('TIP120', 'B'), 'L') > 0.35); near(I(d('TIP31', 'B'), 'L'), 0.2, 0.04);
  const p = (o: string) => sim([...G, 'add Q PMOS 9,9', `add S LOGIC_IN 1,1 ${o}`, 'add L R 9,2 100', 'wire S.Y Q.G', 'wire V.POS Q.S', 'wire Q.D L.A', 'wire L.B G.GND']);
  assert.ok(I(p('off'), 'L') > 0.048); assert.ok(Math.abs(I(p('on'), 'L')) < 1e-4);
});
test('SCR latches after the gate is released, until current stops', () => {
  let b = sim([...G, 'add Q SCR 9,9', 'add S LOGIC_IN 1,1 on', 'add RG R 3,3 100', 'add L R 9,2 100', 'add W SW 2,2', 'wire V.POS W.A', 'wire W.B L.A', 'wire L.B Q.A', 'wire Q.K G.GND', 'wire S.Y RG.A', 'wire RG.B Q.G'], 0.1);
  assert.ok(I(b, 'L') > 0.03); b = sim(['off S'], 0.1, undefined, b); assert.ok(I(b, 'L') > 0.03, 'stays latched');
  b = sim(['off W'], 0.1, undefined, b); b = sim(['on W'], 0.1, undefined, b); assert.ok(I(b, 'L') < 0.001, 'released');
});
test('bridge, transformer, optocoupler', () => {
  let lo = 9; sim(['add S VAC 0,0 9 p2=5', 'add B BRIDGE 5,5', 'add R R 9,9 1000', 'add C C 9,1 0.0005', 'wire S.POS B.AC1', 'wire S.NEG B.AC2', 'wire B.POS R.A', 'wire R.B B.NEG', 'wire B.POS C.A', 'wire C.B B.NEG', 'add G GND 1,1', 'wire B.NEG G.GND'], 1, (b, t) => { if (t > 0.5) lo = Math.min(lo, P(b, 'R.A')); }); assert.ok(lo > 6, `ripple floor ${lo}`);
  let hi = 0; sim(['add S VAC 0,0 10 p2=10', 'add T XFMR 5,5 2', 'add R R 9,9 1000', 'wire S.POS T.P1', 'wire S.NEG T.P2', 'wire T.S1 R.A', 'wire R.B T.S2'], 1, (b) => { hi = Math.max(hi, P(b, 'R.A') - P(b, 'R.B')); }); near(hi, 5, 0.1);
  const o = sim([...G, 'add O OPTO 9,9', 'add R1 R 3,3 220', 'add R2 R 9,2 10000', 'wire V.POS R1.A', 'wire R1.B O.A', 'wire O.K G.GND', 'wire V.POS R2.A', 'wire R2.B O.C', 'wire O.E G.GND']); assert.ok(P(o, 'O.C') < 0.4);
});
test('op-amps settle with feedback; comparator and Schmitt oscillator work', () => {
  for (const k of ['OPAMP', 'OPAMP5']) { const b = sim(['add G GND 0,0', 'add V VDC 0,9 0.5', 'wire V.NEG G.GND', `add U ${k} 5,5`, 'add R1 R 3,3 1000', 'add R2 R 9,9 3000', 'wire V.POS U.INP', 'wire U.OUT R2.A', 'wire R2.B U.INN', 'wire U.INN R1.A', 'wire R1.B G.GND']); near(P(b, 'U.OUT'), 2, 0.01, k); }
  const inv = sim(['add G GND 0,0', 'add V VDC 0,9 1', 'wire V.NEG G.GND', 'add U OPAMP 5,5', 'add R1 R 3,3 1000', 'add R2 R 9,9 4700', 'wire V.POS R1.A', 'wire R1.B U.INN', 'wire R2.A U.INN', 'wire R2.B U.OUT', 'wire U.INP G.GND']); near(P(inv, 'U.OUT'), -4.7, 0.04);
  let rises = 0, was = 0; sim(['add G GND 0,0', 'add U SCHMITT 5,5', 'add R R 3,3 10000', 'add C C 9,9 0.00001', 'wire U.Y R.A', 'wire R.B U.A', 'wire U.A C.A', 'wire C.B G.GND'], 2, (b) => { const h = P(b, 'U.Y') > 2.5 ? 1 : 0; if (h && !was) rises++; was = h; }); near(rises / 2, 7.5, 1.1);
});
test('motor driver runs both ways', () => {
  for (const [a, sgn] of [['on', 1], ['off', -1]] as const) { const b = sim([...G, 'add U HBRIDGE 9,9', 'add M MOTOR 15,9', `add A LOGIC_IN 1,1 ${a}`, `add B LOGIC_IN 1,3 ${a === 'on' ? 'off' : 'on'}`, 'wire V.POS U.VM', 'wire U.GND G.GND', 'wire A.Y U.IN1', 'wire B.Y U.IN2', 'wire U.O1 M.A', 'wire U.O2 M.B'], 2); assert.ok(b.components[3].state!.emf * sgn > 4); }
});
test('combinational chips match arithmetic for every input', () => {
  const run = (k: string, ins: string[], v: number, outs: string[]) => bitsOut(sim([`add U ${k} 9,9`, ...bitsIn(ins, v, 'U')], 0.002), 'U', outs);
  for (const [k, f] of [['AND3', (v: number) => +(v === 7)], ['OR3', (v: number) => +(v > 0)], ['NAND3', (v: number) => +(v !== 7)], ['NOR3', (v: number) => +(v === 0)]] as const) for (let v = 0; v < 8; v++) assert.equal(run(k, ['A', 'B', 'C'], v, ['Y']), f(v), k);
  for (let v = 0; v < 4; v++) { assert.equal(run('XNOR', ['A', 'B'], v, ['Y']), +(v === 0 || v === 3)); assert.equal(run('HADD', ['A', 'B'], v, ['S', 'C']), (v & 1) + (v >> 1)); }
  for (let v = 0; v < 8; v++) { assert.equal(run('FADD', ['A', 'B', 'CI'], v, ['S', 'CO']), (v & 1) + ((v >> 1) & 1) + (v >> 2)); assert.equal(run('MUX2', ['A', 'B', 'S'], v, ['Y']), v & 4 ? (v >> 1) & 1 : v & 1); assert.equal(run('DEC3', ['A0', 'A1', 'A2', 'EN'], v | 8, Q('Y', 8)), 1 << v); }
  for (let v = 0; v < 64; v += 5) assert.equal(run('MUX4', ['D0', 'D1', 'D2', 'D3', 'S0', 'S1'], v, ['Y']), (v >> (v >> 4)) & 1);
  const AB = [...Q('A', 4), ...Q('B', 4)];
  for (let v = 0; v < 256; v += 7) { const a = v & 15, c = v >> 4; assert.equal(run('ADD4', AB, v, [...Q('S', 4), 'CO']), a + c); assert.equal(run('CMP4', AB, v, ['GT', 'EQ', 'LT']), a > c ? 1 : a === c ? 2 : 4); for (let op = 0; op < 4; op++) assert.equal(run('ALU4', [...AB, 'OP0', 'OP1'], v | (op << 8), Q('F', 4)), [(a + c) & 15, (a - c) & 15, a & c, a | c][op]); }
});
test('sequential chips', () => {
  const clk = (u: string, sec: number, outs: string[], extra: string[] = [], hz = 10) => bitsOut(sim([`add U ${u} 9,9`, `add K CLK 1,1 ${hz}`, 'wire K.Y U.CLK', ...extra], sec), 'U', outs);
  // clock starts high, so the first counted edge is at t = 0.1
  assert.equal(clk('UPDN4', 0.52, Q('Q', 4), bitsIn(['UP'], 1, 'U')), 5); assert.equal(clk('UPDN4', 0.52, Q('Q', 4), bitsIn(['UP'], 0, 'U')), 11); assert.equal(clk('BCD', 1.22, Q('Q', 4)), 2); assert.equal(clk('CD4017', 0.32, Q('Y', 10)), 8);
  assert.equal(clk('TFF', 0.12, ['Q'], bitsIn(['T'], 1, 'U')), 1); assert.equal(clk('TFF', 0.22, ['Q'], bitsIn(['T'], 1, 'U')), 0); assert.equal(clk('JKFF', 0.12, ['Q'], bitsIn(['J', 'K'], 1, 'U')), 1); assert.equal(clk('REG4', 0.12, Q('Q', 4), bitsIn([...Q('D', 4), 'LD'], 0b11010, 'U')), 10); assert.equal(clk('RAM16', 0.12, Q('Q', 4), bitsIn([...Q('A', 4), ...Q('D', 4), 'WE'], 0b1_1001_0011, 'U')), 9);
  const d = sim(['add U DAC4 9,9', ...bitsIn(Q('D', 4), 9, 'U')], 0.01); near(P(d, 'U.OUT'), 3, 0.01);
  const a = sim(['add U ADC4 9,9', 'add V VDC 0,9 2', 'add G GND 0,0', 'wire V.NEG G.GND', 'wire V.POS U.IN'], 0.01); assert.equal(bitsOut(a, 'U', Q('D', 4)), 6);
});
test('meters read right', () => {
  const b = sim([...G, 'add A AMETER 3,3', 'add R R 5,5 1000', 'add M VMETER 9,9', 'wire V.POS A.A', 'wire A.B R.A', 'wire R.B G.GND', 'wire M.A R.A', 'wire M.B R.B']); near(I(b, 'A'), 0.005, 1e-5);
  const f = sim(['add K CLK 1,1 5', 'add F FREQ 5,5', 'add G GND 0,0', 'wire K.Y F.A', 'wire F.B G.GND'], 2); near(f.components[1].state!.hz, 5, 0.05);
});
test('555 blinks without burning itself out', () => {
  let n = 0, was = 1;
  const b = sim(['add G GND 0,0', 'add U IC555 9,9 5', 'add R1 R 3,3 1000', 'add R2 R 3,9 10000', 'add C C 3,15 0.00001', 'wire U.GND G.GND', 'wire U.VCC R1.A', 'wire R1.B U.DIS', 'wire U.DIS R2.A', 'wire R2.B U.THR', 'wire U.THR U.TRG', 'wire U.THR C.A', 'wire C.B G.GND'], 2, (q) => { const h = P(q, 'U.OUT') > 2.5 ? 1 : 0; if (h && !was) n++; was = h; });
  assert.ok(!b.components[1].blown, b.components[1].failureReason); near(n / 2, 1.44 / (21000 * 1e-5), 1);
});
test('every ready-made example runs for 12 seconds without burning anything', async () => {
  const { exampleList } = await import('../src/lib/projects.ts');
  for (const e of exampleList()) {
    for (let t = 0; t < 12; t += 0.000625) stepCircuitPhysics(e.components, e.wires, [], t, 0.000625);
    assert.deepEqual(e.components.filter((c) => c.blown).map((c) => `${c.label} ${c.failureReason}`), [], e.name);
  }
  const psu = exampleList().find((e) => e.name === '5V power supply')!;
  for (let t = 0; t < 2; t += 0.000625) stepCircuitPhysics(psu.components, psu.wires, [], t, 0.000625);
  near(psu.components.find((c) => c.id === 'VR1')!.pinVoltages.OUT, 5, 0.05);
});
