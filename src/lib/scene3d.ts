import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { formatSI, getCatalogItem, getComponentPins, getPinWorldPos } from './catalog.ts';
import { EXTRA } from './moreParts.ts';
import { getResistorColorBands } from './renderer3d.ts';
import type { CircuitComponent, CustomChipDefinition, PinDef, Wire } from './types.ts';

/**
 * Photo-style view of the board. One grid unit is 2.54 mm, so parts are modelled at their real proportions.
 * Geometry is rebuilt only when the layout changes. Lights, displays and motors update every frame.
 */
type Live = (c: CircuitComponent, t: number, dt: number) => void;
const BOARD_T = 0.62; // 1.6 mm
const font = (px: number, w = 600) => `${w} ${px}px "Helvetica Neue", Arial, sans-serif`;

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w));
  c.height = Math.max(2, Math.round(h));
  return [c, c.getContext('2d')!];
}
function rng(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

export class Board3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 600);
  readonly controls: OrbitControls;
  private root = new THREE.Group();
  private key = new THREE.DirectionalLight('#fff1dc', 2.5);
  private live = new Map<string, Live[]>();
  private groups = new Map<string, THREE.Group>();
  private trash: { dispose(): void }[] = [];
  private mats = new Map<string, THREE.MeshPhysicalMaterial>();
  private texCache = new Map<string, THREE.Texture>();
  private grain: THREE.Texture;
  private glowTex: THREE.Texture;
  private smokeTex: THREE.Texture;
  private sig = '';
  private paths: { w: string; pts: THREE.Vector3[]; len: number }[] = [];
  private dots: THREE.InstancedMesh;
  private lamps: THREE.PointLight[] = [];
  private lampAsk: { p: THREE.Vector3; c: THREE.Color; i: number }[] = [];
  private ring: THREE.Mesh;
  private last = 0;
  private size = new THREE.Vector2();
  private centre = new THREE.Vector3();
  private radius = 20;
  private env: THREE.Texture;

  constructor(private canvas: HTMLCanvasElement) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    const pm = new THREE.PMREMGenerator(r);
    this.env = pm.fromScene(new RoomEnvironment(), 0.035).texture;
    pm.dispose();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.4;
    this.scene.background = new THREE.Color('#2b3036');
    this.scene.fog = new THREE.Fog('#2b3036', 70, 230);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.03;
    this.key.shadow.radius = 5;
    const fill = new THREE.DirectionalLight('#bcd4ff', 0.35);
    fill.position.set(-30, 24, 30);
    this.scene.add(this.key, this.key.target, fill, this.root);
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight('#ffffff', 0, 14, 2);
      this.lamps.push(l);
      this.scene.add(l);
    }
    this.grain = this.noise(256, 120, 40, 7);
    this.glowTex = this.radial('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
    this.smokeTex = this.radial('rgba(60,60,64,.75)', 'rgba(60,60,64,0)');
    this.desk();
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffd35a', toneMapped: false }), 700);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.scene.add(this.dots);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48), new THREE.MeshBasicMaterial({ color: '#5aa2ff', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;
    this.scene.add(this.ring);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 130;
  }

  // ---------- textures ----------
  private noise(n: number, base: number, amp: number, seed: number): THREE.Texture {
    const [c, g] = canvasOf(n, n);
    const im = g.createImageData(n, n);
    const rand = rng(seed);
    for (let i = 0; i < n * n; i++) {
      const v = base + (rand() - 0.5) * 2 * amp;
      im.data.set([v, v, v, 255], i * 4);
    }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }
  private radial(a: string, b: string): THREE.Texture {
    const [c, g] = canvasOf(128, 128);
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, a);
    gr.addColorStop(0.35, a.replace(/[\d.]+\)$/, '.28)'));
    gr.addColorStop(1, b);
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }
  private tex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.Texture {
    let t = this.texCache.get(key);
    if (!t) {
      const [c, g] = canvasOf(w, h);
      draw(g, c.width, c.height);
      t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      this.texCache.set(key, t);
    }
    return t;
  }
  private desk() {
    // a matte work mat with fine weave
    const [c, g] = canvasOf(1024, 1024);
    g.fillStyle = '#4a5158';
    g.fillRect(0, 0, 1024, 1024);
    const rand = rng(11);
    for (let i = 0; i < 52000; i++) {
      const v = rand();
      g.fillStyle = v > 0.5 ? `rgba(255,255,255,${0.05 * rand()})` : `rgba(20,26,30,${0.09 * rand()})`;
      g.fillRect(rand() * 1024, rand() * 1024, 1 + rand() * 2, 1 + rand() * 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(26, 26);
    t.anisotropy = 8;
    const bump = this.noise(256, 128, 60, 23);
    bump.repeat.set(160, 160);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.MeshStandardMaterial({ map: t, roughness: 0.88, bumpMap: bump, bumpScale: 0.9 }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = -BOARD_T - 0.9;
    m.receiveShadow = true;
    this.scene.add(m);
  }

  // ---------- materials ----------
  private mat(key: string, o: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial {
    let m = this.mats.get(key);
    if (!m) { m = new THREE.MeshPhysicalMaterial(o); if ((o.metalness ?? 0) > 0.8) m.envMapIntensity = 2.1; this.mats.set(key, m); }
    return m;
  }
  private get tin() { return this.mat('tin', { color: '#c9cccf', metalness: 1, roughness: 0.27 }); }
  private get solder() { return this.mat('solder', { color: '#b3b7bb', metalness: 1, roughness: 0.34, bumpMap: this.grain, bumpScale: 0.15 }); }
  private get alu() { return this.mat('alu', { color: '#c9cdd1', metalness: 1, roughness: 0.38, roughnessMap: this.grain }); }
  private get brass() { return this.mat('brass', { color: '#d8ab4e', metalness: 1, roughness: 0.28 }); }
  private get copper() { return this.mat('copper', { color: '#c8713a', metalness: 1, roughness: 0.3, clearcoat: 0.6 }); }
  private get epoxy() { return this.mat('epoxy', { color: '#1b1c1f', roughness: 0.62, bumpMap: this.grain, bumpScale: 0.35 }); }
  private plastic(c: string, rough = 0.42) { return this.mat(`pl${c}${rough}`, { color: c, roughness: rough, clearcoat: 0.25, clearcoatRoughness: 0.4, bumpMap: this.grain, bumpScale: 0.06 }); }
  private get glass() { return this.mat('glass', { color: '#eaf4f6', roughness: 0.03, transparent: true, opacity: 0.26, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.8 }); }
  private own<T extends { dispose(): void }>(x: T): T { this.trash.push(x); return x; }

  // ---------- small mesh helpers ----------
  private add(g: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0, shadow = true): THREE.Mesh {
    const q = new THREE.Mesh(this.own(geo), m);
    q.position.set(x, y, z);
    q.castShadow = shadow;
    q.receiveShadow = true;
    g.add(q);
    return q;
  }
  private box(g: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, r = 0.08) {
    return this.add(g, new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), m, x, y, z);
  }
  private cyl(g: THREE.Object3D, r: number, h: number, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0, r2 = r, seg = 40) {
    return this.add(g, new THREE.CylinderGeometry(r2, r, h, seg), m, x, y, z);
  }
  private label(g: THREE.Object3D, text: string, w: number, d: number, y: number, o: { color?: string; x?: number; z?: number; px?: number; bold?: number; rot?: number } = {}) {
    const lines = text.split('\n');
    const k = `lb${text}|${w}|${d}|${o.color}|${o.px}`;
    const t = this.tex(k, w * 96, d * 96, (c, W, H) => {
      let px = o.px ? o.px * 96 : (H / lines.length) * 0.72;
      c.font = font(px, o.bold ?? 600);
      const wide = Math.max(...lines.map((l) => c.measureText(l).width));
      if (wide > W * 0.94) c.font = font((px = (px * W * 0.94) / wide), o.bold ?? 600);
      c.fillStyle = o.color ?? '#d8dadd';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      lines.forEach((l, i) => c.fillText(l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * px * 1.18));
    });
    const m = this.own(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
    const p = this.add(g, new THREE.PlaneGeometry(w, d), m, o.x ?? 0, y, o.z ?? 0, false);
    p.rotation.set(-Math.PI / 2, 0, o.rot ?? 0);
    return p;
  }
  private wirePath(g: THREE.Object3D, pts: [number, number, number][], r = 0.1, m: THREE.Material = this.tin) {
    const path = new THREE.CurvePath<THREE.Vector3>();
    const v = pts.map((p) => new THREE.Vector3(...p));
    const bend = 0.26;
    let from = v[0];
    for (let i = 1; i < v.length; i++) {
      if (i === v.length - 1) { path.add(new THREE.LineCurve3(from, v[i])); break; }
      const a = v[i].clone().add(v[i - 1].clone().sub(v[i]).setLength(Math.min(bend, v[i].distanceTo(v[i - 1]) / 2.1)));
      const b = v[i].clone().add(v[i + 1].clone().sub(v[i]).setLength(Math.min(bend, v[i].distanceTo(v[i + 1]) / 2.1)));
      path.add(new THREE.LineCurve3(from, a));
      path.add(new THREE.QuadraticBezierCurve3(a, v[i], b));
      from = b;
    }
    return this.add(g, new THREE.TubeGeometry(path as unknown as THREE.Curve<THREE.Vector3>, 12 * v.length, r, 10), m);
  }
  /** leads that come up from two holes and bend into a lying body */
  private axial(g: THREE.Object3D, half: number, y: number, r = 0.1) {
    this.wirePath(g, [[-2, -0.5, 0], [-2, y, 0], [-half, y, 0]], r);
    this.wirePath(g, [[2, -0.5, 0], [2, y, 0], [half, y, 0]], r);
  }
  /** a lead from each pin hole to a point under the body */
  private legs(g: THREE.Object3D, pins: PinDef[], to: (p: PinDef, i: number) => [number, number, number], r = 0.1) {
    pins.forEach((p, i) => { const [x, y, z] = to(p, i); this.wirePath(g, [[p.dx, -0.5, p.dy], [p.dx, 0.35, p.dy], [x, 0.35, z], [x, Math.max(0.5, y), z]], r); });
  }
  private on(id: string, f: Live) { const l = this.live.get(id) ?? []; l.push(f); this.live.set(id, l); }
  private ask(obj: THREE.Object3D, col: THREE.Color, i: number) { this.lampAsk.push({ p: obj.getWorldPosition(new THREE.Vector3()), c: col, i }); }
  private halo(g: THREE.Object3D, col: string, y: number, x = 0, z = 0): THREE.Sprite {
    const s = new THREE.Sprite(this.own(new THREE.SpriteMaterial({ map: this.glowTex, color: col, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, toneMapped: false })));
    s.position.set(x, y, z);
    s.scale.setScalar(7);
    g.add(s);
    return s;
  }
  /** a screen that redraws only when its text changes */
  private screen(g: THREE.Object3D, id: string, w: number, d: number, y: number, x: number, z: number, paint: (c: CircuitComponent) => string, draw: (c: CanvasRenderingContext2D, W: number, H: number, s: string) => void, glow = 1.2) {
    const [cv, c] = canvasOf(w * 70, d * 70);
    const t = this.own(new THREE.CanvasTexture(cv));
    t.colorSpace = THREE.SRGBColorSpace;
    const m = this.own(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: glow, roughness: 0.18 }));
    const p = this.add(g, new THREE.PlaneGeometry(w, d), m, x, y, z, false);
    p.rotation.x = -Math.PI / 2;
    let was = '\u0000';
    this.on(id, (comp) => { const s = paint(comp); if (s === was) return; was = s; draw(c, cv.width, cv.height, s); t.needsUpdate = true; });
  }

  // ---------- part models ----------
  private led(g: THREE.Object3D, id: string, col: string, amps: (c: CircuitComponent) => number, x = 0, z = 0, scale = 1, lift = 0.75, full = 0.014) {
    const q = new THREE.Group();
    q.position.set(x, lift, z);
    q.scale.setScalar(scale);
    g.add(q);
    const lens = this.own(new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.8, emissive: col, emissiveIntensity: 0, envMapIntensity: 1.35 }));
    const pts: THREE.Vector2[] = [[0, 0], [1.14, 0], [1.14, 0.38], [0.98, 0.42], [0.98, 1.9]].map(([a, b]) => new THREE.Vector2(a, b));
    for (let i = 1; i <= 14; i++) pts.push(new THREE.Vector2(0.98 * Math.cos((i / 14) * Math.PI * 0.5), 1.9 + 0.98 * Math.sin((i / 14) * Math.PI * 0.5)));
    // the metal post and cup inside the lens
    this.box(q, 0.16, 1.5, 0.3, this.tin, 0.3, 0.75, 0, 0.02);
    this.box(q, 0.12, 1.35, 0.2, this.tin, -0.32, 0.68, 0, 0.02);
    this.cyl(q, 0.16, 0.3, this.tin, 0.28, 1.5, 0, 0.3, 20);
    const body = this.add(q, new THREE.LatheGeometry(pts, 44), lens);
    body.renderOrder = 2;
    const spark = this.own(new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true, opacity: 0 }));
    this.add(q, new THREE.SphereGeometry(0.2, 12, 10), spark, 0.28, 1.66, 0, false);
    const h = this.halo(q, col, 1.8);
    const base = new THREE.Color(col);
    this.on(id, (c) => {
      const k = c.blown ? 0 : Math.min(1.15, Math.sqrt(Math.max(0, amps(c)) / full));
      const lit = k > 0.05 ? k : 0;
      lens.color.set(c.blown ? '#2b2422' : col);
      lens.opacity = c.blown ? 0.95 : 0.8 + 0.16 * lit;
      lens.emissiveIntensity = lit * 1.15;
      spark.opacity = lit;
      h.material.opacity = lit * 0.5;
      h.scale.setScalar(6 + 5 * lit);
      if (lit) this.ask(body, base, lit * 42 * scale);
    });
  }
  private dip(g: THREE.Object3D, pins: PinDef[], name: string, sub: string) {
    const ys = pins.map((p) => p.dy), top = Math.min(...ys) - 0.85, bot = Math.max(...ys) + 0.85, d = bot - top, mid = (top + bot) / 2;
    const w = 2 * Math.max(1.2, Math.min(...pins.map((p) => Math.abs(p.dx))) - 0.75);
    this.box(g, w, 1.25, d, this.epoxy, 0, 1.0, mid, 0.09);
    this.cyl(g, 0.3, 0.05, this.mat('notch', { color: '#0c0d0f', roughness: 0.8 }), 0, 1.61, top + 0.14);
    this.cyl(g, 0.13, 0.03, this.mat('dot', { color: '#4a4d52', roughness: 0.7 }), -w / 2 + 0.42, 1.625, top + 0.55);
    for (const p of pins) {
      const s = Math.sign(p.dx) || 1, x = Math.abs(p.dx);
      this.box(g, x - w / 2 + 0.1, 0.1, 0.46, this.tin, s * ((x + w / 2) / 2), 1.0, p.dy, 0.03);
      this.box(g, 0.1, 1.15, 0.46, this.tin, s * x, 0.46, p.dy, 0.03);
      this.box(g, 0.1, 0.9, 0.2, this.tin, s * x, -0.3, p.dy, 0.03);
    }
    const tall = d > w * 1.4;
    this.label(g, sub ? `${name}\n${sub}` : name, tall ? Math.min(d * 0.72, 7) : w * 0.82, tall ? w * 0.5 : Math.min(1.5, d * 0.5), 1.635, { color: '#b9bdc2', z: mid, rot: tall ? Math.PI / 2 : 0 });
  }
  private to220(g: THREE.Object3D, pins: PinDef[], name: string) {
    this.legs(g, pins, (_p, i) => [(i - (pins.length - 1) / 2) * 1, 1.1, 0], 0.13);
    this.box(g, 3.9, 3.5, 1.5, this.epoxy, 0, 2.75, 0.2, 0.1);
    const tab = new THREE.Shape([new THREE.Vector2(-1.95, 0), new THREE.Vector2(1.95, 0), new THREE.Vector2(1.95, 5.7), new THREE.Vector2(1.6, 6.1), new THREE.Vector2(-1.6, 6.1), new THREE.Vector2(-1.95, 5.7)]);
    tab.holes.push(new THREE.Path().absarc(0, 5, 0.72, 0, Math.PI * 2, true));
    this.add(g, new THREE.ExtrudeGeometry(tab, { depth: 0.48, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2 }), this.alu, 0, 1, -0.95);
    const l = this.label(g, name, 3.3, 1.2, 0, { color: '#c3c7cb' });
    l.rotation.set(0, 0, 0);
    l.position.set(0, 3.1, 0.962);
  }
  private to92(g: THREE.Object3D, pins: PinDef[], name: string) {
    this.legs(g, pins, (_p, i) => [(i - (pins.length - 1) / 2) * 0.55, 1.0, 0], 0.09);
    const s = new THREE.Shape();
    s.absarc(0, 0, 0.98, -0.72, Math.PI + 0.72, false);
    s.closePath();
    const b = this.add(g, new THREE.ExtrudeGeometry(s, { depth: 1.8, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 28 }), this.epoxy, 0, 2.75, 0);
    b.rotation.x = Math.PI / 2;
    b.rotation.z = Math.PI;
    b.position.y = 1.0;
    b.rotation.set(-Math.PI / 2, 0, 0);
    const l = this.label(g, name, 1.3, 0.7, 0, { color: '#c3c7cb' });
    l.rotation.set(0, 0, 0);
    l.position.set(0, 2.0, 0.73);
  }
  private module(g: THREE.Object3D, pins: PinDef[], col: string, name: string): { w: number; d: number; mid: number; y: number } {
    const xs = pins.map((p) => p.dx), ys = pins.map((p) => p.dy);
    const w = Math.max(4.4, Math.max(...xs) - Math.min(...xs) + 1.1), d = Math.max(3.2, Math.max(...ys) - Math.min(...ys) + 1.6), mid = (Math.max(...ys) + Math.min(...ys)) / 2;
    this.box(g, w, 0.4, d, this.mat(`mod${col}`, { color: col, roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.25, bumpMap: this.grain, bumpScale: 0.1 }), 0, 1.15, mid, 0.06);
    for (const p of pins) {
      this.box(g, 0.9, 0.9, 0.9, this.plastic('#17181a', 0.6), p.dx, 0.45, p.dy, 0.05);
      this.box(g, 0.22, 1.9, 0.22, this.brass, p.dx, 0.65, p.dy, 0.02);
      this.cyl(g, 0.34, 0.1, this.solder, p.dx, 1.39, p.dy, 0.16, 16);
    }
    if (name) this.label(g, name, w * 0.5, 0.55, 1.36, { color: '#f4f6f7', z: mid + d / 2 - 0.5 });
    return { w, d, mid, y: 1.35 };
  }
  private build(g: THREE.Group, c: CircuitComponent, pins: PinDef[]) {
    const id = c.id, cat = getCatalogItem(c.type), amps = (q: CircuitComponent) => q.branchCurrent;
    const LEDS: Record<string, string> = { LED: '#e8261c', LED_Y: '#f5b700', LED_G: '#12b04a', LED_B: '#1f5bff', LED_W: '#f2f6ff', LED_UV: '#7a35ff', LED_IR: '#3a2030' };
    if (LEDS[c.type]) { this.legs(g, pins, (p) => [p.dx > 0 ? 0.5 : -0.5, 0.8, 0]); this.led(g, id, LEDS[c.type], amps); return; }
    switch (c.type) {
      case 'R': {
        this.axial(g, 1.1, 0.82);
        const bands = getResistorColorBands(c.value);
        const t = this.tex(`r${bands}`, 512, 64, (x, W, H) => {
          const gr = x.createLinearGradient(0, 0, W, 0);
          gr.addColorStop(0, '#d2b17b'); gr.addColorStop(0.5, '#e3c896'); gr.addColorStop(1, '#d2b17b');
          x.fillStyle = gr; x.fillRect(0, 0, W, H);
          [0.19, 0.36, 0.5, 0.79].forEach((p, i) => { x.fillStyle = bands[i]; x.fillRect(W * p - 15, 0, 30, H); x.fillStyle = 'rgba(0,0,0,.16)'; x.fillRect(W * p - 16, 0, 2, H); x.fillRect(W * p + 14, 0, 2, H); });
        });
        const pr: THREE.Vector2[] = [];
        for (let i = 0; i <= 40; i++) { const u = i / 40, e = Math.min(u, 1 - u); const r = 0.36 + 0.13 * Math.exp(-(((e - 0.13) / 0.085) ** 2)); pr.push(new THREE.Vector2(e < 0.035 ? r * Math.sqrt(Math.max(0, 1 - (1 - e / 0.035) ** 2)) : r, (u - 0.5) * 2.5)); }
        const geo = new THREE.LatheGeometry(pr, 32);
        const uv = geo.attributes.uv as THREE.BufferAttribute, po = geo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, po.getY(i) / 2.5 + 0.5, uv.getX(i));
        const m = this.own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.4, clearcoat: 0.55, clearcoatRoughness: 0.28, emissive: '#ff3a00', emissiveIntensity: 0 }));
        this.add(g, geo, m, 0, 0.82, 0).rotation.z = -Math.PI / 2;
        this.on(id, (q) => { m.color.set(q.blown ? '#2a2018' : '#ffffff'); m.emissiveIntensity = q.blown ? 0 : Math.max(0, (q.stressRatio ?? 0) - 0.85) * 0.5; });
        return;
      }
      case 'PWR_R': case 'HEATER': {
        this.axial(g, 1.5, 0.95, 0.13);
        const m = this.own(new THREE.MeshPhysicalMaterial({ color: '#eceae4', roughness: 0.86, bumpMap: this.grain, bumpScale: 0.5, emissive: '#ff4a12', emissiveIntensity: 0 }));
        this.box(g, 3.1, 1.25, 1.35, m, 0, 0.95, 0, 0.06);
        this.label(g, c.type === 'HEATER' ? `HEATER ${formatSI(c.value, 'Ω')}` : `10W ${formatSI(c.value, 'Ω')}`, 2.7, 0.7, 1.585, { color: '#26282b' });
        this.on(id, (q) => { m.emissiveIntensity = q.blown ? 0 : Math.min(1.1, q.power / 6) * (c.type === 'HEATER' ? 1 : 0.25); });
        return;
      }
      case 'C': case 'SUPERCAP': {
        const big = c.type === 'SUPERCAP', r = big ? 2 : 1.25, h = big ? 2.8 : 3.9;
        this.legs(g, pins, (p) => [p.dx > 0 ? 0.5 : -0.5, 0.6, 0]);
        const t = this.tex(`cap${big}${c.value}`, 1024, 320, (x, W, H) => {
          x.fillStyle = big ? '#14524c' : '#1b2a55'; x.fillRect(0, 0, W, H);
          x.fillStyle = '#cfd6dc'; x.fillRect(W * 0.02, 0, W * 0.13, H);
          x.fillStyle = big ? '#14524c' : '#1b2a55'; for (let i = 0; i < 4; i++) x.fillRect(W * 0.055, H * (0.1 + i * 0.24), W * 0.06, 12);
          x.fillStyle = '#e8ecf0'; x.font = font(72, 700); x.textAlign = 'center';
          for (const u of [0.38, 0.8]) { x.fillText(formatSI(c.value, 'F'), W * u, H * 0.46); x.font = font(50); x.fillText(big ? '5.5V' : '16V  105°C', W * u, H * 0.72); x.font = font(72, 700); }
        });
        const side = this.own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.2 }));
        this.cyl(g, r, h, side, 0, 0.62 + h / 2, 0, r, 56);
        const ring = this.add(g, new THREE.TorusGeometry(r - 0.06, 0.11, 12, 56), side, 0, 0.62 + h, 0); ring.rotation.x = Math.PI / 2;
        const top = this.cyl(g, r - 0.1, 0.06, this.alu, 0, 0.64 + h, 0, r - 0.1, 48);
        const cut = this.mat('cut', { color: '#7d8389', metalness: 0.9, roughness: 0.55 });
        if (!big) { this.box(g, 1.7, 0.03, 0.06, cut, 0, 0.68 + h, 0, 0.01); this.box(g, 0.06, 0.03, 1.7, cut, 0, 0.68 + h, 0, 0.01); }
        this.on(id, (q) => { top.position.y = 0.64 + h + (q.blown ? 0.22 : 0); side.color.set(q.blown ? '#50443c' : '#ffffff'); });
        return;
      }
      case 'CERCAP': {
        this.legs(g, pins, (p) => [p.dx > 0 ? 0.5 : -0.5, 1.0, 0], 0.08);
        const s = this.add(g, new THREE.SphereGeometry(1, 36, 24), this.mat('cer', { color: '#c9792a', roughness: 0.5, clearcoat: 0.5, bumpMap: this.grain, bumpScale: 0.4 }), 0, 1.75, 0); s.scale.set(1.05, 1, 0.42);
        const l = this.label(g, '104', 1.1, 0.5, 0, { color: '#24190e' }); l.rotation.set(0, 0, 0); l.position.set(0, 1.8, 0.43);
        return;
      }
      case 'L': {
        this.legs(g, pins, (p) => [p.dx > 0 ? 1.1 : -1.1, 0.7, 0]);
        const core = this.add(g, new THREE.TorusGeometry(1.15, 0.5, 20, 56), this.mat('fer', { color: '#2c2f2c', roughness: 0.75, bumpMap: this.grain, bumpScale: 0.5 }), 0, 1.1, 0); core.rotation.x = Math.PI / 2;
        const turns = new THREE.InstancedMesh(this.own(new THREE.TorusGeometry(0.58, 0.085, 8, 26)), this.copper, 30), o = new THREE.Object3D();
        for (let i = 0; i < 30; i++) { const a = 0.35 + (i / 29) * (Math.PI * 2 - 0.7); o.position.set(Math.cos(a) * 1.15, 1.1, Math.sin(a) * 1.15); o.rotation.set(0, -a, 0); o.updateMatrix(); turns.setMatrixAt(i, o.matrix); }
        turns.castShadow = true; g.add(turns); this.own(turns as unknown as { dispose(): void });
        return;
      }
      case 'DIODE': case 'ZENER': case 'SCHOTTKY': case 'PWR_D': case 'PHOTOD': {
        const big = c.type === 'PWR_D' || c.type === 'SCHOTTKY';
        this.axial(g, 0.8, 0.7, big ? 0.14 : 0.1);
        const r = big ? 0.5 : 0.36, m = big ? this.epoxy : this.mat('dglass', { color: '#b5582a', roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.86 });
        const b = this.cyl(g, r, 1.85, m, 0, 0.7, 0); b.rotation.z = Math.PI / 2;
        const k = this.cyl(g, r + 0.012, 0.3, this.mat('band', { color: big ? '#d5d8db' : '#15171a', roughness: 0.4 }), 0.6, 0.7, 0); k.rotation.z = Math.PI / 2;
        return;
      }
      case 'FUSE': case 'REED': {
        this.axial(g, 1.3, 0.85);
        const t = this.cyl(g, 0.52, 2.5, this.glass, 0, 0.85, 0); t.rotation.z = Math.PI / 2; t.renderOrder = 3;
        if (c.type === 'FUSE') {
          for (const s of [-1, 1]) this.cyl(g, 0.57, 0.62, this.tin, s * 1.1, 0.85, 0).rotation.z = Math.PI / 2;
          const w = this.cyl(g, 0.035, 2, this.tin, 0, 0.85, 0, 0.035, 8); w.rotation.z = Math.PI / 2; this.on(id, (q) => { w.visible = !q.blown; });
        } else { const a = this.box(g, 1.5, 0.05, 0.22, this.tin, -0.5, 0.88, 0, 0.02); this.box(g, 1.5, 0.05, 0.22, this.tin, 0.5, 0.8, 0, 0.02); this.on(id, (q) => { a.rotation.z = q.switchClosed === false ? 0.07 : -0.03; }); }
        return;
      }
      case 'POT': case 'RHEO': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.9, 0.6, p.dy * 0.6]);
        this.box(g, 3.1, 1.5, 3.1, this.plastic('#1d4fa8'), 0, 1.3, 0, 0.12);
        this.cyl(g, 1.2, 0.14, this.alu, 0, 2.1, 0);
        const k = new THREE.Group(); k.position.y = 2.15; g.add(k);
        const knob = this.plastic('#202225', 0.55); this.cyl(k, 1.02, 1.3, knob, 0, 0.7, 0, 0.9, 48);
        for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; this.box(k, 0.09, 1.1, 0.09, knob, Math.cos(a) * 0.98, 0.66, Math.sin(a) * 0.98, 0.02); }
        this.box(k, 0.1, 0.04, 0.75, this.mat('mark', { color: '#ffffff', roughness: 0.5 }), 0, 1.37, -0.45, 0.01);
        this.on(id, (q) => { const f = c.type === 'POT' ? (q.param2 ?? 50) / 100 : Math.log10(Math.max(10, q.value) / 10) / 4; k.rotation.y = 2.4 - 4.8 * f; });
        return;
      }
      case 'NPN': case 'PNP': case 'NMOS': case 'TMP36': case 'HALL':
        this.to92(g, pins, c.type === 'NPN' ? '2N3904' : c.type === 'PNP' ? '2N3906' : c.type === 'NMOS' ? '2N7000' : c.type); return;
      case 'PHOTOT': this.legs(g, pins, (p) => [Math.sign(p.dy) * 0.4, 0.8, 0]); this.led(g, id, '#26303a', () => 0); return;
      case 'TIP31': case 'TIP120': case 'PMOS': case 'NMOS_P': case 'SCR': case 'REG5': case 'REG33': case 'LM317':
        this.to220(g, pins, ({ PMOS: 'IRF9540', NMOS_P: 'IRLZ44N', SCR: 'TYN612', REG5: 'L7805CV', REG33: 'AMS1117', LM317: 'LM317T' } as Record<string, string>)[c.type] ?? c.type); return;
      case 'VDC': case 'BATT9': case 'AA': {
        this.legs(g, pins, (p) => [0, 0.5, p.dy * 0.8], 0.14);
        if (c.type === 'AA') {
          const n = Math.max(1, Math.min(4, Math.ceil(c.value / 2)));
          const holder = this.plastic('#1b1c1f', 0.6); this.box(g, n * 1.55 + 0.5, 0.5, 5.1, holder, 0, 0.8, 0, 0.1);
          const t = this.tex('aa', 512, 256, (x, W, H) => { x.fillStyle = '#1f2124'; x.fillRect(0, 0, W, H); x.fillStyle = '#c98a2c'; x.fillRect(0, 0, W, H * 0.34); x.fillStyle = '#f2f2f0'; x.font = font(56, 700); x.fillText('AA 1.5V', 30, H * 0.72); x.fillText('AA 1.5V', 290, H * 0.72); });
          for (let i = 0; i < n; i++) { const q = new THREE.Group(); q.position.set((i - (n - 1) / 2) * 1.55, 1.7, 0); q.rotation.x = Math.PI / 2; if (i % 2) q.rotation.z = Math.PI; g.add(q); this.cyl(q, 0.72, 4.1, this.own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.3, metalness: 0.25, clearcoat: 0.8 })), 0, 0, 0); this.cyl(q, 0.26, 0.22, this.tin, 0, -2.15, 0); this.cyl(q, 0.6, 0.06, this.tin, 0, 2.06, 0); }
          return;
        }
        const nine = c.type === 'BATT9', volts = `${Number(c.value.toFixed(1))}V`;
        this.box(g, 3.5, 2.4, 4.6, this.own(new THREE.MeshPhysicalMaterial({ color: nine ? '#1f2124' : '#20242b', roughness: 0.32, metalness: 0.2, clearcoat: 0.7 })), 0, 1.75, 0.1, 0.22);
        this.box(g, 3.54, 2.44, 1.3, this.own(new THREE.MeshPhysicalMaterial({ color: nine ? '#c98a2c' : '#c22a25', roughness: 0.3, metalness: nine ? 0.7 : 0.15, clearcoat: 0.8 })), 0, 1.75, -1.5, 0.22);
        this.label(g, volts, 2.9, 1.5, 2.975, { color: '#f3f4f5', z: 0.75, bold: 700 });
        this.label(g, '+', 0.8, 0.8, 2.985, { color: '#ffffff', z: -1.5, x: -0.9, bold: 700 });
        this.cyl(g, 0.42, 0.34, this.tin, -0.8, 1.9, -2.3, 0.42, 24).rotation.x = Math.PI / 2; const s = this.cyl(g, 0.55, 0.34, this.tin, 0.8, 1.9, -2.3, 0.48, 6); s.rotation.x = Math.PI / 2;
        return;
      }
      case 'COIN': this.legs(g, pins, (p) => [0, 0.5, p.dy * 0.8], 0.14); this.box(g, 4.3, 0.6, 3.2, this.plastic('#1b1c1f', 0.6), 0, 0.75, 0, 0.15); this.cyl(g, 1.95, 0.5, this.alu, 0, 1.25, 0, 1.9, 64); this.label(g, 'CR2032\n+ 3V', 2.5, 1.3, 1.515, { color: '#5c6268' }); return;
      case 'SOLAR': {
        this.legs(g, pins, (p) => [0, 0.5, p.dy * 0.8], 0.14);
        const t = this.tex('solar', 512, 512, (x, W, H) => { const gr = x.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#0d1c4a'); gr.addColorStop(0.5, '#16306f'); gr.addColorStop(1, '#0b1840'); x.fillStyle = gr; x.fillRect(0, 0, W, H); const r = rng(5); for (let i = 0; i < 260; i++) { x.fillStyle = `rgba(90,130,230,${0.07 * r()})`; x.beginPath(); const a = r() * W, b = r() * H; x.moveTo(a, b); x.lineTo(a + 60 * r(), b + 70 * r()); x.lineTo(a - 50 * r(), b + 60 * r()); x.fill(); } x.strokeStyle = '#cfd6de'; x.lineWidth = 3; for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(0, (i * H) / 4); x.lineTo(W, (i * H) / 4); x.stroke(); } x.lineWidth = 1; for (let i = 0; i < 40; i++) { x.beginPath(); x.moveTo((i * W) / 40, 0); x.lineTo((i * W) / 40, H); x.stroke(); } });
        this.box(g, 5.4, 0.4, 4.8, this.plastic('#101214'), 0, 1.1, 0, 0.08);
        this.add(g, new THREE.PlaneGeometry(5, 4.4), this.own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.25, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 })), 0, 1.31, 0).rotation.x = -Math.PI / 2; return;
      }
      case 'GND': {
        this.cyl(g, 0.34, 0.5, this.plastic('#131416'), 0, 0.2, -1); const r = this.add(g, new THREE.TorusGeometry(0.5, 0.1, 12, 32), this.tin, 0, 0.85, -1); r.rotation.y = Math.PI / 2; return;
      }
      case 'CLK': case 'VAC': case 'SQUARE': case 'TRIANGLE': case 'IDC': {
        if (c.type === 'CLK') {
          this.legs(g, pins, () => [0.9, 0.4, 0]); this.box(g, 3.1, 1.3, 2.3, this.alu, 0, 1.05, 0, 0.3); this.label(g, `CLK\n${c.value} Hz`, 2.3, 1.4, 1.715, { color: '#4a5056' });
          const d = this.own(new THREE.MeshStandardMaterial({ color: '#143', emissive: '#3dff7a', emissiveIntensity: 0 })); this.cyl(g, 0.14, 0.06, d, 1.15, 1.72, 0.75); this.on(id, (q) => { d.emissiveIntensity = (q.pinVoltages.Y ?? 0) > 2.5 ? 3 : 0; }); return;
        }
        this.legs(g, pins, (p) => [0, 0.5, p.dy * 0.7], 0.13); this.box(g, 4, 2.3, 3.3, this.plastic('#1f4f86'), 0, 1.6, 0, 0.14);
        this.label(g, `${c.type === 'VAC' ? 'AC' : c.type === 'IDC' ? 'CURRENT' : c.type}\n${formatSI(c.value, c.type === 'IDC' ? 'mA' : 'V')}${c.param2 ? `  ${c.param2} Hz` : ''}`, 3.4, 1.8, 2.765, { color: '#f1f4f7' }); return;
      }
      case 'SW': case 'TILT': case 'SPDT': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.9, 0.4, p.dy * 0.6], 0.13);
        if (c.type === 'TILT') { const q = new THREE.Group(); q.position.y = 1; g.add(q); this.cyl(q, 0.62, 2.3, this.alu).rotation.z = Math.PI / 2; this.on(id, (k) => { q.rotation.z = k.switchClosed === false ? 0.2 : -0.2; }); return; }
        this.box(g, 3, 1.5, 1.9, this.plastic(c.type === 'SW' ? '#9c1f1c' : '#1b1c1f'), 0, 1.15, 0, 0.1); this.box(g, 3.06, 0.14, 1.96, this.alu, 0, 1.95, 0, 0.04); this.cyl(g, 0.56, 0.7, this.tin, 0, 2.3, 0, 0.56, 32);
        const a = new THREE.Group(); a.position.y = 2.45; g.add(a); this.cyl(a, 0.2, 2, this.tin, 0, 1, 0, 0.32); this.add(a, new THREE.SphereGeometry(0.32, 20, 14), this.tin, 0, 2, 0);
        this.on(id, (k, _t, dt) => { const to = k.switchClosed === false ? 0.38 : -0.38; a.rotation.z += (to - a.rotation.z) * Math.min(1, dt * 16); }); return;
      }
      case 'PUSH': case 'PUSH_NC': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 1.1, 0.4, 0], 0.12); this.box(g, 2.5, 1.1, 2.5, this.plastic('#1b1c1f'), 0, 0.95, 0, 0.08); this.box(g, 2.44, 0.1, 2.44, this.alu, 0, 1.53, 0, 0.04);
        for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.cyl(g, 0.14, 0.05, this.tin, x * 0.95, 1.6, z * 0.95);
        const b = this.cyl(g, 0.85, 1, this.plastic(c.type === 'PUSH' ? '#c9a11a' : '#b5201b', 0.35), 0, 2, 0, 0.8); this.on(id, (k, _t, dt) => { const to = k.switchClosed === false ? 2 : 1.68; b.position.y += (to - b.position.y) * Math.min(1, dt * 20); }); return;
      }
      case 'LOGIC_IN': {
        this.legs(g, pins, () => [1, 0.4, 0]); this.box(g, 3.3, 1.5, 2.3, this.plastic('#1b1c1f'), 0, 1.05, 0, 0.1);
        const rk = new THREE.Group(); rk.position.y = 1.8; g.add(rk); const m = this.own(new THREE.MeshPhysicalMaterial({ color: '#c9241f', roughness: 0.25, clearcoat: 0.8, emissive: '#ff2a1a', emissiveIntensity: 0 })); this.box(rk, 2.6, 0.75, 1.6, m, 0, 0, 0, 0.14); this.label(rk, '0    1', 2.2, 0.9, 0.385, { color: '#ffffff', bold: 700 });
        this.on(id, (k, _t, dt) => { const o = k.switchClosed !== false; rk.rotation.z += ((o ? -0.17 : 0.17) - rk.rotation.z) * Math.min(1, dt * 18); m.emissiveIntensity = o ? 0.9 : 0; }); return;
      }
      case 'DIP4': {
        this.legs(g, pins, (p) => [1, 0.4, p.dy]); this.box(g, 2.8, 1.5, 5.8, this.plastic('#a81e1b'), 0, 1.05, 0, 0.08);
        pins.forEach((p, i) => { this.box(g, 1.7, 0.04, 0.55, this.mat('slot', { color: '#330b0a', roughness: 0.8 }), 0, 1.81, p.dy, 0.01); const s = this.box(g, 0.6, 0.36, 0.44, this.plastic('#f2f2ef'), 0, 1.92, p.dy, 0.05); this.on(id, (k) => { s.position.x = (k.value >> i) & 1 ? 0.5 : -0.5; }); this.label(g, String(1 << i), 0.5, 0.5, 1.82, { color: '#ffffff', x: -1.1, z: p.dy }); }); return;
      }
      case 'RELAY': case 'OPTO': if (c.type === 'OPTO') { this.dip(g, pins, 'PC817', ''); return; } {
        pins.forEach((p) => this.wirePath(g, [[p.dx, -0.5, p.dy], [p.dx, 0.3, p.dy], [Math.sign(p.dx) * 2, 0.3, p.dy], [Math.sign(p.dx) * 2, 0.6, p.dy]], 0.12)); this.box(g, 5.2, 4, 4.2, this.plastic('#1e59b8', 0.3), 0, 2.4, 0, 0.14); this.label(g, 'SRD-05VDC\n10A 250VAC', 4.2, 1.7, 4.415, { color: '#e9f0fb' });
        const d = this.own(new THREE.MeshStandardMaterial({ color: '#300', emissive: '#ff3322', emissiveIntensity: 0 })); this.cyl(g, 0.18, 0.06, d, 2.1, 4.42, 1.6); this.on(id, (k) => { d.emissiveIntensity = k.state?.on === 1 ? 4 : 0; }); return;
      }
      case 'BUZZER': this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.9, 0.4, 0]); this.cyl(g, 1.95, 2.6, this.plastic('#17181a', 0.5), 0, 1.75, 0, 1.95, 56); this.cyl(g, 0.38, 0.03, this.mat('hole', { color: '#000', roughness: 1 }), 0, 3.06, 0); this.label(g, '+', 0.9, 0.9, 3.07, { color: '#e6e8ea', x: -1.25, bold: 700 }); return;
      case 'SPEAKER': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 1.2, 0.5, 0], 0.13); this.cyl(g, 1.6, 0.9, this.alu, 0, 0.9, 0); this.cyl(g, 1.7, 1, this.alu, 0, 1.75, 0, 3, 64);
        const rim = this.add(g, new THREE.TorusGeometry(2.72, 0.24, 14, 64), this.mat('rub', { color: '#17181a', roughness: 0.85 }), 0, 2.28, 0); rim.rotation.x = Math.PI / 2;
        const cone = new THREE.Group(); g.add(cone); this.add(cone, new THREE.LatheGeometry([[0, 1.72], [0.6, 1.66], [0.8, 1.5], [2.6, 2.24]].map(([a, b]) => new THREE.Vector2(a, b)), 56), this.mat('cone', { color: '#2c2e31', roughness: 0.92, side: THREE.DoubleSide, bumpMap: this.grain, bumpScale: 0.8 })); this.on(id, (k) => { cone.position.y = k.blown ? 0 : Math.max(-0.14, Math.min(0.14, k.branchCurrent * 0.9)); }); return;
      }
      case 'MIC': case 'LDR': case 'PIR': case 'FSR': case 'NTC': case 'FLEX': case 'SOIL': {
        if (c.type === 'LDR') {
          this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.45, 0.7, 0], 0.09);
          const t = this.tex('ldr', 256, 256, (x, W) => { x.fillStyle = '#d9a25a'; x.fillRect(0, 0, W, W); x.strokeStyle = '#8f2f16'; x.lineWidth = 17; x.beginPath(); for (let i = 0; i < 6; i++) { const y = 46 + i * 33; x.moveTo(50, y); x.lineTo(206, y); if (i < 5) { const u = i % 2 ? 50 : 206; x.moveTo(u, y); x.lineTo(u, y + 33); } } x.stroke(); });
          const top = this.own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 })); this.cyl(g, 1.15, 0.5, [this.plastic('#d9a25a'), top, this.plastic('#d9a25a')], 0, 1, 0, 1.15, 48); return;
        }
        if (c.type === 'NTC') { this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.35, 1.0, 0], 0.07); this.add(g, new THREE.SphereGeometry(0.62, 28, 20), this.mat('ntc', { color: '#1a1c1e', roughness: 0.3, clearcoat: 0.8 }), 0, 1.45, 0).scale.set(1, 1.1, 0.8); return; }
        const b = this.module(g, pins, c.type === 'PIR' ? '#1a6b36' : c.type === 'MIC' ? '#7d1f22' : '#173f7d', cat.label);
        if (c.type === 'PIR') { const dm = this.add(g, new THREE.SphereGeometry(1.75, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), this.mat('fres', { color: '#f4f5f3', roughness: 0.35, transparent: true, opacity: 0.94, flatShading: true }), 0, b.y, b.mid); const l = this.own(new THREE.MeshStandardMaterial({ color: '#300', emissive: '#ff2a1a', emissiveIntensity: 0 })); this.cyl(g, 0.16, 0.12, l, b.w / 2 - 0.5, b.y + 0.05, b.mid - b.d / 2 + 0.5); this.on(id, (k) => { l.emissiveIntensity = k.switchClosed !== false ? 4 : 0; dm.visible = true; }); }
        else if (c.type === 'MIC') { this.cyl(g, 1, 0.9, this.alu, 0, b.y + 0.45, b.mid); this.cyl(g, 0.86, 0.04, this.mat('felt', { color: '#0e0f10', roughness: 1 }), 0, b.y + 0.91, b.mid); }
        else { this.cyl(g, 1.05, 0.1, this.mat('pad', { color: '#9aa0a6', roughness: 0.5, metalness: 0.4 }), 0, b.y + 0.06, b.mid - 0.2); }
        return;
      }
      case 'MOTOR': case 'FAN': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.7, 0.5, 0], 0.13); const rotor = new THREE.Group(); g.add(rotor);
        if (c.type === 'MOTOR') { this.cyl(g, 1.9, 3.4, this.alu, 0, 2.2, 0, 1.9, 64); this.cyl(g, 1.94, 0.5, this.plastic('#f0efe9'), 0, 0.75, 0); this.cyl(g, 0.62, 0.3, this.alu, 0, 4, 0); rotor.position.y = 4.2; this.cyl(rotor, 0.14, 1.3, this.tin, 0, 0.5, 0); }
        else { const fr = new THREE.Shape(); fr.moveTo(-2.9, -2.9); fr.lineTo(2.9, -2.9); fr.lineTo(2.9, 2.9); fr.lineTo(-2.9, 2.9); fr.closePath(); fr.holes.push(new THREE.Path().absarc(0, 0, 2.6, 0, Math.PI * 2, true)); this.add(g, new THREE.ExtrudeGeometry(fr, { depth: 1.5, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, curveSegments: 40 }), this.plastic('#17181a', 0.55), 0, 0.6, 0).rotation.x = -Math.PI / 2; rotor.position.y = 1.35; }
        const hub = this.plastic(c.type === 'FAN' ? '#26282b' : '#d2541b', 0.35); this.cyl(rotor, c.type === 'FAN' ? 0.95 : 0.42, c.type === 'FAN' ? 1.1 : 0.55, hub, 0, c.type === 'FAN' ? 0 : 0.9, 0, undefined, 32);
        const n = c.type === 'FAN' ? 7 : 3, R = c.type === 'FAN' ? 1.65 : 2.3; for (let i = 0; i < n; i++) { const q = new THREE.Group(); q.rotation.y = (i / n) * Math.PI * 2; rotor.add(q); const bl = this.add(q, new THREE.SphereGeometry(1, 20, 12), hub, 0.5 + R / 2, c.type === 'FAN' ? 0 : 0.9, 0); bl.scale.set(R / 2, 0.06, c.type === 'FAN' ? 0.62 : 0.42); bl.rotation.x = 0.55; }
        this.on(id, (k, _t, dt) => { rotor.rotation.y -= (k.blown ? 0 : (k.state?.emf ?? 0)) * dt * 4.2; }); return;
      }
      case 'LAMP': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 0.6, 0.5, 0], 0.12); this.cyl(g, 1.05, 1.3, this.plastic('#17181a'), 0, 0.9, 0, 1.15);
        for (let i = 0; i < 4; i++) { const r = this.add(g, new THREE.TorusGeometry(0.88, 0.13, 10, 40), this.brass, 0, 1.65 + i * 0.24, 0); r.rotation.x = Math.PI / 2; } this.cyl(g, 0.86, 1.1, this.brass, 0, 2, 0);
        const fil = this.own(new THREE.MeshBasicMaterial({ color: '#5a4630', toneMapped: false })); this.wirePath(g, [[-0.5, 2.5, 0], [-0.55, 3.7, 0]], 0.04); this.wirePath(g, [[0.5, 2.5, 0], [0.55, 3.7, 0]], 0.04); const hx: THREE.Vector3[] = []; for (let i = 0; i <= 90; i++) { const u = i / 90; hx.push(new THREE.Vector3(-0.55 + 1.1 * u, 3.7 + 0.09 * Math.sin(u * 75), 0.09 * Math.cos(u * 75))); } this.add(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hx), 180, 0.03, 6), fil, 0, 0, 0, false);
        const gl = this.own(new THREE.MeshPhysicalMaterial({ color: '#fff8ea', roughness: 0.03, transparent: true, opacity: 0.2, clearcoat: 1, emissive: '#ffb24d', emissiveIntensity: 0, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.8 })); const bulb = this.add(g, new THREE.LatheGeometry([[0.84, 2.4], [0.95, 2.7], [1.45, 3.3], [1.62, 4], [1.45, 4.7], [0.95, 5.25], [0.4, 5.48], [0, 5.52]].map(([a, b]) => new THREE.Vector2(a, b)), 48), gl, 0, 0, 0, false); bulb.renderOrder = 3; const h = this.halo(g, '#ffb14a', 3.8), cc = new THREE.Color('#ffb869'), hot = new THREE.Color('#fff0c9'), cold = new THREE.Color('#4a3c2c');
        this.on(id, (k) => { const u = k.blown ? 0 : Math.min(1, k.power / 1.7); fil.color.copy(cold).lerp(hot, Math.min(1, u * 1.6)); gl.emissiveIntensity = u * 0.9; gl.opacity = 0.2 + 0.2 * u; h.material.opacity = u * 0.85; h.scale.setScalar(6 + 6 * u); if (u > 0.03) this.ask(bulb, cc, u * 130); }); return;
      }
      case 'RGB': {
        this.legs(g, pins, (p, i) => [(i - 1.5) * 0.4, 0.8, 0], 0.08);
        const i3 = (q: CircuitComponent) => [q.state?.iDV ?? 0, q.state?.iDV1 ?? 0, q.state?.iDV2 ?? 0].map((v) => Math.min(1, Math.max(0, v) / 0.012)); this.led(g, id, '#eef1f4', () => 0); const h = this.halo(g, '#ffffff', 2.6), col = new THREE.Color(), core = this.own(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, toneMapped: false })); const s = this.add(g, new THREE.SphereGeometry(0.7, 20, 14), core, 0, 2.5, 0, false);
        this.on(id, (k) => { const v = i3(k), m = Math.max(...v); if (m < 0.01 || k.blown) { core.opacity = 0; h.material.opacity = 0; return; } col.setRGB(v[0] / m, v[1] / m, v[2] / m); core.color.copy(col); core.opacity = 0.85; h.material.color.copy(col); h.material.opacity = 0.75 * Math.sqrt(m); this.ask(s, col, 45 * m); }); return;
      }
      case 'TRAFFIC': { const b = this.module(g, pins, '#15171a', ''); (['#e8261c', '#f5b700', '#12b04a'] as const).forEach((k, i) => this.led(g, id, k, (q) => q.state?.[['iDV', 'iDV1', 'iDV2'][i]] ?? 0, 0, b.mid + (i - 1) * 1.35, 0.52, b.y, 0.012)); return; }
      case 'BAR8': {
        this.legs(g, pins, (p) => [-0.9, 0.4, p.dy]); const ys = pins.map((p) => p.dy), mid = (Math.min(...ys) + Math.max(...ys)) / 2; this.box(g, 2.5, 1.5, 8.5, this.plastic('#1b1c1f'), 0, 1.05, mid, 0.06);
        pins.forEach((p, i) => { const m = this.own(new THREE.MeshPhysicalMaterial({ color: '#5a1410', roughness: 0.25, clearcoat: 0.6, emissive: '#ff2410', emissiveIntensity: 0 })); this.box(g, 1.6, 0.08, 0.6, m, 0, 1.83, p.dy, 0.03); this.on(id, (q) => { m.emissiveIntensity = ((q.state?.bits ?? 0) >> i) & 1 ? 2.6 : 0; }); }); return;
      }
      case 'SEG7': case 'NUM8': {
        const ys = pins.map((p) => p.dy), mid = (Math.min(...ys) + Math.max(...ys)) / 2, d = Math.max(6, Math.max(...ys) - Math.min(...ys) + 1.4); this.legs(g, pins, (p) => [-2, 0.4, p.dy]); this.box(g, 5, 1.9, d, this.plastic('#141517', 0.5), 0, 1.25, mid, 0.08);
        const SEG = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71], n = c.type === 'SEG7' ? 1 : 3;
        this.screen(g, id, 4.5, Math.min(5.6, d - 0.6), 2.215, 0, mid, (q) => (c.type === 'SEG7' ? (q.state?.hexVal ?? 0).toString(16) : String(q.state?.bits ?? 0).padStart(3, ' ')), (x, W, H, s) => { x.fillStyle = '#0d0d0e'; x.fillRect(0, 0, W, H); const w = (W / n) * 0.62, h = Math.min(H * 0.8, w * 1.75), th = w * 0.17; for (let i = 0; i < n; i++) { const ch = s[i] ?? ' ', bitsOn = ch === ' ' ? 0 : SEG[parseInt(ch, 16)]; x.save(); x.translate((W / n) * (i + 0.5), H / 2); x.transform(1, 0, -0.1, 1, 0, 0); const seg = (on: number, ax: number, ay: number, len: number, v: boolean) => { x.fillStyle = on ? '#ff3320' : '#231312'; x.beginPath(); const a = th / 2, b = len / 2; (v ? [[ax, ay - b], [ax + a, ay - b + a], [ax + a, ay + b - a], [ax, ay + b], [ax - a, ay + b - a], [ax - a, ay - b + a]] : [[ax - b, ay], [ax - b + a, ay - a], [ax + b - a, ay - a], [ax + b, ay], [ax + b - a, ay + a], [ax - b + a, ay + a]]).forEach(([p, q], j) => (j ? x.lineTo(p, q) : x.moveTo(p, q))); x.fill(); }; const a = w / 2, b = h / 2, l = w * 0.94, k = b * 0.94; seg(bitsOn & 1, 0, -b, l, false); seg(bitsOn & 2, a, -b / 2, k, true); seg(bitsOn & 4, a, b / 2, k, true); seg(bitsOn & 8, 0, b, l, false); seg(bitsOn & 16, -a, b / 2, k, true); seg(bitsOn & 32, -a, -b / 2, k, true); seg(bitsOn & 64, 0, 0, l, false); x.restore(); } }); return;
      }
      case 'VMETER': case 'AMETER': case 'FREQ': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 1.2, 0.5, 0], 0.13); this.box(g, 4, 1.9, 3, this.plastic(c.type === 'VMETER' ? '#8f1d1b' : c.type === 'AMETER' ? '#1b3f8f' : '#4b2a86', 0.4), 0, 1.4, 0, 0.18); this.label(g, c.type === 'VMETER' ? 'VOLTS' : c.type === 'AMETER' ? 'AMPS' : 'HERTZ', 2.4, 0.5, 2.36, { color: '#ffffff', z: 1 });
        const f = (v: number, u: string) => (Math.abs(v) >= 1 || u === 'Hz' ? `${v.toFixed(2)} ${u}` : `${(v * 1000).toFixed(1)} m${u}`);
        this.screen(g, id, 3.3, 1.45, 2.36, 0, -0.4, (q) => (c.type === 'VMETER' ? f((q.pinVoltages.A ?? 0) - (q.pinVoltages.B ?? 0), 'V') : c.type === 'AMETER' ? f(q.branchCurrent, 'A') : f(q.state?.hz ?? 0, 'Hz')), (x, W, H, s) => { x.fillStyle = '#b9c8a4'; x.fillRect(0, 0, W, H); x.fillStyle = '#1b231a'; x.font = `700 ${H * 0.52}px "Courier New", monospace`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(s, W / 2, H * 0.53, W * 0.92); }, 0.3); return;
      }
      case 'XFMR': {
        this.legs(g, pins, (p) => [Math.sign(p.dx) * 1.2, 0.5, p.dy], 0.12); for (let i = 0; i < 9; i++) this.box(g, 3.9, 0.17, 3.7, this.mat(`lam${i % 2}`, { color: i % 2 ? '#6c7278' : '#7d848a', metalness: 0.9, roughness: 0.45 }), 0, 0.9 + i * 0.2, 0, 0.02);
        const t = this.tex('coil', 256, 256, (x, W) => { for (let i = 0; i < 32; i++) { const gr = x.createLinearGradient(0, i * 8, 0, i * 8 + 8); gr.addColorStop(0, '#7a3c17'); gr.addColorStop(0.5, '#e08a4c'); gr.addColorStop(1, '#7a3c17'); x.fillStyle = gr; x.fillRect(0, i * 8, W, 8); } }); this.box(g, 2.5, 3.1, 2.5, this.own(new THREE.MeshPhysicalMaterial({ map: t, metalness: 0.7, roughness: 0.32, clearcoat: 0.5 })), 0, 1.9, 0, 0.3); return;
      }
      case 'ARDUINO': {
        this.box(g, 9.4, 0.5, 6.4, this.mat('uno', { color: '#0b6f78', roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.2, bumpMap: this.grain, bumpScale: 0.08 }), 0, 1.2, 0, 0.08);
        for (const z of [-2.85, 2.85]) { this.box(g, 6.4, 1.5, 0.85, this.plastic('#141517', 0.6), 0.7, 2.15, z, 0.04); for (let i = 0; i < 7; i++) this.box(g, 0.36, 0.03, 0.36, this.mat('sock', { color: '#2b2d30', roughness: 0.9 }), -1.9 + i * 0.87, 2.91, z, 0.01); }
        this.box(g, 2.6, 1.9, 2.2, this.alu, -3.9, 2.35, -1.2, 0.08); this.box(g, 1.9, 1.5, 1.3, this.plastic('#141517'), -4, 2.15, 1.6, 0.12); this.box(g, 5, 0.95, 1.5, this.epoxy, 1.2, 1.9, 0.4, 0.06); this.label(g, 'ATMEGA328P', 3.8, 0.7, 2.39, { color: '#b9bdc2', x: 1.2, z: 0.4 }); this.label(g, 'UNO', 1.9, 0.9, 1.462, { color: '#ffffff', x: 1.2, z: -1.25, bold: 700 });
        for (const p of pins) { this.box(g, 0.24, 1.7, 0.24, this.brass, p.dx, 0.35, p.dy, 0.02); this.cyl(g, 0.34, 0.1, this.solder, p.dx, 1.48, p.dy, 0.16, 16); this.label(g, p.label, 0.95, 0.42, 1.463, { color: '#ffffff', x: p.dx - Math.sign(p.dx) * 0.85, z: p.dy }); }
        const d = this.own(new THREE.MeshStandardMaterial({ color: '#432', emissive: '#ffb020', emissiveIntensity: 0 })); this.box(g, 0.4, 0.2, 0.25, d, 3, 1.52, -1.6, 0.04); this.on(id, (q) => { d.emissiveIntensity = q.state?.d13 ? 5 : 0; }); return;
      }
    }
    const extra = EXTRA[c.type];
    const both = pins.some((p) => p.dx < 0) && pins.some((p) => p.dx > 0) && pins.length >= 2;
    const GATE: Record<string, string> = { AND: '74HC08', OR: '74HC32', NAND: '74HC00', NOR: '74HC02', XOR: '74HC86', NOT: '74HC04', IC555: 'NE555P', DFF: '74HC74', SR_LATCH: '74HC279', COUNTER4: '74HC161', SHIFT4: '74HC195', FPGA: 'iCE40', OPAMP: 'TL072CP', HC595: '74HC595', CD4017: 'CD4017BE', SCHMITT: '74HC14', ADD4: '74HC283', DEC3: '74HC138', OPAMP5: 'MCP6002', COMP: 'LM393', AMP386: 'LM386N', INAMP: 'AD620', HBRIDGE: 'DRV8871', CUSTOM_IC: c.label };
    if (both && (!extra || ['Logic', 'Chips', 'Semiconductors'].includes(extra.group) || c.type === 'CUSTOM_IC')) this.dip(g, pins, GATE[c.type] ?? c.type, GATE[c.type] && c.type !== 'CUSTOM_IC' ? cat.label.toUpperCase() : '');
    else { const b = this.module(g, pins, '#1b3f6f', cat.label); this.box(g, 1.9, 0.7, 1.9, this.epoxy, 0, b.y + 0.35, b.mid - 0.2, 0.05); }
  }

  // ---------- board ----------
  private board(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[]) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const c of cs) for (const p of getComponentPins(c, chips)) { const w = getPinWorldPos(c, p); x0 = Math.min(x0, w.x, c.x - 1.5); x1 = Math.max(x1, w.x, c.x + 1.5); z0 = Math.min(z0, w.y, c.y - 1.5); z1 = Math.max(z1, w.y, c.y + 1.5); }
    x0 -= 2.6; x1 += 2.6; z0 -= 3; z1 += 2.8;
    const W = x1 - x0, D = z1 - z0, k = Math.min(64, 4096 / Math.max(W, D));
    const [cm, m] = canvasOf(W * k, D * k), [ch, h] = canvasOf(W * k, D * k), [cr, r] = canvasOf(W * k, D * k); // colour, height, roughness(G)/metal(B)
    const X = (x: number) => (x - x0) * k, Z = (z: number) => (z - z0) * k, rand = rng(3);
    m.fillStyle = '#06351d'; m.fillRect(0, 0, cm.width, cm.height);
    for (let i = 0; i < 9000; i++) { m.fillStyle = `rgba(${rand() > 0.5 ? '90,190,130' : '0,20,8'},${0.05 * rand()})`; m.fillRect(rand() * cm.width, rand() * cm.height, 1 + rand() * 5, 1 + rand() * 1.5); }
    h.fillStyle = '#606060'; h.fillRect(0, 0, ch.width, ch.height); r.fillStyle = 'rgb(0,96,0)'; r.fillRect(0, 0, cr.width, cr.height);
    // copper pour with clearance around the traces
    const pour = (g: CanvasRenderingContext2D, f: string) => { g.fillStyle = f; g.beginPath(); g.roundRect(0.5 * k, 0.5 * k, (W - 1) * k, (D - 1) * k, 0.5 * k); g.fill(); };
    pour(m, 'rgba(24,104,58,.42)'); pour(h, '#747474');
    this.paths = [];
    const routes = ws.map((w) => {
      const a = cs.find((c) => c.id === w.fromCompId), b = cs.find((c) => c.id === w.toCompId); if (!a || !b) return null;
      const pa = getComponentPins(a, chips).find((p) => p.id === w.fromPinId), pb = getComponentPins(b, chips).find((p) => p.id === w.toPinId); if (!pa || !pb) return null;
      const s = getPinWorldPos(a, pa), e = getPinWorldPos(b, pb);
      const dx = e.x - s.x, dz = e.y - s.y, cham = Math.min(0.9, Math.abs(dx) / 2, Math.abs(dz) / 2);
      const pts = [[s.x, s.y], [e.x - Math.sign(dx) * cham, s.y], [e.x, s.y + Math.sign(dz) * cham], [e.x, e.y]];
      const v = pts.map(([x, z]) => new THREE.Vector3(x, 0.07, z)); let len = 0; for (let i = 1; i < v.length; i++) len += v[i].distanceTo(v[i - 1]);
      this.paths.push({ w: w.id, pts: v, len }); return pts;
    }).filter(Boolean) as number[][][];
    const stroke = (g: CanvasRenderingContext2D, style: string, width: number) => { g.strokeStyle = style; g.lineWidth = width * k; g.lineJoin = g.lineCap = 'round'; for (const pts of routes) { g.beginPath(); pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); g.stroke(); } };
    stroke(m, '#062f1a', 0.86); stroke(h, '#5c5c5c', 0.86); stroke(m, '#1d7743', 0.44); stroke(m, '#23844c', 0.26); stroke(h, '#a8a8a8', 0.44);
    // soft contact shadow under every body
    for (const c of cs) { const ps = getComponentPins(c, chips).map((p) => getPinWorldPos(c, p)); const rx = Math.max(1.7, ...ps.map((p) => Math.abs(p.x - c.x) * 0.95)), rz = Math.max(1.7, ...ps.map((p) => Math.abs(p.y - c.y) * 0.95)); m.save(); m.translate(X(c.x + 0.25), Z(c.y + 0.1)); m.scale(rx * k, rz * k); const gr = m.createRadialGradient(0, 0, 0, 0, 0, 1.25); gr.addColorStop(0, 'rgba(0,10,4,.72)'); gr.addColorStop(0.6, 'rgba(0,10,4,.42)'); gr.addColorStop(1, 'rgba(0,10,4,0)'); m.fillStyle = gr; if (c.type !== 'GND') m.fillRect(-1.25, -1.25, 2.5, 2.5); m.restore(); }
    const pad = (x: number, z: number, sq: boolean) => {
      const R = 0.62 * k, px = X(x), pz = Z(z);
      const shape = (g: CanvasRenderingContext2D, f: string, q = 1) => { g.fillStyle = f; g.beginPath(); if (sq) g.roundRect(px - R * q, pz - R * q, 2 * R * q, 2 * R * q, R * 0.2); else g.arc(px, pz, R * q, 0, 7); g.fill(); };
      shape(m, '#0a3a22', 1.22); shape(h, '#555', 1.22); const gr = m.createRadialGradient(px - R * 0.3, pz - R * 0.3, 0, px, pz, R * 1.3); gr.addColorStop(0, '#e6c06a'); gr.addColorStop(1, '#b98a35'); m.fillStyle = gr; m.beginPath(); if (sq) m.roundRect(px - R, pz - R, 2 * R, 2 * R, R * 0.2); else m.arc(px, pz, R, 0, 7); m.fill(); shape(h, '#b4b4b4'); shape(r, 'rgb(0,70,255)'); m.fillStyle = '#0b0c0b'; m.beginPath(); m.arc(px, pz, R * 0.4, 0, 7); m.fill();
    };
    const holes: [number, number][] = [];
    for (const c of cs) getComponentPins(c, chips).forEach((p, i) => { const w = getPinWorldPos(c, p); pad(w.x, w.y, i === 0); holes.push([w.x, w.y]); });
    // silkscreen
    m.fillStyle = m.strokeStyle = '#e9ece6'; m.textAlign = 'center'; m.textBaseline = 'middle';
    for (const c of cs) {
      const ps = getComponentPins(c, chips).map((p) => getPinWorldPos(c, p)); const t = Math.min(c.y - 1.45, ...ps.map((p) => p.y - 0.95)), b = Math.max(c.y + 1.45, ...ps.map((p) => p.y + 0.95)), l = Math.min(c.x - 1.6, ...ps.map((p) => p.x - 0.95)), rr = Math.max(c.x + 1.6, ...ps.map((p) => p.x + 0.95));
      m.lineWidth = 0.07 * k; m.globalAlpha = 0.85; if (c.type !== 'GND') { m.beginPath(); m.roundRect(X(l), Z(t), (rr - l) * k, (b - t) * k, 0.25 * k); m.stroke(); } m.globalAlpha = 1; m.font = font(0.78 * k, 700); m.fillText(c.label, X(c.x), Z(c.type === 'GND' ? c.y + 0.75 : b + 0.55), 6 * k);
      if (/^(VDC|BATT9|AA|COIN|SOLAR|LED.*|C|SUPERCAP|BUZZER)$/.test(c.type) && ps[0]) { m.font = font(0.9 * k, 700); m.fillText('+', X(ps[0].x), Z(ps[0].y - 1)); }
    }
    m.font = font(0.72 * k, 700); m.textAlign = 'left'; m.fillText('CircuitFab', X(x0 + 2.1), Z(z0 + 1.1)); 
    for (const [x, z] of [[x0 + 1.1, z0 + 1.1], [x1 - 1.1, z0 + 1.1], [x0 + 1.1, z1 - 1.1], [x1 - 1.1, z1 - 1.1]]) { m.fillStyle = '#d5b265'; m.beginPath(); m.arc(X(x), Z(z), 0.78 * k, 0, 7); m.fill(); r.fillStyle = 'rgb(0,70,255)'; r.beginPath(); r.arc(X(x), Z(z), 0.78 * k, 0, 7); r.fill(); }
    const tx = (c: HTMLCanvasElement, srgb = false) => { const t = this.own(new THREE.CanvasTexture(c)); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t; };
    const rm = tx(cr), top = this.own(new THREE.MeshPhysicalMaterial({ map: tx(cm, true), bumpMap: tx(ch), bumpScale: 2.2, roughnessMap: rm, metalnessMap: rm, roughness: 1, metalness: 1, clearcoat: 0.35, clearcoatRoughness: 0.28 }));
    const shape = new THREE.Shape(), q = 0.8; shape.moveTo(x0 + q, -z0); shape.lineTo(x1 - q, -z0); shape.quadraticCurveTo(x1, -z0, x1, -z0 - q); shape.lineTo(x1, -z1 + q); shape.quadraticCurveTo(x1, -z1, x1 - q, -z1); shape.lineTo(x0 + q, -z1); shape.quadraticCurveTo(x0, -z1, x0, -z1 + q); shape.lineTo(x0, -z0 - q); shape.quadraticCurveTo(x0, -z0, x0 + q, -z0);
    for (const [x, z] of [[x0 + 1.1, z0 + 1.1], [x1 - 1.1, z0 + 1.1], [x0 + 1.1, z1 - 1.1], [x1 - 1.1, z1 - 1.1]]) shape.holes.push(new THREE.Path().absarc(x, -z, 0.5, 0, Math.PI * 2, true));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: BOARD_T, bevelEnabled: false, curveSegments: 20 }); const uv = geo.attributes.uv as THREE.BufferAttribute, po = geo.attributes.position as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, (po.getX(i) - x0) / W, 1 - (-po.getY(i) - z0) / D);
    const b = this.add(this.root, geo, [top, this.mat('fr4', { color: '#b9a863', roughness: 0.7, bumpMap: this.grain, bumpScale: 0.3 })], 0, -BOARD_T, 0); b.rotation.x = -Math.PI / 2;
    // brass stand-offs
    for (const [x, z] of [[x0 + 1.1, z0 + 1.1], [x1 - 1.1, z0 + 1.1], [x0 + 1.1, z1 - 1.1], [x1 - 1.1, z1 - 1.1]]) { this.cyl(this.root, 0.72, 0.9, this.brass, x, -BOARD_T - 0.45, z, 0.72, 6); this.cyl(this.root, 0.72, 0.34, this.tin, x, 0.17, z, 0.62, 28); this.box(this.root, 0.9, 0.04, 0.14, this.mat('cut', { color: '#7d8389', metalness: 0.9, roughness: 0.55 }), x, 0.345, z, 0.01); }
    // solder fillets
    const f = new THREE.LatheGeometry([[0.5, 0], [0.3, 0.07], [0.19, 0.17], [0.14, 0.3], [0, 0.33]].map(([a, c]) => new THREE.Vector2(a, c)), 20), im = new THREE.InstancedMesh(this.own(f), this.solder, holes.length), o = new THREE.Object3D(); holes.forEach(([x, z], i) => { o.position.set(x, 0.005, z); o.updateMatrix(); im.setMatrixAt(i, o.matrix); }); im.receiveShadow = true; this.root.add(im); this.own(im as unknown as { dispose(): void });
    this.centre.set((x0 + x1) / 2, 0.4, (z0 + z1) / 2); this.radius = Math.hypot(W, D) / 2;
    this.key.target.position.copy(this.centre); this.key.position.set(this.centre.x - this.radius * 0.75, this.radius * 1.55 + 12, this.centre.z + this.radius * 0.35);
    const fog = this.scene.fog as THREE.Fog; fog.near = 30 + this.radius * 5; fog.far = 120 + this.radius * 11;
    const s = this.key.shadow.camera, e = this.radius + 4; s.left = s.bottom = -e; s.right = s.top = e; s.near = 1; s.far = this.radius * 4 + 60; s.updateProjectionMatrix();
  }

  private rebuild(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[]) {
    this.root.clear(); this.trash.forEach((t) => t.dispose()); this.trash = []; this.live.clear(); this.groups.clear();
    if (!cs.length) return;
    this.board(cs, ws, chips);
    for (const c of cs) {
      const g = new THREE.Group(); g.position.set(c.x, 0, c.y); g.rotation.y = (-c.rotation * Math.PI) / 180; g.userData.id = c.id;
      try { this.build(g, c, getComponentPins(c, chips)); } catch (e) { console.warn('3D model failed for', c.type, e); }
      this.root.add(g); this.groups.set(c.id, g);
      // smoke and scorch, shown when a part burns out
      const puffs = Array.from({ length: 5 }, () => { const s = new THREE.Sprite(this.own(new THREE.SpriteMaterial({ map: this.smokeTex, transparent: true, depthWrite: false, opacity: 0 }))); s.visible = false; g.add(s); return s; });
      const burn = this.add(g, new THREE.CircleGeometry(2.1, 32), this.own(new THREE.MeshBasicMaterial({ map: this.smokeTex, transparent: true, opacity: 0.95, color: '#120c08', depthWrite: false })), 0, 0.03, 0, false); burn.rotation.x = -Math.PI / 2; burn.visible = false;
      this.on(c.id, (q, t) => { burn.visible = !!q.blown; puffs.forEach((s, i) => { s.visible = !!q.blown; if (!q.blown) return; const u = (t * 0.32 + i / 5) % 1; s.position.set(Math.sin(t + i * 2) * 0.4 * u, 2 + u * 7, Math.cos(t * 0.8 + i) * 0.4 * u); s.scale.setScalar(1.5 + u * 5); (s.material as THREE.SpriteMaterial).opacity = 0.55 * (1 - u) * Math.min(1, u * 6); }); });
    }
  }

  frame(cs: CircuitComponent[], ws: Wire[], chips: CustomChipDefinition[], selected: string | null, flow: boolean) {
    const box = this.canvas.parentElement!.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (box.width < 4 || box.height < 4) return;
    if (this.size.x !== box.width || this.size.y !== box.height) { this.size.set(box.width, box.height); this.renderer.setPixelRatio(dpr); this.renderer.setSize(box.width, box.height, false); this.camera.aspect = box.width / box.height; this.camera.updateProjectionMatrix(); }
    const sig = JSON.stringify([cs.map((c) => [c.id, c.type, c.x, c.y, c.rotation, c.label, ['DIP4', 'POT', 'RHEO', 'LDR', 'NTC'].includes(c.type) ? 0 : c.value, c.type === 'POT' ? 0 : c.param2]), ws.map((w) => [w.id, w.fromPinId, w.toPinId])]);
    if (sig !== this.sig) { const first = !this.sig; this.sig = sig; this.rebuild(cs, ws, chips); if (first) this.reset(); }
    const now = performance.now() / 1000, dt = Math.min(0.05, now - this.last || 0.016); this.last = now; this.lampAsk = [];
    for (const c of cs) this.live.get(c.id)?.forEach((f) => f(c, now, dt));
    this.lampAsk.sort((a, b) => b.i - a.i); this.lamps.forEach((l, i) => { const a = this.lampAsk[i]; l.intensity = a ? a.i : 0; if (a) { l.position.copy(a.p); l.position.y += 1.4; l.color.copy(a.c); } });
    // moving charge along the copper
    let n = 0; if (flow) { const o = new THREE.Object3D(); for (const p of this.paths) { const w = ws.find((x) => x.id === p.w); const i = Math.abs(w?.current ?? 0); if (!w || i < 1e-4 || p.len < 0.4) continue; const sp = Math.sign(w.current) * Math.min(5, 0.8 + Math.sqrt(i) * 14), count = Math.max(1, Math.round(p.len / 1.7)); for (let j = 0; j < count && n < 700; j++) { let s = (((j / count) * p.len + now * sp) % p.len + p.len) % p.len; let a = 1; while (a < p.pts.length - 1 && s > p.pts[a].distanceTo(p.pts[a - 1])) { s -= p.pts[a].distanceTo(p.pts[a - 1]); a++; } const seg = p.pts[a].distanceTo(p.pts[a - 1]) || 1; o.position.lerpVectors(p.pts[a - 1], p.pts[a], Math.min(1, s / seg)); o.updateMatrix(); this.dots.setMatrixAt(n++, o.matrix); } } } this.dots.count = n; this.dots.instanceMatrix.needsUpdate = true;
    const sel = cs.find((c) => c.id === selected); this.ring.visible = !!sel; if (sel) { this.ring.position.set(sel.x, 0.05, sel.y); this.ring.scale.setScalar(Math.max(2.9, ...getComponentPins(sel, chips).map((p) => Math.hypot(p.dx, p.dy) + 1))); }
    this.controls.update(); this.renderer.render(this.scene, this.camera);
  }
  reset() { const fit = (this.radius * 0.94) / Math.tan((this.camera.fov * Math.PI) / 360) / Math.min(1.25, Math.max(0.75, this.camera.aspect)); this.controls.target.copy(this.centre); this.camera.position.set(this.centre.x - fit * 0.3, fit * 0.66, this.centre.z + fit * 0.76); this.controls.maxDistance = Math.max(60, fit * 2.4); this.controls.update(); }
  top() { const fit = (this.radius * 1.05) / Math.tan((this.camera.fov * Math.PI) / 360); this.controls.target.copy(this.centre); this.camera.position.set(this.centre.x, fit, this.centre.z + 0.01); this.controls.update(); }
  pick(clientX: number, clientY: number): string | null {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObjects([...this.groups.values()], true).find((h) => !(h.object instanceof THREE.Sprite)); let o: THREE.Object3D | null = hit?.object ?? null; while (o && !o.userData.id) o = o.parent; return o?.userData.id ?? null;
  }
  dispose() { this.controls.dispose(); this.trash.forEach((t) => t.dispose()); this.mats.forEach((m) => m.dispose()); this.texCache.forEach((t) => t.dispose()); this.env.dispose(); this.renderer.dispose(); }
}
