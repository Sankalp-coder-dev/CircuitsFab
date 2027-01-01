// Plays every lesson: each step must start unsolved, and its own actions must solve it on the real engine.
// Usage: node --experimental-strip-types tests/course-check.ts [unitFile ...]
import { readdirSync } from 'node:fs';
import { stepCircuitPhysics } from '../src/lib/physics.ts';
import { act, kindsOf, Watcher, type Board, type Unit } from '../src/lib/course/engine.ts';
import { getComponentPins } from '../src/lib/catalog.ts';
import { extentOf } from '../src/lib/moreParts.ts';
const dir = new URL('../src/lib/course/', import.meta.url);
const files = process.argv.length > 2 ? process.argv.slice(2).map((f) => f.split('/').pop()!) : readdirSync(dir).filter((f) => /^u\d+\.ts$/.test(f));
let bad = 0, lessons = 0, steps = 0;
const ids = new Set<string>();
for (const f of files) {
  const u: Unit = (await import(new URL(f, dir).href)).default;
  for (const l of u.lessons) {
    lessons++;
    const err = (m: string) => { bad++; console.log(`✗ ${f} ${l.id}: ${m}`); };
    if (ids.has(l.id)) err('duplicate lesson id'); ids.add(l.id);
    l.quiz.forEach((q, i) => { if (q.right < 0 || q.right >= q.a.length) err(`quiz ${i} bad index`); });
    const text = JSON.stringify(l); if (/[—–]/.test(text)) err('contains a dash character (— or –); reword');
    try {
      const kinds = kindsOf(l);
      let b: Board = act({ components: [], wires: [] }, l.start, kinds), t = 0;
      const w = new Watcher(kinds);
      const run = (sec: number, check?: string) => {
        for (let i = 0; i < sec / 0.000625; i++) { t += 0.000625; stepCircuitPhysics(b.components, b.wires, [], t, 0.000625); if (check) { w.sample(b, check, t); if (i % 8 === 0 && w.ok(b, check)) return true; } }
        return check ? w.ok(b, check) : true;
      };
      const layout = (when: string) => {
        const boxes = b.components.map((c) => { const e = extentOf(getComponentPins(c, [])); const r = c.rotation % 180 !== 0; return { c, l: c.x + (r ? e.t : e.l) / 28, r: c.x + (r ? e.b : e.r) / 28, t: c.y + (r ? e.l : e.t) / 28, b: c.y + (r ? e.r : e.b) / 28 }; });
        boxes.forEach((p, i) => boxes.slice(i + 1).forEach((q) => { if (p.l < q.r - 0.3 && q.l < p.r - 0.3 && p.t < q.b - 0.3 && q.t < p.b - 0.3) err(`${when}: ${p.c.id} overlaps ${q.c.id}`); }));
      };
      layout('start');
      run(0.05);
      l.steps.forEach((s, i) => {
        steps++;
        const n = `step ${i + 1}`;
        if (!s.check) { if (s.do) b = act(b, s.do, kinds); run(0.3); return; }
        if (!s.do) { if (!run(8, s.check)) err(`${n}: check never true: ${s.check}`); return; }
        w.reset();
        if (run(0.05, s.check)) err(`${n}: already true before doing anything: ${s.check}`);
        w.reset();
        b = act(b, s.do, kinds);
        if (!run(8, s.check)) err(`${n}: actions do not satisfy "${s.check}"\n     ${b.components.map((c) => `${c.id}[${c.blown ? 'BLOWN ' + c.failureReason : ''} ${Object.entries(c.pinVoltages).map(([k, v]) => k + '=' + v.toFixed(2)).join(' ')} i=${(c.branchCurrent * 1000).toFixed(2)}mA]`).join(' ')}`);
        const burnt = b.components.filter((c) => c.blown).map((c) => c.id);
        if (burnt.length && !/blown/.test(s.check)) err(`${n}: unexpectedly burnt out ${burnt}`);
        layout(n);
      });
    } catch (e) { err((e as Error).message); }
  }
}
console.log(`${bad ? 'FAILED' : 'OK'}: ${lessons} lessons, ${steps} steps, ${bad} problems`);
process.exit(bad ? 1 : 0);
