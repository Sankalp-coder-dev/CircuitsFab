import { PRESETS } from './presets.ts';
import { act } from './course/engine.ts';
import { stepCircuitPhysics } from './physics.ts';
import { thumbSvg } from './thumb.ts';
import type { CircuitComponent, CustomChipDefinition, Wire } from './types.ts';
import { INITIAL_CUSTOM_CHIPS } from './catalog.ts';
import { consent, setConsent } from './consent.ts';

export interface Project {
  id: string;
  name: string;
  components: CircuitComponent[];
  wires: Wire[];
  customChips: CustomChipDefinition[];
  updated: number;
}
const KEY = 'circuitfab_projects_v1';
const PROG = 'circuitfab_progress_v1';
let memory: Project[] | null = null; // used when the browser refuses storage
const tidy = (cs: CircuitComponent[]) => cs.map((c) => ({ ...c, pinVoltages: {}, state: {} }));

export const newId = () => `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
export function saveProjects(list: Project[]): boolean {
  memory = list;
  if (consent() !== 'yes') return false;
  try {
    localStorage.setItem(KEY, JSON.stringify(list.map((p) => ({ ...p, components: tidy(p.components) }))));
    return true;
  } catch {
    return false;
  }
}
export function loadProjects(): Project[] {
  if (memory) return memory;
  try {
    const got = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    // lessons used to be saved as tiles of their own. They live in the Tutorials box now.
    if (Array.isArray(got)) return (memory = got.filter((p) => p && !p.lessonId && Array.isArray(p.components) && Array.isArray(p.wires)));
  } catch { /* fall through to examples */ }
  memory = examples();
  return memory;
}
export interface Progress { done: string[]; steps: Record<string, number>; last?: string }
let prog: Progress | null = null;
export function loadProgress(): Progress {
  if (prog) return prog;
  try {
    const p = JSON.parse(localStorage.getItem(PROG) ?? 'null');
    if (p && Array.isArray(p.done)) return (prog = { done: p.done, steps: p.steps ?? {}, last: p.last });
  } catch { /* none */ }
  return (prog = { done: [], steps: {} });
}
export function saveProgress(p: Progress) {
  prog = p;
  if (consent() !== 'yes') return;
  try { localStorage.setItem(PROG, JSON.stringify(p)); } catch { /* keep in memory */ }
}
/** The visitor said yes: keep everything they did so far, and everything from now on. */
export function startSaving() {
  setConsent(true);
  saveProjects(loadProjects());
  saveProgress(loadProgress());
}
/** run a circuit briefly so its picture shows lights on */
export function settle(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[], sec = 0.2) {
  const c = cs.map((q) => ({ ...q, pinVoltages: {}, state: {} }));
  const w = ws.map((q) => ({ ...q }));
  for (let t = 0; t < sec; t += 0.0025) stepCircuitPhysics(c, w, chips, t, 0.0025, { physicsMode: 'limited', ambientTempC: 25, voltageSurge: 1, emiNoiseV: 0, clockOverdrive: 1, burnoutEnabled: false });
  return c;
}
const pics = new Map<string, string>();
export function picture(p: Pick<Project, 'id' | 'updated' | 'components' | 'wires' | 'customChips'>): string {
  const k = `${p.id}:${p.updated}`;
  let s = pics.get(k);
  if (s === undefined) {
    const chips = p.customChips?.length ? p.customChips : INITIAL_CUSTOM_CHIPS;
    try { s = thumbSvg(settle(p.components, p.wires, chips), p.wires, chips); } catch { s = ''; }
    pics.set(k, s);
  }
  return s;
}
export const EXAMPLES: { name: string; do: string[] }[] = [
  { name: 'Night light', do: ['add V1 VDC 6,11 5', 'add LDR1 LDR 13,15 20', 'add R1 R 13,6 22000', 'add Q1 NPN 21,11 200', 'add R2 R 15,3 220', 'add LED1 LED_W 22,6 r90', 'add GND1 GND 22,18', 'wire V1.POS R1.A', 'wire R1.B LDR1.B', 'wire LDR1.A V1.NEG', 'wire LDR1.B Q1.B', 'wire V1.POS R2.A', 'wire R2.B LED1.A', 'wire LED1.K Q1.C', 'wire Q1.E GND1.GND', 'wire V1.NEG GND1.GND'] },
  { name: 'LED chaser', do: ['add CLK1 CLK 5,8 4', 'add U1 CD4017 12,11', ...[0, 1, 2, 3, 4, 5].flatMap((i) => [`add R${i + 1} R 20,${5 + i * 3} 220`, `add LED${i + 1} ${['LED', 'LED_Y', 'LED_G', 'LED_B', 'LED_W', 'LED'][i]} 26,${5 + i * 3}`, `wire U1.Y${i} R${i + 1}.A`, `wire R${i + 1}.B LED${i + 1}.A`, `wire LED${i + 1}.K GND1.GND`]).filter((a) => !a.startsWith('wire')), 'add GND1 GND 32,22', 'wire CLK1.Y U1.CLK', ...[0, 1, 2, 3, 4, 5].flatMap((i) => [`wire U1.Y${i} R${i + 1}.A`, `wire R${i + 1}.B LED${i + 1}.A`, `wire LED${i + 1}.K GND1.GND`]), 'wire U1.Y6 U1.RST'] },
  { name: 'Two-way motor', do: ['add V1 VDC 5,10 6', 'add B1 LOGIC_IN 11,13 on', 'add B2 LOGIC_IN 11,17 off', 'add DRV1 HBRIDGE 19,13', 'add M1 MOTOR 28,13', 'add GND1 GND 15,20', 'wire V1.POS DRV1.VM', 'wire V1.NEG GND1.GND', 'wire DRV1.GND GND1.GND', 'wire B1.Y DRV1.IN1', 'wire B2.Y DRV1.IN2', 'wire DRV1.O1 M1.A', 'wire DRV1.O2 M1.B'] },
  { name: 'Traffic light', do: ['add CLK1 CLK 5,9 3', 'add U1 CD4017 12,11', 'add TL1 TRAFFIC 22,10', 'add GND1 GND 28,13', 'wire CLK1.Y U1.CLK', 'wire U1.Y0 TL1.G', 'wire U1.Y1 TL1.Y', 'wire U1.Y2 TL1.R', 'wire U1.Y3 U1.RST', 'wire TL1.K GND1.GND'] },
  { name: '5V power supply', do: ['add V1 VAC 5,10 11 p2=12', 'add R2 PWR_R 11,5 10', 'add BR1 BRIDGE 12,11', 'add C1 C 18,15 0.00033 r90', 'add VR1 REG5 24,10', 'add R1 R 31,15 1000 r90', 'add GND1 GND 24,20', 'wire V1.POS R2.A', 'wire R2.B BR1.AC1', 'wire V1.NEG BR1.AC2', 'wire BR1.POS C1.A', 'wire BR1.NEG GND1.GND', 'wire C1.B GND1.GND', 'wire BR1.POS VR1.IN', 'wire VR1.GND GND1.GND', 'wire VR1.OUT R1.A', 'wire R1.B GND1.GND'] },
];
/** Every ready-made circuit, simplest first. Opening one makes a fresh copy. */
export function exampleList(): { name: string; components: CircuitComponent[]; wires: Wire[] }[] {
  const names: Record<string, string> = { 'arduino-npn': 'Arduino light switch', '555-astable': '555 blinker', 'zener-reg': 'Zener voltage limiter', 'digital-gates': 'Logic gates', 'fpga-adder': 'FPGA adding machine', 'counter-hex': 'Counter and display' };
  return [
    { name: 'Simple LED', ...act({ components: [], wires: [] }, SIMPLE) },
    ...EXAMPLES.map((e) => ({ name: e.name, ...act({ components: [], wires: [] }, e.do) })),
    ...PRESETS.filter((p) => names[p.id]).map((p) => ({ name: names[p.id], components: p.components.map((c) => ({ ...c })), wires: p.wires.map((w) => ({ ...w })) })),
  ];
}
const SIMPLE = ['add V1 VDC 6,10 5', 'add SW1 SW 12,6', 'add R1 R 19,6 220', 'add LED1 LED 19,14 r180', 'wire V1.POS SW1.A', 'wire SW1.B R1.A', 'wire LED1.A R1.B', 'wire LED1.K V1.NEG'];
function examples(): Project[] {
  const e = exampleList()[0];
  return [{ id: 'first', customChips: [], updated: Date.now(), ...e }];
}
