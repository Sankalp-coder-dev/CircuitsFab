import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { lessonParts } from '../src/lib/course/kit.ts';
import { TEACH } from '../src/lib/course/teach.ts';
import { CATALOG } from '../src/lib/catalog.ts';
import type { Unit } from '../src/lib/course/engine.ts';
test('each lesson offers every part its steps name, and little else', async () => {
  const seen: string[] = [];
  for (const f of readdirSync(new URL('../src/lib/course/', import.meta.url)).filter((x) => /^u\d+\.ts$/.test(x)).sort()) {
    const u: Unit = (await import(`../src/lib/course/${f}`)).default;
    for (const l of u.lessons) {
      const { need, extra } = lessonParts(l), all = [...need, ...extra];
      for (const t of all) assert.ok(CATALOG.some((c) => c.type === t), `${l.id}: no part ${t}`);
      assert.ok(extra.length <= 4);
      for (const s of l.steps) for (const m of `${s.say} ${s.hint ?? ''}`.matchAll(/\*\*(.+?)\*\*/g)) {
        const c = CATALOG.find((q) => q.label === m[1]);
        if (c) assert.ok(all.includes(c.type), `${l.id} mentions ${m[1]} but does not offer it`);
      }
      if (u.id !== 'u13') { assert.ok(TEACH[l.id], `${l.id} has no opening`); for (const n of TEACH[l.id].needs) assert.ok(seen.includes(n), `${l.id} builds on ${n}, which comes later`); }
      seen.push(l.id);
    }
  }
});
