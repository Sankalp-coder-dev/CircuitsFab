import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { act, kindsOf } from '../src/lib/course/engine.ts';
import { bodyCells, routeAll } from '../src/lib/route.ts';
import { getComponentPins, getPinWorldPos } from '../src/lib/catalog.ts';
test('wires never run through a part or along a stranger wire, in every lesson and example', async () => {
  const boards: [string, ReturnType<typeof act>][] = [];
  for (const f of readdirSync(new URL('../src/lib/course/', import.meta.url)).filter((x) => /^u\d+\.ts$/.test(x))) {
    const u = (await import(`../src/lib/course/${f}`)).default;
    for (const l of u.lessons) { let b = act({ components: [], wires: [] }, l.start); boards.push([`${l.id} start`, b]); l.steps.forEach((s: { do?: string[] }, i: number) => { if (s.do) { b = act(b, s.do, kindsOf(l)); boards.push([`${l.id} ${i + 1}`, b]); } }); }
  }
  for (const e of (await import('../src/lib/projects.ts')).exampleList()) boards.push([e.name, e]);
  let through = 0, shared = 0, wires = 0, slow = 0; const where: string[] = [];
  for (const [name, b] of boards) {
    const t = performance.now(), r = routeAll(b.components, b.wires); slow = Math.max(slow, performance.now() - t);
    const solid = new Map<string, string>(); const pins = new Set(b.components.flatMap((c) => getComponentPins(c, []).map((p) => { const w = getPinWorldPos(c, p); return `${w.x},${w.y}`; })));
    for (const c of b.components) for (const [x, y] of bodyCells(getComponentPins(c, []))) { const w = getPinWorldPos(c, { dx: x, dy: y } as never); if (!pins.has(`${w.x},${w.y}`)) solid.set(`${w.x},${w.y}`, c.id); }
    const par = new Map<string, string>(); const root = (k: string): string => (par.has(k) ? root(par.get(k)!) : k); for (const w of b.wires) { const a = root(`${w.fromCompId}.${w.fromPinId}`), z = root(`${w.toCompId}.${w.toPinId}`); if (a !== z) par.set(a, z); }
    const edges = new Map<string, string>();
    for (const w of b.wires) { wires++; const p = r.get(w.id)!; const net = root(`${w.fromCompId}.${w.fromPinId}`); let hit = false, sh = false; for (let i = 1; i < p.length; i++) { const [x0, y0] = p[i - 1], [x1, y1] = p[i], n = Math.abs(x1 - x0) + Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0); assert.ok(sx === 0 || sy === 0, `${name} diagonal`); for (let k = 0; k <= n; k++) { const x = x0 + sx * k, y = y0 + sy * k; if (solid.has(`${x},${y}`)) hit = true; if (k) { const e = [`${x},${y}`, `${x - sx},${y - sy}`].sort().join('>'); const o = edges.get(e); if (o && o !== net) sh = true; edges.set(e, net); } } } if (hit) { through++; where.push(`${name}: ${w.fromCompId}.${w.fromPinId}-${w.toCompId}.${w.toPinId}`); } if (sh) shared++; }
  }
  console.log(`# ${boards.length} boards, ${wires} wires, through parts ${through}, shared track ${shared}, slowest ${slow.toFixed(0)} ms`);
  assert.deepEqual(where, []); assert.ok(shared / wires < 0.01, `${shared} shared`);
});
