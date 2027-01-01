import { getComponentPins, getPinWorldPos } from './catalog.ts';
import type { CircuitComponent, CustomChipDefinition, PinDef, Wire } from './types.ts';

/**
 * Wire router. Finds tidy right-angled paths that go around parts, keep clear of other pins,
 * and avoid running on top of wires that belong to a different net.
 * All coordinates are grid units.
 */
export type Path = [number, number][];
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];

/** grid points covered by the body of a part, before rotation */
export function bodyCells(pins: PinDef[]): [number, number][] {
  const side = pins.filter((p) => Math.abs(p.dx) >= 2), vert = pins.filter((p) => Math.abs(p.dx) < 2);
  if (pins.length === 1 && !side.length) return [[0, 0]];
  const l = side.some((p) => p.dx < 0) ? Math.min(...side.map((p) => p.dx)) + 1 : vert.length && side.length ? -1 : 0;
  const r = side.some((p) => p.dx > 0) ? Math.max(...side.map((p) => p.dx)) - 1 : vert.some((p) => p.dx > 0) ? 1 : side.length ? 1 : 0;
  const ys = side.map((p) => p.dy), up = vert.filter((p) => p.dy < 0), dn = vert.filter((p) => p.dy > 0);
  const t = Math.min(0, up.length ? Math.max(...up.map((p) => p.dy)) + 1 : 0, ...ys), b = Math.max(0, dn.length ? Math.min(...dn.map((p) => p.dy)) - 1 : 0, ...ys);
  const out: [number, number][] = [];
  for (let x = l; x <= r; x++) for (let y = t; y <= b; y++) out.push([x, y]);
  return out;
}
const turn = (c: CircuitComponent, x: number, y: number): [number, number] => {
  const w = getPinWorldPos(c, { dx: x, dy: y } as PinDef);
  return [w.x, w.y];
};

/** two-legged parts standing upright carry their name beside them, so it never covers a leg or a wire */
export function standsUp(c: CircuitComponent, pins: PinDef[]): boolean {
  if (pins.length !== 2) return false;
  const [a, b] = pins.map((p) => getPinWorldPos(c, p));
  return a.x === c.x && b.x === c.x && (a.y - c.y) * (b.y - c.y) < 0;
}
let lastKey = '', lastRoutes = new Map<string, Path>();
export function routeAll(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[] = []): Map<string, Path> {
  const key = cs.map((c) => `${c.id},${c.type},${c.x},${c.y},${c.rotation},${c.customChipId ?? ''}`).join(';') + '|' + ws.map((w) => `${w.id},${w.fromCompId}.${w.fromPinId}>${w.toCompId}.${w.toPinId}`).join(';');
  if (key === lastKey) return lastRoutes;
  const out = compute(cs, ws, chips);
  lastKey = key;
  lastRoutes = out;
  return out;
}
/** the same, without touching the cache (for pictures) */
export function compute(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[]): Map<string, Path> {
  const out = new Map<string, Path>();
  if (!cs.length || !ws.length) return out;
  const pinAt = new Map<string, { x: number; y: number }>();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const all = cs.map((c) => ({ c, pins: getComponentPins(c, chips) }));
  for (const { c, pins } of all) for (const p of pins) { const w = getPinWorldPos(c, p); pinAt.set(`${c.id}.${p.id}`, w); x0 = Math.min(x0, w.x, c.x); x1 = Math.max(x1, w.x, c.x); y0 = Math.min(y0, w.y, c.y); y1 = Math.max(y1, w.y, c.y); }
  x0 -= 4; y0 -= 4; x1 += 4; y1 += 4;
  const W = Math.round(x1 - x0) + 1, H = Math.round(y1 - y0) + 1, N = W * H;
  const at = (x: number, y: number) => (Math.round(y) - y0) * W + Math.round(x) - x0;
  const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  // nets
  const par = new Map<string, string>();
  const root = (k: string): string => { let p = k; while (par.has(p) && par.get(p) !== p) p = par.get(p)!; return p; };
  for (const w of ws) { const a = root(`${w.fromCompId}.${w.fromPinId}`), b = root(`${w.toCompId}.${w.toPinId}`); if (a !== b) par.set(a, b); }
  const hard = new Uint8Array(N), soft = new Float32Array(N), pinNet = new Map<number, string>();
  for (const { c, pins } of all) {
    const cells = bodyCells(pins);
    for (const [bx, by] of cells) {
      const [x, y] = turn(c, bx, by);
      if (inside(x, y)) hard[at(x, y)] = 1;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (inside(x + i, y + j)) soft[at(x + i, y + j)] = Math.max(soft[at(x + i, y + j)], 1.4);
    }
    // keep clear of the name, beside or just above the part
    if (standsUp(c, pins)) { for (let i = 1; i <= 4; i++) if (inside(c.x + i, c.y)) soft[at(c.x + i, c.y)] += 1.6; continue; }
    const top = Math.min(...cells.map(([a, b]) => turn(c, a, b)[1]));
    for (let i = -1; i <= 1; i++) if (inside(c.x + i, top - 1)) soft[at(c.x + i, top - 1)] += 1.6;
  }
  for (const [k, p] of pinAt) { const i = at(p.x, p.y); hard[i] = 0; pinNet.set(i, pinNet.has(i) ? '*' : root(k)); }
  const used = new Map<number, string>(); // edge (cell * 2 + axis) -> net
  const cross = new Map<number, string>(); // cell -> net
  const jobs = ws.map((w) => ({ w, a: pinAt.get(`${w.fromCompId}.${w.fromPinId}`), b: pinAt.get(`${w.toCompId}.${w.toPinId}`) })).filter((j) => j.a && j.b).sort((p, q) => Math.abs(p.a!.x - p.b!.x) + Math.abs(p.a!.y - p.b!.y) - Math.abs(q.a!.x - q.b!.x) - Math.abs(q.a!.y - q.b!.y));
  const best = new Float32Array(N * 4), from = new Int32Array(N * 4);
  for (const { w, a, b } of jobs) {
    const net = root(`${w.fromCompId}.${w.fromPinId}`), s = at(a!.x, a!.y), e = at(b!.x, b!.y);
    let path: Path | null = null;
    if (s === e) { out.set(w.id, [[a!.x, a!.y], [b!.x, b!.y]]); continue; }
    if (ws.length <= 140) {
      best.fill(Infinity); from.fill(-1);
      // bucketed Dijkstra with a distance hint
      const q: number[][] = [];
      const push = (st: number, g: number) => { const c = st >> 2, h = Math.abs((c % W) - (e % W)) + Math.abs(Math.floor(c / W) - Math.floor(e / W)); const k = Math.round((g + h) * 4); (q[k] ??= []).push(st); };
      for (let d = 0; d < 4; d++) { best[s * 4 + d] = 0; push(s * 4 + d, 0); }
      let goal = -1;
      for (let k = 0; k < q.length && goal < 0; k++) {
        const bucket = q[k];
        if (!bucket) continue;
        for (let n = 0; n < bucket.length; n++) {
          const st = bucket[n], c = st >> 2, d = st & 3, g = best[st], x = c % W, y = (c - x) / W;
          if (c === e) { goal = st; break; }
          for (let nd = 0; nd < 4; nd++) {
            if (nd === (d + 2) % 4 && c !== s) continue;
            const nx = x + DX[nd], ny = y + DY[nd];
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const nc = ny * W + nx;
            if (hard[nc]) continue;
            const pn = pinNet.get(nc);
            if (pn !== undefined && nc !== e && pn !== net) continue;
            const edge = Math.min(c, nc) * 2 + (nd & 1), un = used.get(edge), cn = cross.get(nc);
            const cost = g + 1 + (nc === e ? 0 : soft[nc]) + (c !== s && nd !== d ? 2.5 : 0) + (un === undefined ? 0 : un === net ? -0.35 : 9) + (cn !== undefined && cn !== net ? 0.8 : 0) + (pn !== undefined && nc !== e ? 1.5 : 0);
            const ns = nc * 4 + nd;
            if (cost < best[ns] - 1e-4) { best[ns] = cost; from[ns] = st; push(ns, cost); }
          }
        }
      }
      if (goal >= 0) {
        const cells: number[] = [];
        for (let st = goal; st >= 0; st = from[st]) { const c = st >> 2; if (cells[cells.length - 1] !== c) cells.push(c); }
        cells.reverse();
        for (let i = 0; i < cells.length; i++) { if (i && i < cells.length - 1) cross.set(cells[i], net); if (i) used.set(Math.min(cells[i], cells[i - 1]) * 2 + (Math.abs(cells[i] - cells[i - 1]) === W ? 1 : 0), net); }
        const pts = cells.map((c): [number, number] => [(c % W) + x0, Math.floor(c / W) + y0]);
        path = pts.filter((p, i) => i === 0 || i === pts.length - 1 || (pts[i - 1][0] - p[0]) * (pts[i + 1][1] - p[1]) !== (pts[i - 1][1] - p[1]) * (pts[i + 1][0] - p[0]));
      }
    }
    out.set(w.id, path ?? [[a!.x, a!.y], [b!.x, a!.y], [b!.x, b!.y]]);
  }
  return out;
}
/** SVG path with gently rounded corners, in px */
export function pathD(p: Path, grid = 28, r = 7): string {
  const q = p.map(([x, y]) => [x * grid, y * grid]);
  let d = `M${q[0][0]} ${q[0][1]}`;
  for (let i = 1; i < q.length; i++) {
    const [x, y] = q[i];
    if (i === q.length - 1) { d += `L${x} ${y}`; break; }
    const a = q[i - 1], b = q[i + 1], la = Math.hypot(a[0] - x, a[1] - y) || 1, lb = Math.hypot(b[0] - x, b[1] - y) || 1, k = Math.min(r, la / 2, lb / 2);
    d += `L${x + ((a[0] - x) / la) * k} ${y + ((a[1] - y) / la) * k}Q${x} ${y} ${x + ((b[0] - x) / lb) * k} ${y + ((b[1] - y) / lb) * k}`;
  }
  return d;
}
