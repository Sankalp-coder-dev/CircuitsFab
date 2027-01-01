<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import type {
    AppSubpage,
    CircuitComponent,
    CompiledArduinoProgram,
    ComponentCategory,
    ComponentType,
    CustomChipDefinition,
    PhysicsMode,
    PinDef,
    ProbeSample,
    StressConfig,
    Wire,
  } from "./lib/types.ts";
  import { CONCEPT_GUIDES, GLOSSARY_INFO } from "./lib/glossary.ts";
  import {
    analyzeAndRepairCircuit,
    explainComponentInCircuit,
    type RepairAlternative,
    type RepairReport,
  } from "./lib/circuitExplainer.ts";
  import {
    CATALOG,
    TRACE_COLORS,
    FPGA_PROFILES,
    INITIAL_CUSTOM_CHIPS,
    formatElec,
    formatSI,
    getCatalogItem,
    getComponentPins,
    getPinWorldPos,
  } from "./lib/catalog.ts";
  import { stepCircuitPhysics } from "./lib/physics.ts";
  import { tick as afterRender } from "svelte";
  import { EXTRA, GROUPS, groupOf, extentOf, extraSvg, primaryVoltage } from "./lib/moreParts.ts";
  import { act, find, kindsOf, Watcher, type Lesson } from "./lib/course/engine.ts";
  import { lessonById, lessonParts, numberOf } from "./lib/course/index.ts";
  import { LESSONS } from "./lib/course/index.ts";
  import LessonList from "./pages/LessonList.svelte";
  import Consent from "./pages/Consent.svelte";
  import { consent, setConsent } from "./lib/consent.ts";
  import { routeAll, pathD, standsUp, type Path } from "./lib/route.ts";
  import { diagnose, type Finding } from "./lib/doctor.ts";
  import { boundsOf } from "./lib/thumb.ts";
  import { EXAMPLES, loadProgress, loadProjects, newId, saveProgress, startSaving, saveProjects, type Project } from "./lib/projects.ts";
  import Projects from "./pages/Projects.svelte";
  import Learn from "./pages/Learn.svelte";
  import Accuracy from "./pages/Accuracy.svelte";
  import LessonPanel from "./pages/LessonPanel.svelte";
  import Doctor from "./pages/Doctor.svelte";
  import Board3DView from "./pages/Board3DView.svelte";
  import {
    PRESETS,
    type CircuitPreset,
  } from "./lib/presets.ts";
  import { getResistorColorBands } from "./lib/renderer3d.ts";
  import {
    DEFAULT_ARDUINO_CODE,
    compileArduinoCode,
    synthesizeVerilogToLut4,
  } from "./lib/compiler.ts";
  import {
    decodeCircuitFromHash,
    downloadTextFile,
    encodeCircuitToHash,
    exportCircuitJson,
    exportPcbStl,
    exportPngSchematic,
    exportSvgSchematic,
    generateSpiceNetlist,
    importCircuitJson,
    loadCircuitFromLocalStorage,
  } from "./lib/exportUtils.ts";
  import {
    askAiTutorAsync,
    type AiMode,
    type AiTutorResponse,
  } from "./lib/aiAssistant.ts";

  const GRID = 28;

  const SEG7_TABLE: number[][] = [
    [1, 1, 1, 1, 1, 1, 0], // 0
    [0, 1, 1, 0, 0, 0, 0], // 1
    [1, 1, 0, 1, 1, 0, 1], // 2
    [1, 1, 1, 1, 0, 0, 1], // 3
    [0, 1, 1, 0, 0, 1, 1], // 4
    [1, 0, 1, 1, 0, 1, 1], // 5
    [1, 0, 1, 1, 1, 1, 1], // 6
    [1, 1, 1, 0, 0, 0, 0], // 7
    [1, 1, 1, 1, 1, 1, 1], // 8
    [1, 1, 1, 1, 0, 1, 1], // 9
    [1, 1, 1, 0, 1, 1, 1], // A
    [0, 0, 1, 1, 1, 1, 1], // b
    [1, 0, 0, 1, 1, 1, 0], // C
    [0, 1, 1, 1, 1, 0, 1], // d
    [1, 0, 0, 1, 1, 1, 1], // E
    [1, 0, 0, 0, 1, 1, 1], // F
  ];

  let activeSubpage: AppSubpage = "home";
  let hasSavedDesign = false;
  let showViewMenu = false;
  let brandClickCount = 0;
  let showLabsMenu = false;

  let components: CircuitComponent[] = [];
  let wires: Wire[] = [];
  let customChips: CustomChipDefinition[] = [...INITIAL_CUSTOM_CHIPS];
  let activePresetId = "arduino-npn";

  // 3D Drawer is collapsed by default
  let show3DDrawer = false;
  let full3D = false;
  let showBomDrawer = false;
  let sidebarTab: "parts" | "board" | "lessons" = "parts";
  let sidebarCollapsed = false;
  let physicalDrawingMode = false;
  let chipXray = true;

  let view3d: Board3DView;
  let inspected3DCompId: string | null = null;

  let stressConfig: StressConfig = {
    ambientTempC: 25,
    voltageSurge: 1.0,
    emiNoiseV: 0.0,
    clockOverdrive: 1.0,
    burnoutEnabled: true,
    physicsMode: "realistic",
  };

  function setPhysicsMode(mode: PhysicsMode) {
    stressConfig.physicsMode = mode;
    stressConfig.burnoutEnabled = mode === "realistic";
    if (mode !== "realistic") {
      components = components.map((c) => ({
        ...c,
        blown: false,
        failureReason: mode === "sandbox" ? undefined : c.failureReason,
      }));
    }
    stressConfig = { ...stressConfig };
    const modeLabel =
      mode === "realistic"
        ? "Realistic Physics (Exact + Hardware Burnout)"
        : mode === "limited"
          ? "Limited Burnout (Exact Physics + Warnings Only)"
          : "Sandbox Mode (Ideal Textbook Models, No Burnout)";
    showToast(`Mode: ${modeLabel}`);
  }

  // Low-Level Open-Source Code IDE & Compiler State
  let ideTarget: "avr" | "verilog" = "avr";
  let avrSourceCode = DEFAULT_ARDUINO_CODE;
  let verilogSourceCode = FPGA_PROFILES["FULL-ADD"].verilog;
  let compiledArduino: CompiledArduinoProgram | undefined = undefined;
  let compilerLog = "[READY] AVR-GCC / Yosys-LUT4 Open-Source Toolchain v1.0";
  let verilogSynthInfo = synthesizeVerilogToLut4(
    FPGA_PROFILES["FULL-ADD"].verilog,
  );

  // Interactive Beginner Tutorial Dock State (Runs right on the live canvas!)

  // Simulation loop state
  let running = true;
  let simSpeed = 1;
  let simTime = 0;
  let animPhase = 0;
  let probeHistory: ProbeSample[] = [];
  let rafId = 0;

  let activeCategory: ComponentCategory = "analog";
  let glossaryFilter: ComponentCategory | "all" | "concepts" = "concepts";
  let repairReport: RepairReport | null = null;
  let showShortcuts = false;
  let showSaveAsModal = false;
  let saveAsName = "";
  let saveAsInput: HTMLInputElement | null = null;
  let glossarySearch = "";

  // Undo / Redo History Stack
  let undoStack: { components: CircuitComponent[]; wires: Wire[] }[] = [];
  let redoStack: { components: CircuitComponent[]; wires: Wire[] }[] = [];

  // Share/Export Toast
  let statusToast = "";
  let showExportMenu = false;

  function showToast(msg: string) {
    statusToast = msg;
    setTimeout(() => {
      if (statusToast === msg) statusToast = "";
    }, 2800);
  }

  function pushHistory() {
    undoStack = [
      ...undoStack.slice(-29),
      {
        components: structuredClone(components),
        wires: structuredClone(wires),
      },
    ];
    redoStack = [];
  }

  function undo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    redoStack = [
      ...redoStack,
      {
        components: structuredClone(components),
        wires: structuredClone(wires),
      },
    ];
    undoStack = undoStack.slice(0, -1);
    stressConfig.repairGraceUntil = simTime + 0.12;
    components = prev.components.map((c) => ({
      ...c,
      blown: false,
      failureReason: undefined,
    }));
    wires = prev.wires;
    showToast("Undo");
  }

  function redo() {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    undoStack = [
      ...undoStack,
      {
        components: structuredClone(components),
        wires: structuredClone(wires),
      },
    ];
    redoStack = redoStack.slice(0, -1);
    stressConfig.repairGraceUntil = simTime + 0.12;
    components = next.components;
    wires = next.wires;
    showToast("Redo");
  }

  let importFileInput: HTMLInputElement;

  // ---------- projects, lessons and the circuit check ----------
  let projects: Project[] = loadProjects();
  let current: Project | null = null;
  let lesson: Lesson | null = null;
  let lessonStep = 0;
  let lessonDone = false;
  let watcher = new Watcher({});
  let findings: Finding[] = [];
  let lastSaved = "";
  let holdUntil = 0;
  let partSearch = "";
  let activeGroup = "All";

  function freshBoard(c: CircuitComponent[], w: Wire[], chips: CustomChipDefinition[] = []) {
    components = c.map((q) => ({ ...q, pinVoltages: {}, state: {}, stressRatio: 0, tempC: 25 }));
    wires = w.map((q) => ({ ...q }));
    customChips = chips.length ? chips : [...INITIAL_CUSTOM_CHIPS];
    undoStack = [];
    redoStack = [];
    probeHistory = [];
    selectedCompId = null;
    wiringFrom = null;
    repairReport = null;
    findings = [];
    running = true;
    activePresetId = "";
  }
  async function fitView() {
    await afterRender();
    if (!svgEl || components.length === 0) return;
    const r = svgEl.getBoundingClientRect();
    if (r.width < 50) return;
    const b = boundsOf(components, customChips);
    const padT = 124, padB = 70, padX = window.innerWidth < 860 ? 60 : 104;
    const low = lesson && window.innerWidth <= 860 ? r.height * 0.46 : 0;
    const h = Math.max(120, r.height - padT - padB - low);
    zoom = Math.max(0.3, Math.min(1.15, (r.width - 2 * padX) / (b.x1 - b.x0), h / (b.y1 - b.y0)));
    pan = { x: (r.width - (b.x0 + b.x1) * zoom) / 2, y: padT + (h - (b.y1 - b.y0) * zoom) / 2 - b.y0 * zoom };
  }
  const snapshot = () => JSON.stringify([components.map((c) => [c.id, c.type, c.x, c.y, c.rotation, c.value, c.param2, c.switchClosed, c.label, c.blown]), wires.map((w) => [w.fromCompId, w.fromPinId, w.toCompId, w.toPinId]), current?.name]);
  function storeCurrent() {
    if (!current) {
      if (lesson || components.length === 0) return;
      current = { id: newId(), name: "Untitled board", components: structuredClone(components), wires: structuredClone(wires), customChips: structuredClone(customChips), updated: Date.now() };
    }
    const snap = snapshot();
    if (snap === lastSaved) return;
    lastSaved = snap;
    current = { ...current, components: structuredClone(components), wires: structuredClone(wires), customChips: structuredClone(customChips), updated: Date.now() };
    projects = [...projects.filter((p) => p.id !== current!.id), current];
    saveProjects(projects);
    hasSavedDesign = true;
  }
  function openProject(p: Project) {
    storeCurrent();
    current = p;
    lesson = null;
    freshBoard(p.components, p.wires, p.customChips);
    if (!projects.some((q) => q.id === p.id)) {
      projects = [...projects, p];
      saveProjects(projects);
    }
    hasSavedDesign = true;
    lastSaved = snapshot();
    sidebarTab = "parts";
    sidebarCollapsed = window.innerWidth < 700;
    activeSubpage = "circuit";
    fitView();
  }
  function openPresetAsProject(id: string) {
    const pr = PRESETS.find((p) => p.id === id);
    if (!pr) {
      loadPresetById(id);
      activeSubpage = "circuit";
      return;
    }
    openProject({
      id: newId(),
      name: pr.label,
      components: pr.components.map((c) => ({ ...c })),
      wires: pr.wires.map((w) => ({ ...w })),
      customChips: [],
      updated: Date.now(),
    });
    activePresetId = pr.id;
  }
  function openExampleByName(name: string) {
    const ex = EXAMPLES.find((e) => e.name === name);
    if (!ex) return;
    const built = act({ components: [], wires: [] }, ex.do);
    openProject({
      id: newId(),
      name: ex.name,
      components: built.components,
      wires: built.wires,
      customChips: [],
      updated: Date.now(),
    });
  }
  function createNewBoard() {
    openProject({
      id: newId(),
      name: "Untitled board",
      components: [],
      wires: [],
      customChips: [],
      updated: Date.now(),
    });
    showToast("Created new board");
  }
  function duplicateCurrentBoard() {
    const baseName = (current?.name || "Board").replace(/\s*\(Copy\)$/i, "");
    openProject({
      id: newId(),
      name: `${baseName} (Copy)`,
      components: structuredClone(components),
      wires: structuredClone(wires),
      customChips: structuredClone(customChips),
      updated: Date.now(),
    });
    showToast(`Saved copy "${baseName} (Copy)"`);
  }
  async function openSaveAsModal() {
    saveAsName = current?.name || "Untitled board";
    showSaveAsModal = true;
    showExportMenu = false;
    await afterRender();
    saveAsInput?.focus();
    saveAsInput?.select();
  }
  function commitSaveAs(asCopy = false) {
    const finalName = saveAsName.trim() || "Untitled board";
    if (ok !== "yes") {
      startSaving();
      ok = consent();
    }
    if (asCopy || !current) {
      openProject({
        id: newId(),
        name: finalName,
        components: structuredClone(components),
        wires: structuredClone(wires),
        customChips: structuredClone(customChips),
        updated: Date.now(),
      });
    } else {
      current = {
        ...current,
        name: finalName,
        components: structuredClone(components),
        wires: structuredClone(wires),
        customChips: structuredClone(customChips),
        updated: Date.now(),
      };
      projects = [...projects.filter((p) => p.id !== current!.id), current];
      saveProjects(projects);
      lastSaved = snapshot();
      hasSavedDesign = true;
    }
    showSaveAsModal = false;
    showToast(`Saved "${finalName}" locally`);
  }
  /** The Tutorials box: pick up where they stopped, with the lesson list open. */
  function openTutorials() {
    const last = lessonById(progress.last);
    const l = last && !progress.done.includes(last.id) ? last : LESSONS.find((x) => !progress.done.includes(x.id)) ?? last ?? LESSONS[0];
    if (!lesson || lesson.id !== l.id) openLesson(l.id);
    sidebarTab = "lessons";
    sidebarCollapsed = false;
    activeSubpage = "circuit";
    fitView();
  }
  function openLesson(id: string) {
    const l = lessonById(id);
    if (!l) return;
    storeCurrent();
    current = null;
    beginLesson(l, progress.done.includes(id) ? 0 : Math.min(progress.steps[id] ?? 0, l.steps.length - 1));
    sidebarTab = "parts";
    sidebarCollapsed = window.innerWidth < 860;
    fitView();
  }
  /** Set up a lesson. Starting part way in rebuilds the board up to that step. */
  function beginLesson(l: Lesson, from = 0) {
    let b = act({ components: [], wires: [] }, l.start);
    for (let i = 0; i < from; i++) if (l.steps[i].do) b = act(b, l.steps[i].do!, kindsOf(l));
    freshBoard(b.components, b.wires);
    lesson = l;
    lessonStep = from;
    lessonDone = false;
    hintOn = false;
    watcher = new Watcher(kindsOf(l));
    holdUntil = simTime + 0.12;
    setPhysicsModeQuiet();
    activeSubpage = "circuit";
    progress = { ...progress, last: l.id };
    saveProgress(progress);
    fitView();
  }
  function keepBoard() {
    if (!lesson) return;
    const p: Project = { id: newId(), name: lesson.title, components: structuredClone(components), wires: structuredClone(wires), customChips: [], updated: Date.now() };
    projects = [...projects, p];
    saveProjects(projects);
    showToast("Copied to your circuits");
  }
  let progress = loadProgress();
  let hintOn = false;
  let ok = consent();
  $: asking = ok === null && !["home", "about", "accuracy"].includes(activeSubpage);
  function answer(yes: boolean) {
    if (yes) startSaving();
    else setConsent(false);
    ok = consent();
  }
  $: kit = lesson ? lessonParts(lesson) : null;
  // a hint points at the places on the board that the step is about
  $: hintRings = hintOn && lesson && !lessonDone ? ringsFor(lesson.steps[lessonStep]?.do ?? [], components) : [];
  function ringsFor(todo: string[], cs: CircuitComponent[]) {
    const out: { x: number; y: number; r: number }[] = [];
    for (const a of todo) {
      const w = a.split(/\s+/);
      for (const ref of w[0] === "add" ? [] : w[0] === "wire" || w[0] === "unwire" ? w.slice(1, 3) : w.slice(1, 2)) {
        const i = ref.lastIndexOf(".");
        const c = find({ components: cs, wires: [] }, i > 0 ? ref.slice(0, i) : ref, watcher.kinds);
        if (!c) continue;
        const pin = i > 0 ? getComponentPins(c, customChips).find((q) => q.id === ref.slice(i + 1)) : undefined;
        const at = pin ? getPinWorldPos(c, pin) : c;
        out.push({ x: at.x * GRID, y: at.y * GRID, r: pin ? 15 : 46 });
      }
    }
    return out;
  }
  $: wanted = hintOn && lesson && !lessonDone ? (lesson.steps[lessonStep]?.do ?? []).filter((a) => a.startsWith("add ")).map((a) => a.split(/\s+/)[2]) : [];
  function setPhysicsModeQuiet() {
    stressConfig = { ...stressConfig, physicsMode: "realistic", burnoutEnabled: true, voltageSurge: 1, clockOverdrive: 1, emiNoiseV: 0, ambientTempC: 25 };
  }
  function lessonAdvance() {
    if (!lesson) return;
    watcher.reset();
    hintOn = false;
    holdUntil = simTime + 0.1;
    if (lessonStep + 1 < lesson.steps.length) {
      lessonStep += 1;
      progress = { ...progress, steps: { ...progress.steps, [lesson.id]: Math.max(progress.steps[lesson.id] ?? 0, lessonStep) } };
    } else {
      lessonDone = true;
      progress = { ...progress, done: progress.done.includes(lesson.id) ? progress.done : [...progress.done, lesson.id], steps: { ...progress.steps, [lesson.id]: lesson.steps.length } };
    }
    saveProgress(progress);
  }
  function lessonDoIt() {
    const st = lesson?.steps[lessonStep];
    if (!lesson || !st?.do) return;
    pushHistory();
    try {
      const b = act({ components, wires }, st.do, watcher.kinds);
      components = b.components;
      wires = b.wires;
    } catch {
      // the learner's board has drifted from the lesson: rebuild it up to this step
      let b = act({ components: [], wires: [] }, lesson.start);
      for (let i = 0; i <= lessonStep; i++) if (lesson.steps[i].do) b = act(b, lesson.steps[i].do!, watcher.kinds);
      components = b.components;
      wires = b.wires;
      showToast("Rebuilt the board to this step");
    }
    watcher.reset();
    if (!st.check) lessonAdvance();
    fitView();
  }
  function applyFix(f: Finding) {
    if (!f.fix) return;
    pushHistory();
    stressConfig.repairGraceUntil = simTime + 0.06;
    components = f.fix.run(components);
    findings = [];
  }
  function showPart(id: string) {
    selectedCompId = id;
    const c = components.find((q) => q.id === id);
    if (!c || !svgEl) return;
    const r = svgEl.getBoundingClientRect();
    pan = { x: r.width / 2 - c.x * GRID * zoom, y: r.height * 0.4 - c.y * GRID * zoom };
  }
  function goTo(page: AppSubpage, push = true) {
    storeCurrent();
    clearHover();
    showExportMenu = false;
    activeSubpage = page;
    if (push && typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (page === "home") {
          url.searchParams.delete("page");
          url.searchParams.delete("lesson");
        } else {
          url.searchParams.set("page", page);
          if (page !== "circuit") url.searchParams.delete("lesson");
        }
        window.history.pushState({ page }, "", url.toString());
      } catch { /* ignore history errors */ }
    }
  }

  function handleImportFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith(".stl")) {
      activeSubpage = "circuit";
      show3DDrawer = true;
      showToast(
        `Loaded ${file.name} (3D STL mesh). Use .circuitfab.json to restore full schematic wiring.`,
      );
      input.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = importCircuitJson(String(reader.result || ""));
      if (!parsed) {
        showToast("Invalid .circuitfab.json save file");
        return;
      }
      openProject({ id: newId(), name: file.name.replace(/(\.circuitfab)?\.json$/i, ""), components: parsed.components, wires: parsed.wires, customChips: parsed.customChips, updated: Date.now() });
      showToast(`Imported ${file.name}`);
    };
    reader.readAsText(file);
    input.value = "";
  }

  function copyShareUrl() {
    const hash = encodeCircuitToHash({ components, wires, customChips });
    window.location.hash = hash;
    navigator.clipboard?.writeText(window.location.href).catch(() => {});
    showToast("Shareable circuit URL copied!");
  }
  let selectedCompId: string | null = null;
  let draggingCompId: string | null = null;
  let dragOffset = { x: 0, y: 0 };
  let pointerMovedDuringDrag = false;

  // Wiring state (supports both Click-Click AND Drag-and-Release!)
  let wiringFrom: { compId: string; pinId: string } | null = null;
  let hoveredPin: { compId: string; pinId: string } | null = null;
  let mouseGridPos = { x: 0, y: 0 };

  let pan = { x: 40, y: 20 };
  let zoom = 0.96;
  let isPanning = false;
  let panStart = { x: 0, y: 0 };
  let svgEl: SVGSVGElement;

  let showScope = false;
  let showElectrons = true;
  let scopeCanvas: HTMLCanvasElement;

  let newChipName = "AMP-BJT";
  let newChipTemplate: "bjt-stage" | "schmitt" | "h-bridge" | "capture-board" =
    "bjt-stage";
  let newChipColor = "#FA7E19";

  let hoverInfo: {
    title: string;
    detail: string;
    subdetail?: string;
    metrics?: string;
    alert?: string;
    x: number;
    y: number;
  } | null = null;

  function setHover(
    e: MouseEvent | PointerEvent,
    title: string,
    detail: string,
    metrics?: string,
    alert?: string,
    subdetail?: string,
  ) {
    hoverInfo = {
      title,
      detail,
      subdetail,
      metrics,
      alert,
      x: e.clientX,
      y: e.clientY,
    };
  }

  function setCompHover(e: MouseEvent | PointerEvent, comp: CircuitComponent) {
    const info = explainComponentInCircuit(comp, components, wires, customChips);
    setHover(e, info.title, info.roleSummary, info.metrics, info.alert, info.broaderRole);
  }

  function moveHover(e: MouseEvent | PointerEvent) {
    if (hoverInfo) {
      hoverInfo.x = e.clientX;
      hoverInfo.y = e.clientY;
    }
  }

  function clearHover() {
    hoverInfo = null;
  }

  function loadPresetById(id: string) {
    const preset = PRESETS.find((p) => p.id === id);
    if (preset) loadPreset(preset);
  }

  function loadPreset(preset: CircuitPreset) {
    activePresetId = preset.id;
    stressConfig.burnoutEnabled = false;
    stressConfig.burnoutEnabled =
      (stressConfig.physicsMode ?? "realistic") === "realistic";
    components = preset.components.map((c) => ({
      ...c,
      blown: false,
      failureReason: undefined,
      tempC: stressConfig.ambientTempC,
      stressRatio: 0,
      pinVoltages: { ...c.pinVoltages },
      state: {},
    }));
    wires = preset.wires.map((w) => ({ ...w }));
    probeHistory = [];
    simTime = 0;
    selectedCompId = components[0]?.id ?? null;
    wiringFrom = null;
    for (let i = 0; i < 15; i++) {
      stepCircuitPhysics(
        components,
        wires,
        customChips,
        simTime,
        0.002,
        stressConfig,
        compiledArduino,
      );
    }
    components = [...components];
    wires = [...wires];
  }

  // Smart Non-Overlapping Grid Spot Finder so added components never pile on top of existing parts!
  function findFreeGridSpot(): { x: number; y: number } {
    const baseGx = Math.max(6, Math.round((420 - pan.x) / zoom / GRID));
    const baseGy = Math.max(5, Math.round((260 - pan.y) / zoom / GRID));

    for (let radius = 0; radius <= 18; radius += 3) {
      for (let dx = -radius; dx <= radius; dx += 3) {
        for (let dy = -radius; dy <= radius; dy += 3) {
          const gx = Math.max(5, baseGx + dx);
          const gy = Math.max(4, baseGy + dy);
          const overlaps = components.some(
            (c) => Math.abs(c.x - gx) < 4 && Math.abs(c.y - gy) < 3,
          );
          if (!overlaps) {
            return { x: gx, y: gy };
          }
        }
      }
    }
    return { x: baseGx + 3, y: baseGy + 3 };
  }

  function addComponent(
    type: ComponentType,
    customChipId?: string,
    dropPos?: { x: number; y: number },
  ) {
    const cat = getCatalogItem(type);
    const count = components.filter((c) => c.type === type).length + 1;
    const prefix =
      type === "R"
        ? "R"
        : type === "POT"
          ? "RV"
          : type === "FUSE"
            ? "F"
            : type === "BUZZER"
              ? "BZ"
              : type === "ZENER"
                ? "DZ"
                : type === "C"
                  ? "C"
                  : type === "L"
                    ? "L"
                    : type === "NPN" || type === "PNP"
                      ? "Q"
                      : type === "NMOS"
                        ? "M"
                        : type === "LED"
                          ? "LED"
                          : type === "DIODE"
                            ? "D"
                            : type === "VDC" || type === "VAC"
                              ? "V"
                              : type === "GND"
                                ? "GND"
                                : type === "LOGIC_IN"
                                  ? "B"
                                  : type === "CLK"
                                    ? "CLK"
                                    : type === "COUNTER4"
                                      ? "CNT"
                                      : type === "SHIFT4"
                                        ? "SR"
                                        : type === "SR_LATCH"
                                          ? "LATCH"
                                          : type === "FPGA"
                                            ? "FPGA"
                                            : type === "SEG7"
                                              ? "HEX"
                                              : "U";

    let label = `${prefix}${count}`;
    let color = TRACE_COLORS[components.length % TRACE_COLORS.length];

    if (type === "CUSTOM_IC" && customChipId) {
      const chip = customChips.find((c) => c.id === customChipId);
      if (chip) {
        label = chip.name;
        color = chip.color;
      }
    } else if (type === "ARDUINO") {
      label = `UNO${count > 1 ? count : ""}`;
      color = "#008184";
    } else if (type === "IC555") {
      label = `555_${count}`;
      color = "#FA7E19";
    } else if (type === "FPGA") {
      color = "#6042A6";
    }

    if (EXTRA[type]) {
      let n = 1;
      while (components.some((c) => c.label === `${EXTRA[type].prefix}${n}`)) n++;
      label = `${EXTRA[type].prefix}${n}`;
    } else if (type !== "CUSTOM_IC" && components.some((c) => c.label === label)) {
      const stem = label.replace(/\d+$/, "");
      let n = 1;
      while (components.some((c) => c.label === `${stem}${n}`)) n++;
      label = `${stem}${n}`;
    }
    const spot = dropPos ?? findFreeGridSpot();

    const newComp: CircuitComponent = {
      id: `comp_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      type,
      label,
      customChipId,
      x: spot.x,
      y: spot.y,
      rotation: 0,
      value: cat.defaultValue,
      param2: cat.defaultParam2,
      color,
      probed:
        components.filter((c) => c.probed).length < 3 &&
        type !== "GND" &&
        type !== "SEG7",
      switchClosed: !EXTRA[type]?.offAtStart,
      fpgaProfile: type === "FPGA" ? "FULL-ADD" : undefined,
      fpgaLutY0: type === "FPGA" ? FPGA_PROFILES["FULL-ADD"].lutY0 : undefined,
      fpgaLutY1: type === "FPGA" ? FPGA_PROFILES["FULL-ADD"].lutY1 : undefined,
      pinVoltages: {},
      branchCurrent: 0,
      power: 0,
      tempC: stressConfig.ambientTempC,
      stressRatio: 0,
      blown: false,
      state: {},
    };

    pushHistory();
    components = [...components, newComp];
    selectedCompId = newComp.id;
    activeSubpage = "circuit";
  }

  // Beginner Helper: 1-Click Auto-Wire Selected Component to Nearest Pins!
  function autoWireComponent(compId: string) {
    const target = components.find((c) => c.id === compId);
    if (!target || components.length < 2) return;
    const targetPins = getComponentPins(target, customChips);

    const newWires = [...wires];

    for (const tPin of targetPins) {
      const alreadyConnected = newWires.some(
        (w) =>
          (w.fromCompId === target.id && w.fromPinId === tPin.id) ||
          (w.toCompId === target.id && w.toPinId === tPin.id),
      );
      if (alreadyConnected) continue;

      const tPos = getPinWorldPos(target, tPin);
      let bestMatch: { compId: string; pinId: string; dist: number } | null =
        null;

      for (const other of components) {
        if (other.id === target.id) continue;
        // Prefer connecting cathode/negative pins to GND if available
        const isNegPin =
          tPin.id === "K" ||
          tPin.id === "NEG" ||
          tPin.id === "E" ||
          tPin.id === "S" ||
          tPin.id === "GND";
        const oPins = getComponentPins(other, customChips);
        for (const oPin of oPins) {
          const oPos = getPinWorldPos(other, oPin);
          let dist = Math.hypot(tPos.x - oPos.x, tPos.y - oPos.y);
          if (isNegPin && other.type === "GND") dist *= 0.45;
          if (!isNegPin && other.type === "GND") dist *= 2.5;
          if (!bestMatch || dist < bestMatch.dist) {
            bestMatch = { compId: other.id, pinId: oPin.id, dist };
          }
        }
      }

      if (bestMatch) {
        const alreadyUsedPin = newWires.some(
          (w) =>
            (w.fromCompId === bestMatch!.compId &&
              w.fromPinId === bestMatch!.pinId) ||
            (w.toCompId === bestMatch!.compId &&
              w.toPinId === bestMatch!.pinId),
        );
        if (!alreadyUsedPin || tPin.id === "GND" || tPin.id === "NEG") {
          newWires.push({
            id: `w_aw_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            fromCompId: target.id,
            fromPinId: tPin.id,
            toCompId: bestMatch.compId,
            toPinId: bestMatch.pinId,
            voltage: 0,
            current: 0,
          });
        }
      }
    }
    wires = newWires;
  }

  function flipPolarity(id: string) {
    components = components.map((c) =>
      c.id === id
        ? { ...c, rotation: ((c.rotation + 180) % 360) as 0 | 90 | 180 | 270 }
        : c,
    );
  }

  function rotateComponent(id: string) {
    components = components.map((c) =>
      c.id === id
        ? { ...c, rotation: ((c.rotation + 90) % 360) as 0 | 90 | 180 | 270 }
        : c,
    );
  }

  function toggleProbe(id: string) {
    components = components.map((c) =>
      c.id === id ? { ...c, probed: !c.probed } : c,
    );
  }

  function deleteComponent(id: string) {
    pushHistory();
    components = components.filter((c) => c.id !== id);
    wires = wires.filter((w) => w.fromCompId !== id && w.toCompId !== id);
    if (selectedCompId === id) selectedCompId = components[0]?.id ?? null;
  }

  function deleteWire(id: string) {
    pushHistory();
    wires = wires.filter((w) => w.id !== id);
  }

  function clearBoard() {
    components = [];
    wires = [];
    probeHistory = [];
    selectedCompId = null;
    wiringFrom = null;
  }

  function applyRepairResult(report: RepairReport) {
    pushHistory();
    components = report.components;
    wires = report.wires;
    stressConfig = { ...report.stressConfig };
    repairReport = report;
    showToast(report.headline);
  }

  function applyRepairAlternative(alt: RepairAlternative) {
    if (!alt.canApply || !alt.components || !alt.wires || !alt.stressConfig) return;
    pushHistory();
    components = alt.components;
    wires = alt.wires;
    stressConfig = { ...alt.stressConfig };
    if (repairReport) {
      repairReport = {
        ...repairReport,
        headline: `Switched to Alternate Fix: ${alt.title}`,
        appliedSummary: alt.description,
        appliedChanges: [alt.title],
        verification: alt.verification,
      };
    }
    showToast(`Applied alternate fix: ${alt.title}`);
  }

  function repairComponent(id: string) {
    const report = analyzeAndRepairCircuit(
      components,
      wires,
      customChips,
      stressConfig,
      simTime,
      compiledArduino,
      id,
    );
    applyRepairResult(report);
  }

  function repairAllComponents() {
    const report = analyzeAndRepairCircuit(
      components,
      wires,
      customChips,
      stressConfig,
      simTime,
      compiledArduino,
    );
    applyRepairResult(report);
  }

  function cleanUnconnectedParts() {
    const connectedIds = new Set<string>();
    for (const w of wires) {
      connectedIds.add(w.fromCompId);
      connectedIds.add(w.toCompId);
    }
    const floating = components.filter((c) => !connectedIds.has(c.id));
    if (floating.length === 0) {
      showToast("All parts on the board are wired");
      return;
    }
    pushHistory();
    components = components.filter((c) => connectedIds.has(c.id));
    if (selectedCompId && !connectedIds.has(selectedCompId)) {
      selectedCompId = components[0]?.id ?? null;
    }
    showToast(`Removed ${floating.length} unwired part(s)`);
  }

  function syncWorkspaceToIdeCode() {
    const connectedNames = (compId: string, pinId: string): string[] => {
      const names: string[] = [];
      for (const w of wires) {
        if (w.fromCompId === compId && w.fromPinId === pinId) {
          const other = components.find((c) => c.id === w.toCompId);
          if (other) names.push(`${other.label} (${other.type})`);
        } else if (w.toCompId === compId && w.toPinId === pinId) {
          const other = components.find((c) => c.id === w.fromCompId);
          if (other) names.push(`${other.label} (${other.type})`);
        }
      }
      return names;
    };

    if (ideTarget === "avr") {
      const uno = components.find((c) => c.type === "ARDUINO");
      const d13Nets = uno ? connectedNames(uno.id, "D13") : [];
      const d11Nets = uno ? connectedNames(uno.id, "D11") : [];
      const d9Nets = uno ? connectedNames(uno.id, "D9") : [];
      const a0Nets = uno ? connectedNames(uno.id, "A0") : [];
      const freq = uno?.value ?? 2.5;
      const duty = uno?.param2 ?? 50;
      const halfPeriodMs = Math.max(10, Math.round(500 / Math.max(0.5, freq)));

      avrSourceCode = `// Auto-Generated AVR C Firmware from Live Workspace (${components.length} parts, ${wires.length} wires)
// Board Mapping:
//   D13 (PB5) -> ${d13Nets.length > 0 ? d13Nets.join(", ") : "Unconnected"}
//   D11 (PB3) -> ${d11Nets.length > 0 ? d11Nets.join(", ") : "Unconnected"}
//   D9  (PB1) -> ${d9Nets.length > 0 ? d9Nets.join(", ") : "Unconnected"}
//   A0  (ADC0)-> ${a0Nets.length > 0 ? a0Nets.join(", ") : "Unconnected"}
#include <avr/io.h>
#include <util/delay.h>

void setup() {
  DDRB |= (1 << PB5) | (1 << PB3) | (1 << PB1); // D13, D11, D9 as OUTPUT
  Serial.begin(9600);
  Serial.println("WORKSPACE_SYNC_OK: ${components.length}_PARTS");
}

void loop() {
  int adcA0 = analogRead(A0); // Live A0 = ${uno ? (uno.pinVoltages.A0 ?? 0).toFixed(2) : "0.00"}V (${uno?.state?.adcA0 ?? 0}/1023)
  if (adcA0 > 450) {
    digitalWrite(9, HIGH); // Threshold comparator active on D9
  } else {
    digitalWrite(9, LOW);
  }
  PORTB |= (1 << PB5);
  analogWrite(11, ${Math.round((duty / 100) * 255)}); // ${duty}% PWM Duty Cycle
  delay(${halfPeriodMs});
  PORTB &= ~(1 << PB5);
  delay(${halfPeriodMs});
}`;
      runIdeCompiler();
      showToast("Generated AVR C firmware from live workspace");
    } else {
      const fpga = getOrEnsureFpga();
      const i0Nets = connectedNames(fpga.id, "I0");
      const i1Nets = connectedNames(fpga.id, "I1");
      const i2Nets = connectedNames(fpga.id, "I2");
      const i3Nets = connectedNames(fpga.id, "I3");
      const y0Nets = connectedNames(fpga.id, "Y0");
      const y1Nets = connectedNames(fpga.id, "Y1");
      const prof =
        FPGA_PROFILES[fpga.fpgaProfile ?? "FULL-ADD"] ??
        FPGA_PROFILES["FULL-ADD"];

      verilogSourceCode = `// Auto-Generated Verilog HDL from Live Workspace (${components.length} parts, ${wires.length} wires)
// Active FPGA Profile: ${fpga.fpgaProfile ?? "CUSTOM"} (LUT0=0x${(fpga.fpgaLutY0 ?? prof.lutY0).toString(16).toUpperCase()}, LUT1=0x${(fpga.fpgaLutY1 ?? prof.lutY1).toString(16).toUpperCase()})
// Pin Netlist:
//   I0 <- ${i0Nets.length > 0 ? i0Nets.join(", ") : "0V"} | I1 <- ${i1Nets.length > 0 ? i1Nets.join(", ") : "0V"}
//   I2 <- ${i2Nets.length > 0 ? i2Nets.join(", ") : "0V"} | I3 <- ${i3Nets.length > 0 ? i3Nets.join(", ") : "0V"}
//   Y0 -> ${y0Nets.length > 0 ? y0Nets.join(", ") : "Open"} | Y1 -> ${y1Nets.length > 0 ? y1Nets.join(", ") : "Open"}
module fpga_clb (
  input  I0, I1, I2, I3,
  output Y0, Y1
);
  assign Y0 = I0 ^ I1 ^ I2;
  assign Y1 = (I0 & I1) | (I1 & I2) | (I0 & I2);
endmodule`;
      runIdeCompiler();
      showToast("Generated Verilog HDL from live workspace");
    }
  }

  function getOrEnsureFpga(): CircuitComponent {
    let existing = components.find((c) => c.type === "FPGA");
    if (!existing) {
      loadPresetById("fpga-adder");
      existing = components.find((c) => c.type === "FPGA")!;
    }
    return existing;
  }

  function applyFpgaProfile(profKey: string) {
    const prof = FPGA_PROFILES[profKey];
    if (!prof) return;
    const fpga = getOrEnsureFpga();
    verilogSourceCode = prof.verilog;
    verilogSynthInfo = synthesizeVerilogToLut4(prof.verilog);
    components = components.map((c) =>
      c.id === fpga.id
        ? {
            ...c,
            fpgaProfile: profKey,
            fpgaLutY0: prof.lutY0,
            fpgaLutY1: prof.lutY1,
          }
        : c,
    );
  }

  function toggleFpgaLutBit(outputIdx: 0 | 1, rowAddr: number) {
    const fpga = getOrEnsureFpga();
    components = components.map((c) => {
      if (c.id !== fpga.id) return c;
      const mask = 1 << rowAddr;
      if (outputIdx === 0) {
        const cur = c.fpgaLutY0 ?? 0;
        return { ...c, fpgaProfile: "CUSTOM", fpgaLutY0: cur ^ mask };
      } else {
        const cur = c.fpgaLutY1 ?? 0;
        return { ...c, fpgaProfile: "CUSTOM", fpgaLutY1: cur ^ mask };
      }
    });
  }

  function runIdeCompiler() {
    if (ideTarget === "avr") {
      const prog = compileArduinoCode(avrSourceCode);
      if (prog.error) {
        compilerLog = `[AVR-GCC ERROR] ${prog.error}`;
        showToast("Compile failed — check syntax");
        return;
      }
      compiledArduino = prog;
      if (!components.some((c) => c.type === "ARDUINO")) {
        loadPresetById("arduino-npn");
      }
      components = components.map((c) =>
        c.type === "ARDUINO"
          ? { ...c, value: prog.freqHz, param2: prog.dutyCycle }
          : c,
      );
      compilerLog = `[UNO-EMU] Parsed ${prog.instructionsCount} ops -> Flashed UNO (${prog.freqHz}Hz, Duty=${prog.dutyCycle}%, A0>${prog.d9ThresholdV}V)`;
    } else {
      const res = synthesizeVerilogToLut4(verilogSourceCode);
      verilogSynthInfo = res;
      const fpga = getOrEnsureFpga();
      components = components.map((c) =>
        c.id === fpga.id
          ? {
              ...c,
              fpgaProfile: "VERILOG",
              fpgaLutY0: res.lutY0,
              fpgaLutY1: res.lutY1,
            }
          : c,
      );
      compilerLog = res.log;
    }
  }

  function createCustomChip() {
    const cleanName = (newChipName.trim() || "CHIP-X")
      .toUpperCase()
      .slice(0, 9);
    const id = `chip_${Date.now()}`;
    let chipDef: CustomChipDefinition;

    if (newChipTemplate === "bjt-stage") {
      chipDef = {
        id,
        name: cleanName,
        description: "Pre-Biased Common-Emitter NPN Amplifier IC Stage",
        color: newChipColor,
        pins: [
          {
            id: "IN",
            label: "IN",
            dx: -3,
            dy: -1,
            description: "Base Signal Input",
          },
          {
            id: "VCC",
            label: "VCC",
            dx: -3,
            dy: 1,
            description: "Positive Supply",
          },
          {
            id: "OUT",
            label: "OUT",
            dx: 3,
            dy: -1,
            description: "Amplified Output",
          },
          {
            id: "GND",
            label: "GND",
            dx: 3,
            dy: 1,
            description: "Ground Reference",
          },
        ],
        subcircuit: [
          { type: "R", pins: { A: "IN", B: "NB" }, value: 4700 },
          { type: "NPN", pins: { B: "NB", C: "OUT", E: "GND" }, value: 140 },
          { type: "R", pins: { A: "VCC", B: "OUT" }, value: 1500 },
        ],
      };
    } else if (newChipTemplate === "schmitt") {
      chipDef = {
        id,
        name: cleanName,
        description: "Dual-Stage CMOS Buffer IC",
        color: newChipColor,
        pins: [
          {
            id: "IN",
            label: "IN",
            dx: -3,
            dy: 0,
            description: "Digital Input",
          },
          { id: "VCC", label: "VCC", dx: 3, dy: -2, description: "+5V Supply" },
          {
            id: "OUT",
            label: "OUT",
            dx: 3,
            dy: 0,
            description: "Buffered Output",
          },
          {
            id: "GND",
            label: "GND",
            dx: 3,
            dy: 2,
            description: "Ground Reference",
          },
        ],
        subcircuit: [
          { type: "NOT", pins: { A: "IN", Y: "NMID" }, value: 5 },
          { type: "NOT", pins: { A: "NMID", Y: "OUT" }, value: 5 },
          { type: "R", pins: { A: "VCC", B: "GND" }, value: 22000 },
        ],
      };
    } else if (newChipTemplate === "h-bridge") {
      chipDef = {
        id,
        name: cleanName,
        description: "Push-Pull Totem-Pole Complementary BJT Power Driver IC",
        color: newChipColor,
        pins: [
          {
            id: "DRV",
            label: "DRV",
            dx: -3,
            dy: 0,
            description: "Drive Input",
          },
          {
            id: "VCC",
            label: "VCC",
            dx: 3,
            dy: -2,
            description: "Positive Rail",
          },
          {
            id: "OUT",
            label: "OUT",
            dx: 3,
            dy: 0,
            description: "Push-Pull Output",
          },
          {
            id: "GND",
            label: "GND",
            dx: 3,
            dy: 2,
            description: "Ground Return",
          },
        ],
        subcircuit: [
          { type: "NPN", pins: { B: "DRV", C: "VCC", E: "OUT" }, value: 120 },
          { type: "PNP", pins: { B: "DRV", E: "OUT", C: "GND" }, value: 120 },
        ],
      };
    } else {
      const hasNpn = components.some((c) => c.type === "NPN");
      chipDef = {
        id,
        name: cleanName,
        description: `Captured Board Subcircuit IC (${components.length} elements)`,
        color: newChipColor,
        pins: [
          { id: "IN", label: "IN", dx: -3, dy: -1, description: "Input Pin" },
          { id: "GND", label: "GND", dx: -3, dy: 1, description: "Ground Pin" },
          { id: "OUT", label: "OUT", dx: 3, dy: 0, description: "Output Pin" },
        ],
        subcircuit: hasNpn
          ? [
              { type: "R", pins: { A: "IN", B: "NB" }, value: 2200 },
              {
                type: "NPN",
                pins: { B: "NB", C: "OUT", E: "GND" },
                value: 150,
              },
            ]
          : [
              { type: "R", pins: { A: "IN", B: "OUT" }, value: 1000 },
              { type: "C", pins: { A: "OUT", B: "GND" }, value: 0.000022 },
            ],
      };
    }

    customChips = [...customChips, chipDef];
    addComponent("CUSTOM_IC", chipDef.id);
  }

  function clientToGrid(
    clientX: number,
    clientY: number,
  ): { x: number; y: number } {
    if (!svgEl) return { x: 0, y: 0 };
    const rect = svgEl.getBoundingClientRect();
    const sx = (clientX - rect.left - pan.x) / zoom;
    const sy = (clientY - rect.top - pan.y) / zoom;
    return {
      x: Math.round(sx / GRID),
      y: Math.round(sy / GRID),
    };
  }

  function onCanvasPointerDown(e: PointerEvent) {
    if (e.button === 1 || (e.button === 0 && e.target === svgEl)) {
      if (wiringFrom) {
        wiringFrom = null;
        return;
      }
      isPanning = true;
      panStart = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    }
  }

  function onCanvasPointerMove(e: PointerEvent) {
    if (!svgEl) return;
    mouseGridPos = clientToGrid(e.clientX, e.clientY);

    if (isPanning) {
      pan = {
        x: e.clientX - panStart.x,
        y: e.clientY - panStart.y,
      };
      return;
    }

    if (draggingCompId) {
      const gx = mouseGridPos.x - dragOffset.x;
      const gy = mouseGridPos.y - dragOffset.y;
      const target = components.find((c) => c.id === draggingCompId);
      if (target && (target.x !== gx || target.y !== gy)) {
        pointerMovedDuringDrag = true;
        components = components.map((c) =>
          c.id === draggingCompId ? { ...c, x: gx, y: gy } : c,
        );
      }
    }
  }

  function finishWireTo(compId: string, pinId: string) {
    if (!wiringFrom) return;
    if (wiringFrom.compId === compId && wiringFrom.pinId === pinId) return;
    const exists = wires.some(
      (w) =>
        (w.fromCompId === wiringFrom!.compId &&
          w.fromPinId === wiringFrom!.pinId &&
          w.toCompId === compId &&
          w.toPinId === pinId) ||
        (w.toCompId === wiringFrom!.compId &&
          w.toPinId === wiringFrom!.pinId &&
          w.fromCompId === compId &&
          w.fromPinId === pinId),
    );
    if (!exists) {
      pushHistory();
      wires = [
        ...wires,
        {
          id: `w_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          fromCompId: wiringFrom.compId,
          fromPinId: wiringFrom.pinId,
          toCompId: compId,
          toPinId: pinId,
          voltage: 0,
          current: 0,
        },
      ];
    }
    wiringFrom = null;
  }

  function onCanvasPointerUp() {
    // If user dragged a wire from one pin and released over another pin, complete the connection!
    if (
      wiringFrom &&
      hoveredPin &&
      (hoveredPin.compId !== wiringFrom.compId ||
        hoveredPin.pinId !== wiringFrom.pinId)
    ) {
      finishWireTo(hoveredPin.compId, hoveredPin.pinId);
    }

    if (draggingCompId && !pointerMovedDuringDrag) {
      const clicked = components.find((c) => c.id === draggingCompId);
      if (clicked && (clicked.type === "LOGIC_IN" || clicked.type === "SW" || EXTRA[clicked.type]?.click)) {
        components = components.map((c) =>
          c.id === clicked.id ? { ...c, switchClosed: !c.switchClosed } : c,
        );
      }
    }
    isPanning = false;
    draggingCompId = null;
    pointerMovedDuringDrag = false;
  }

  function onCanvasWheel(e: WheelEvent) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = Math.max(0.45, Math.min(2.2, zoom * factor));
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    pan = {
      x: mx - ((mx - pan.x) / zoom) * nextZoom,
      y: my - ((my - pan.y) / zoom) * nextZoom,
    };
    zoom = nextZoom;
  }

  function onComponentPointerDown(e: PointerEvent, comp: CircuitComponent) {
    e.stopPropagation();
    selectedCompId = comp.id;
    pointerMovedDuringDrag = false;
    const g = clientToGrid(e.clientX, e.clientY);
    dragOffset = { x: g.x - comp.x, y: g.y - comp.y };
    draggingCompId = comp.id;
  }

  function onPinPointerDown(
    e: PointerEvent,
    comp: CircuitComponent,
    pin: PinDef,
  ) {
    e.stopPropagation();
    if (!wiringFrom) {
      wiringFrom = { compId: comp.id, pinId: pin.id };
      return;
    }
    if (wiringFrom.compId === comp.id && wiringFrom.pinId === pin.id) {
      wiringFrom = null;
      return;
    }
    finishWireTo(comp.id, pin.id);
  }

  $: routes = routeAll(components, wires, customChips);

  function wireColor(v: number): string {
    if (v > 0.35) return "#2D70B3";
    if (v < -0.35) return "#C74440";
    return "#6E7781";
  }

  function getElectronDots(path: Path, current: number, phase: number): { x: number; y: number }[] {
    if (Math.abs(current) < 1e-6) return [];
    const spacing = 26;
    const speedScale = Math.min(3.5, Math.max(0.25, Math.log10(Math.abs(current) * 1e4 + 1)));
    let d = (((phase * (current >= 0 ? 1 : -1) * speedScale * 30) % spacing) + spacing) % spacing;
    const dots: { x: number; y: number }[] = [];
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i];
      const len = Math.hypot(bx - ax, by - ay) * GRID;
      for (; d <= len && len > 0; d += spacing) dots.push({ x: ax * GRID + ((bx - ax) * GRID * d) / len, y: ay * GRID + ((by - ay) * GRID * d) / len });
      d -= len;
    }
    return dots;
  }

  function getCompPrimaryVoltage(comp: CircuitComponent): number {
    if (EXTRA[comp.type]) return primaryVoltage(comp);
    if (comp.type === "ARDUINO") return comp.pinVoltages.D13 ?? 0;
    if (comp.type === "IC555") return comp.pinVoltages.OUT ?? 0;
    if (comp.type === "FPGA") return comp.pinVoltages.Y0 ?? 0;
    if (comp.type === "DFF") return comp.pinVoltages.Q ?? 0;
    if (comp.type === "LOGIC_IN" || comp.type === "CLK")
      return comp.pinVoltages.Y ?? 0;
    if (comp.type === "NPN" || comp.type === "PNP")
      return comp.pinVoltages.C ?? 0;
    if (comp.type === "NMOS") return comp.pinVoltages.D ?? 0;
    if (comp.type === "OPAMP") return comp.pinVoltages.OUT ?? 0;
    if (
      comp.type === "AND" ||
      comp.type === "NAND" ||
      comp.type === "OR" ||
      comp.type === "NOR" ||
      comp.type === "XOR" ||
      comp.type === "NOT"
    ) {
      return comp.pinVoltages.Y ?? 0;
    }
    if (comp.type === "CUSTOM_IC") {
      return (
        comp.pinVoltages.OUT ??
        comp.pinVoltages.C ??
        Object.values(comp.pinVoltages)[0] ??
        0
      );
    }
    if (
      comp.type === "C" ||
      comp.type === "R" ||
      comp.type === "L" ||
      comp.type === "FUSE"
    ) {
      return (comp.pinVoltages.A ?? 0) - (comp.pinVoltages.B ?? 0);
    }
    if (comp.type === "POT") {
      return comp.pinVoltages.W ?? 0;
    }
    if (
      comp.type === "LED" ||
      comp.type === "DIODE" ||
      comp.type === "ZENER" ||
      comp.type === "BUZZER"
    ) {
      return (comp.pinVoltages.A ?? 0) - (comp.pinVoltages.K ?? 0);
    }
    if (comp.type === "SR_LATCH") {
      return comp.pinVoltages.Q ?? 0;
    }
    if (comp.type === "COUNTER4" || comp.type === "SHIFT4") {
      return comp.pinVoltages.Q0 ?? 0;
    }
    if (comp.type === "VDC" || comp.type === "VAC") {
      return (comp.pinVoltages.POS ?? 0) - (comp.pinVoltages.NEG ?? 0);
    }
    return 0;
  }

  function renderOscilloscope() {
    if (!scopeCanvas || !showScope || activeSubpage !== "circuit") return;
    const ctx = scopeCanvas.getContext("2d");
    if (!ctx) return;
    const W = scopeCanvas.width;
    const H = scopeCanvas.height;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "#ECEFF3";
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 26) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const midY = H * 0.68;
    ctx.strokeStyle = "#D0D7DE";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(W, midY);
    ctx.stroke();

    ctx.fillStyle = "#57606A";
    ctx.font = "600 15px Calibri, Carlito, sans-serif";
    ctx.fillText("5V", 6, midY - 46);
    ctx.fillText("0V", 6, midY - 4);

    const probedComps = components.filter((c) => c.probed);
    if (probeHistory.length < 2 || probedComps.length === 0) return;

    let maxAbsV = 5;
    for (const comp of probedComps) {
      for (const sample of probeHistory) {
        const av = Math.abs(sample.values[comp.id] ?? 0);
        if (av > maxAbsV) maxAbsV = av;
      }
    }
    const scaleY = (midY - 14) / maxAbsV;

    for (const comp of probedComps) {
      ctx.strokeStyle = comp.color;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < probeHistory.length; i++) {
        const sample = probeHistory[i];
        const v = sample.values[comp.id] ?? 0;
        const px = (i / Math.max(1, 160 - 1)) * W;
        const py = Math.max(6, Math.min(H - 6, midY - v * scaleY));
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }
  }

  function toSliderVal(
    comp: CircuitComponent,
    cat: ReturnType<typeof getCatalogItem>,
  ): number {
    if (!cat.logScale) return comp.value;
    const minL = Math.log10(cat.minVal);
    const maxL = Math.log10(cat.maxVal);
    const curL = Math.log10(Math.max(cat.minVal, comp.value));
    return ((curL - minL) / (maxL - minL)) * 100;
  }

  function fromSliderVal(
    raw: number,
    cat: ReturnType<typeof getCatalogItem>,
  ): number {
    if (!cat.logScale) return raw;
    const minL = Math.log10(cat.minVal);
    const maxL = Math.log10(cat.maxVal);
    const val = Math.pow(10, minL + (raw / 100) * (maxL - minL));
    const mag = Math.pow(10, Math.floor(Math.log10(val)) - 1);
    return Math.round(val / mag) * mag;
  }

  onMount(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const presetParam = urlParams.get("preset");
    const lessonParam = urlParams.get("lesson");
    const pageParam = urlParams.get("page") as AppSubpage | null;
    const fromHash = decodeCircuitFromHash(window.location.hash);
    const fromStorage = !fromHash && !presetParam && !lessonParam ? loadCircuitFromLocalStorage() : null;
    if (lessonParam && lessonById(lessonParam)) {
      openLesson(lessonParam);
    } else if (presetParam && PRESETS.some((p) => p.id === presetParam)) {
      loadPresetById(presetParam);
      activeSubpage = "circuit";
    } else if (fromHash) {
      components = fromHash.components;
      wires = fromHash.wires;
      if (fromHash.customChips.length > 0) customChips = fromHash.customChips;
      activeSubpage = "circuit";
      showToast("Loaded circuit from shared URL");
    } else {
      if (fromStorage && fromStorage.components.length > 0) {
        const restored: Project = {
          id: "restored",
          name: "My saved board",
          components: fromStorage.components,
          wires: fromStorage.wires,
          customChips: fromStorage.customChips,
          updated: Date.now(),
        };
        if (!projects.some((p) => p.id === "restored")) {
          projects = [...projects, restored];
          saveProjects(projects);
        }
        const latest = [...projects].sort((a, b) => b.updated - a.updated)[0] ?? restored;
        current = latest;
        components = latest.components.map((q) => ({ ...q, pinVoltages: {}, state: {}, stressRatio: 0, tempC: 25 }));
        wires = latest.wires.map((q) => ({ ...q }));
        if (latest.customChips.length > 0) customChips = latest.customChips;
        hasSavedDesign = true;
        lastSaved = snapshot();
      } else if (projects.length > 0) {
        const latest = [...projects].sort((a, b) => b.updated - a.updated)[0];
        current = latest;
        components = latest.components.map((q) => ({ ...q, pinVoltages: {}, state: {}, stressRatio: 0, tempC: 25 }));
        wires = latest.wires.map((q) => ({ ...q }));
        if (latest.customChips.length > 0) customChips = latest.customChips;
        hasSavedDesign = projects.some((p) => p.id !== "first") || latest.components.length > 0;
        lastSaved = snapshot();
      } else {
        loadPresetById("led-basic");
      }
    }
    if (fromHash || presetParam) {
      current = { id: newId(), name: fromHash ? "Shared circuit" : "Example", components, wires, customChips, updated: Date.now() };
      fitView();
    }
    if (pageParam && ["projects", "learn", "accuracy", "labs", "fpga", "ide", "stress", "glossary", "about", "circuit"].includes(pageParam) && !lessonParam && !presetParam && !fromHash) {
      activeSubpage = pageParam;
    }
    const onPopState = () => {
      const p = new URLSearchParams(window.location.search).get("page") as AppSubpage | null;
      const l = new URLSearchParams(window.location.search).get("lesson");
      if (l && lessonById(l)) openLesson(l);
      else activeSubpage = p && ["projects", "learn", "accuracy", "labs", "fpga", "ide", "stress", "glossary", "about", "circuit"].includes(p) ? p : "home";
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("pagehide", storeCurrent);

    let frame = 0;
    const tick = () => {
      const busy = activeSubpage !== "home" && activeSubpage !== "projects" && activeSubpage !== "accuracy";
      if (running && busy && components.length > 0) {
        const subSteps = 4;
        const dt = (0.0025 * simSpeed) / subSteps;
        for (let s = 0; s < subSteps; s++) {
          simTime += dt;
          stepCircuitPhysics(
            components,
            wires,
            customChips,
            simTime,
            dt,
            stressConfig,
            compiledArduino,
          );
          const chk = lesson && !lessonDone ? lesson.steps[lessonStep]?.check : undefined;
          if (chk) watcher.sample({ components, wires }, chk, simTime);
        }
        if (lesson && !lessonDone && activeSubpage === "circuit" && simTime > holdUntil) {
          const chk = lesson.steps[lessonStep]?.check;
          if (chk && watcher.ok({ components, wires }, chk)) lessonAdvance();
        }
        if (++frame % 20 === 0 && activeSubpage === "circuit") findings = diagnose(components, wires, customChips);
        if (frame % 90 === 0 && activeSubpage === "circuit") storeCurrent();
        animPhase += 0.016 * simSpeed;

        const sampleValues: Record<string, number> = {};
        for (const c of components) {
          if (c.probed) {
            sampleValues[c.id] = getCompPrimaryVoltage(c);
          }
        }
        probeHistory.push({ time: simTime, values: sampleValues });
        if (probeHistory.length > 160) probeHistory.shift();

        components = [...components];
        wires = [...wires];
      }
      renderOscilloscope();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (activeSubpage === "circuit" && !lesson) {
          e.preventDefault();
          openSaveAsModal();
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (
          document.activeElement?.tagName !== "INPUT" &&
          document.activeElement?.tagName !== "TEXTAREA"
        ) {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
          return;
        }
      }
      if (activeSubpage !== "circuit") return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") && (document.activeElement as HTMLInputElement).type !== "range") return;
      if (e.key === "r" || e.key === "R") {
        if (selectedCompId) rotateComponent(selectedCompId);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        if (selectedCompId && document.activeElement?.tagName !== "INPUT") {
          deleteComponent(selectedCompId);
        }
      } else if (e.key === "Escape") {
        wiringFrom = null;
        showShortcuts = false;
        showSaveAsModal = false;
      } else if (e.key === "?") {
        showShortcuts = !showShortcuts;
      } else if (e.key === " ") {
        if (
          document.activeElement?.tagName !== "INPUT" &&
          document.activeElement?.tagName !== "TEXTAREA"
        ) {
          e.preventDefault();
          running = !running;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", onPopState);
    };
  });

  onDestroy(() => {
    cancelAnimationFrame(rafId);
  });

  $: filteredCatalog = kit ? [...kit.need, ...kit.extra].map((t) => CATALOG.find((c) => c.type === t)!).filter(Boolean) : CATALOG.filter((item) => {
    const s = partSearch.trim().toLowerCase();
    if (s) return `${item.label} ${item.tooltipTitle} ${item.type} ${item.tooltipPhysics}`.toLowerCase().includes(s);
    return activeGroup === "All" || groupOf(item.type) === activeGroup;
  });
  $: activeFpgaComp = components.find((c) => c.type === "FPGA") ?? null;
  $: activeArduinoComp = components.find((c) => c.type === "ARDUINO") ?? null;
  $: blownCount = components.filter((c) => c.blown).length;
  $: overloadCount = components.filter(
    (c) => !c.blown && c.failureReason,
  ).length;
  $: selectedComp = components.find((c) => c.id === selectedCompId) ?? null;
</script>

<!-- UNCLUTTERED PEACH BANNER: 5 Clean Subpages + Preset Picker + Run Controls -->
<!-- UNCLUTTERED PEACH BANNER: Clean Subpages + Physics Mode + Preset Picker + Run Controls -->
<header class="peach-banner">
  <div class="banner-left">
    <div
      class="brand-pill"
      role="presentation"
      on:click={() => goTo("home")}
      on:mouseenter={(e) =>
        setHover(
          e,
          "CircuitFab",
          "Return to the home screen.",
        )}
      on:mousemove={moveHover}
      on:mouseleave={clearHover}
    >
      CircuitFab
    </div>
    {#if import.meta.env.VITE_DEMO}<span class="demo-tag">Unofficial demo</span>{/if}

    {#if activeSubpage !== "home"}
      <nav class="subpage-nav" aria-label="Primary navigation">
        <button
          class="subpage-btn"
          class:active={activeSubpage === "circuit" && !lesson}
          on:click={() => {
            lesson = null;
            activeSubpage = "circuit";
          }}
        >
          Board
        </button>

        <button
          class="subpage-btn"
          class:active={activeSubpage === "learn" || (activeSubpage === "circuit" && !!lesson)}
          on:click={openTutorials}
        >
          Tutorial
        </button>

        <button
          class="subpage-btn"
          class:active={activeSubpage === "labs" ||
            activeSubpage === "projects" ||
            activeSubpage === "accuracy" ||
            activeSubpage === "fpga" ||
            activeSubpage === "ide" ||
            activeSubpage === "stress" ||
            activeSubpage === "glossary" ||
            activeSubpage === "about"}
          on:click={() => goTo("labs")}
        >
          Labs
          {#if blownCount > 0}
            <span class="alert-dot">{blownCount}</span>
          {/if}
        </button>
      </nav>
      {#if activeSubpage === "circuit" && !lesson && current}
        <input
          class="board-name-input"
          type="text"
          aria-label="Board name"
          placeholder="Untitled board"
          maxlength="60"
          bind:value={current.name}
          on:keydown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          on:blur={() => {
            if (!current) return;
            if (!current.name.trim()) current.name = "Untitled board";
            storeCurrent();
            showToast(`Saved "${current.name}"`);
          }}
        />
      {/if}
    {/if}
  </div>

  {#if activeSubpage !== "home" && activeSubpage !== "projects" && activeSubpage !== "learn" && activeSubpage !== "accuracy" && activeSubpage !== "about"}
    <div class="banner-right">
      {#if !lesson}<select
        class="preset-select"
        value={activePresetId}
        on:change={(e) => {
          const val = e.currentTarget.value;
          if (val.startsWith("ex:")) {
            openExampleByName(val.slice(3));
          } else {
            openPresetAsProject(val);
          }
          e.currentTarget.value = "";
        }}
        on:mouseenter={(e) =>
          setHover(
            e,
            "Starter Circuits",
            "Load a working example circuit onto the board.",
          )}
        on:mousemove={moveHover}
        on:mouseleave={clearHover}
      >
        <option value="" disabled>Examples…</option>
        {#each PRESETS as preset}
          <option value={preset.id}>{preset.label}</option>
        {/each}
        {#each EXAMPLES as ex}
          <option value={`ex:${ex.name}`}>{ex.name}</option>
        {/each}
      </select>{/if}

      {#if blownCount > 0}
        <button
          class="repair-pill"
          on:click={repairAllComponents}
          on:mouseenter={(e) =>
            setHover(
              e,
              "Repair All",
              "Fix burned-out parts and reset overloads.",
            )}
          on:mousemove={moveHover}
          on:mouseleave={clearHover}
        >
          Repair ({blownCount})
        </button>
      {/if}

      <button
        class="ctrl-btn"
        aria-label={running ? "Pause simulation" : "Run simulation"}
        class:active={running}
        on:click={() => (running = !running)}
        on:mouseenter={(e) =>
          setHover(
            e,
            running ? "Pause" : "Run",
            "Pause or resume the live circuit simulation (Space).",
          )}
        on:mousemove={moveHover}
        on:mouseleave={clearHover}
      >
        {running ? "❚❚" : "▶"}
      </button>

      <button
        class="ctrl-btn"
        on:click={copyShareUrl}
        on:mouseenter={(e) =>
          setHover(e, "Share", "Copy a link to this circuit.")}
        on:mousemove={moveHover}
        on:mouseleave={clearHover}
      >
        Share
      </button>

      <div class="export-wrap">
        <button
          class="ctrl-btn"
          aria-label="More options"
          on:click={() => (showExportMenu = !showExportMenu)}
          on:mouseenter={(e) =>
            setHover(
              e,
              "More",
              "Simulation mode, Undo/Redo, Export, Import, and Clear.",
            )}
          on:mousemove={moveHover}
          on:mouseleave={clearHover}
        >
          ⋯
        </button>
        {#if showExportMenu}
          <div class="export-menu">
            <div class="menu-section-label">Boards</div>
            <button
              on:click={() => {
                openSaveAsModal();
              }}
            >
              Save Board As… (Ctrl+S)
            </button>
            <button
              on:click={() => {
                createNewBoard();
                showExportMenu = false;
              }}
            >
              New Blank Board
            </button>
            <button
              on:click={() => {
                duplicateCurrentBoard();
                showExportMenu = false;
              }}
            >
              Duplicate Board
            </button>
            <button
              on:click={() => {
                storeCurrent();
                goTo("projects");
                showExportMenu = false;
              }}
            >
              Saved Boards ({projects.length})
            </button>
            <button
              on:click={() => {
                answer(ok !== "yes");
                showExportMenu = false;
                showToast(ok === "yes" ? "Cookies enabled — boards save locally" : "Cookies disabled — session only");
              }}
            >
              Cookies &amp; Save: {ok === "yes" ? "On" : "Off"}
            </button>
            <div class="menu-divider"></div>
            <div class="menu-section-label">Simulation Mode</div>
            <div class="menu-mode-row">
              {#each ["realistic", "limited", "sandbox"] as m}
                <button
                  class:active={(stressConfig.physicsMode ?? "realistic") === m}
                  on:click={() => {
                    setPhysicsMode(m as PhysicsMode);
                    showExportMenu = false;
                  }}
                >
                  {m[0].toUpperCase() + m.slice(1)}
                </button>
              {/each}
            </div>
            <div class="menu-divider"></div>
            <button
              disabled={undoStack.length === 0}
              on:click={() => {
                undo();
                showExportMenu = false;
              }}
            >
              Undo (Ctrl+Z)
            </button>
            <button
              disabled={redoStack.length === 0}
              on:click={() => {
                redo();
                showExportMenu = false;
              }}
            >
              Redo (Ctrl+Shift+Z)
            </button>
            <div class="menu-divider"></div>
            <button
              on:click={() => {
                const slug = (current?.name || "circuit")
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "") || "circuit";
                downloadTextFile(
                  `${slug}.circuitfab.json`,
                  exportCircuitJson({ components, wires, customChips }),
                );
                showExportMenu = false;
                showToast(`Saved ${slug}.circuitfab.json`);
              }}
            >
              Save File (.json)
            </button>
            <button
              on:click={() => {
                importFileInput?.click();
                showExportMenu = false;
              }}
            >
              Import (.json / .stl)
            </button>
            <button
              on:click={() => {
                downloadTextFile(
                  "circuitfab_pcb.stl",
                  exportPcbStl(components, GRID),
                );
                showExportMenu = false;
                showToast("Exported 3D PCB (.stl)");
              }}
            >
              3D Model (.stl)
            </button>
            <button
              on:click={() => {
                downloadTextFile(
                  "circuit.cir",
                  generateSpiceNetlist(components, wires, customChips),
                );
                showExportMenu = false;
                showToast("Exported SPICE .cir");
              }}
            >
              SPICE (.cir)
            </button>
            <button
              on:click={() => {
                downloadTextFile("firmware.ino", avrSourceCode);
                showExportMenu = false;
                showToast("Exported Arduino .ino");
              }}
            >
              Arduino (.ino)
            </button>
            <button
              on:click={() => {
                downloadTextFile("fpga_clb.v", verilogSourceCode);
                showExportMenu = false;
                showToast("Exported Verilog .v");
              }}
            >
              Verilog (.v)
            </button>
            <button
              on:click={() => {
                if (svgEl) exportSvgSchematic(svgEl);
                showExportMenu = false;
                showToast("Exported SVG");
              }}
            >
              Schematic (.svg)
            </button>
            <button
              on:click={() => {
                if (svgEl) exportPngSchematic(svgEl);
                showExportMenu = false;
                showToast("Exported PNG");
              }}
            >
              Image (.png)
            </button>
            <div class="menu-divider"></div>
            <button
              class="menu-danger"
              on:click={() => {
                clearBoard();
                showExportMenu = false;
              }}
            >
              Clear Board
            </button>
          </div>
        {/if}
      </div>
    </div>
  {:else}
    <div class="banner-right">
      <button class="subpage-btn" on:click={() => goTo("about")}>
        ABOUT
      </button>
    </div>
  {/if}
</header>
<input bind:this={importFileInput} type="file" accept=".json,.circuitfab.json,.stl" style="display:none" on:change={handleImportFile} />

{#if activeSubpage === "projects"}
  <Projects {projects} {progress} saving={ok !== "no"} on:open={(e) => openProject(e.detail)} on:changed={(e) => { projects = e.detail; if (current && !projects.some((p) => p.id === current?.id)) current = null; }} on:tutorials={openTutorials} on:save={() => answer(true)} on:import={() => importFileInput?.click()} />
{:else if activeSubpage === "learn"}
  <Learn
    on:lesson={(e) => openLesson(e.detail)}
    on:tour={(e) =>
      openProject({
        id: newId(),
        name: e.detail.label,
        components: e.detail.initialComponents.map((c) => ({ ...c })),
        wires: e.detail.initialWires.map((w) => ({ ...w })),
        customChips: [],
        updated: Date.now(),
      })}
  />
{:else if activeSubpage === "accuracy"}
  <Accuracy />
{/if}

<!-- =========================================================================
     SUBPAGE 1: CIRCUIT BUILDER (Desmos 2D Canvas + Interactive Tutorial Bar + Collapsed 3D Drawer)
     ========================================================================= -->
{#if activeSubpage === "home"}
  <main class="home-page">
    <div class="home-center">
      <!-- Visual schematic hero -->
      <svg
        class="home-hero-svg"
        viewBox="0 0 320 110"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="8"
          y="8"
          width="304"
          height="94"
          rx="12"
          fill="#FFFFFF"
          stroke="#D8DEE4"
          stroke-width="1.5"
        />
        <!-- 5V Source -->
        <circle
          cx="58"
          cy="55"
          r="18"
          fill="#FFD8BE"
          stroke="#E5B290"
          stroke-width="1.5"
        />
        <text
          x="58"
          y="59"
          text-anchor="middle"
          fill="#1F2328"
          font-size="11"
          font-weight="700"
        >
          5V
        </text>
        <!-- Wire to Resistor -->
        <line
          x1="76"
          y1="55"
          x2="112"
          y2="55"
          stroke="#2D70B3"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <!-- Resistor -->
        <rect
          x="112"
          y="45"
          width="46"
          height="20"
          rx="4"
          fill="#F4F5F7"
          stroke="#57606A"
          stroke-width="1.5"
        />
        <line
          x1="122"
          y1="45"
          x2="122"
          y2="65"
          stroke="#C74440"
          stroke-width="2.5"
        />
        <line
          x1="132"
          y1="45"
          x2="132"
          y2="65"
          stroke="#FA7E19"
          stroke-width="2.5"
        />
        <line
          x1="146"
          y1="45"
          x2="146"
          y2="65"
          stroke="#388C46"
          stroke-width="2.5"
        />
        <!-- Wire to LED -->
        <line
          x1="158"
          y1="55"
          x2="196"
          y2="55"
          stroke="#2D70B3"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <!-- Glowing LED -->
        <circle cx="216" cy="55" r="22" fill="#388C46" fill-opacity="0.14" />
        <circle
          cx="216"
          cy="55"
          r="14"
          fill="#388C46"
          stroke="#1F2328"
          stroke-width="1.5"
        />
        <circle cx="212" cy="51" r="3.5" fill="#FFFFFF" fill-opacity="0.7" />
        <!-- Ground -->
        <line
          x1="230"
          y1="55"
          x2="264"
          y2="55"
          stroke="#57606A"
          stroke-width="2"
        />
        <line
          x1="264"
          y1="45"
          x2="264"
          y2="65"
          stroke="#1F2328"
          stroke-width="2"
        />
        <line
          x1="270"
          y1="49"
          x2="270"
          y2="61"
          stroke="#1F2328"
          stroke-width="2"
        />
        <line
          x1="276"
          y1="52"
          x2="276"
          y2="58"
          stroke="#1F2328"
          stroke-width="2"
        />
      </svg>

      <h1 class="home-title">CircuitFab</h1>
      <p class="home-subtitle">
        Analog circuits, digital logic, and 3D PCBs in the browser.
      </p>

      <div class="home-cta-row">
        <button
          class="home-primary-btn"
          on:click={() => {
            lesson = null;
            openPresetAsProject("led-basic");
          }}
        >
          Start Building
        </button>
        <button
          class="home-secondary-btn"
          on:click={() => importFileInput?.click()}
        >
          Import Design
        </button>
        <button
          class="home-tutorial-btn"
          on:click={openTutorials}
        >
          Guided Tutorial
        </button>
      </div>

      <div class="home-quick-row" aria-label="Quick start circuits">
        {#if hasSavedDesign}
          <button
            class="home-chip"
            on:click={() => {
              lesson = null;
              activeSubpage = "circuit";
            }}
          >
            Resume Saved ({components.length} parts)
          </button>
        {/if}
        <button
          class="home-chip"
          on:click={() => {
            lesson = null;
            openPresetAsProject("led-basic");
          }}
        >
          Simple LED
        </button>
        <button
          class="home-chip"
          on:click={() => {
            lesson = null;
            openPresetAsProject("arduino-npn");
          }}
        >
          Arduino + NPN
        </button>
        <button
          class="home-chip"
          on:click={() => {
            lesson = null;
            openPresetAsProject("timer-555");
          }}
        >
          555 Blinker
        </button>
      </div>
    </div>
  </main>
{/if}

{#if activeSubpage === "labs"}
  <main class="labs-page">
    <div class="labs-container">
      <div class="labs-header">
        <h1>Labs</h1>
        <p>Choose a workspace.</p>
      </div>

      <div class="labs-grid">
        <article class="lab-card">
          <h2>Circuit Board</h2>
          <p>
            2D schematic editor, live nodal solver, oscilloscope, and 3D PCB
            view.
          </p>
          <button
            class="lab-launch-btn primary"
            on:click={() => {
              activeSubpage = "circuit";
            }}
          >
            Open Board →
          </button>
        </article>

        <article class="lab-card">
          <h2>Course &amp; Challenges</h2>
          <p>
            84 interactive lessons across 13 units plus hands-on debugging
            challenges, from your first loop to a working computer.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button
              class="lab-launch-btn"
              on:click={() => goTo("learn")}
            >
              Browse All Units →
            </button>
            <button
              class="lab-launch-btn"
              on:click={openTutorials}
            >
              Resume Lesson →
            </button>
          </div>
        </article>

        <article class="lab-card">
          <h2>FPGA &amp; Chip Foundry</h2>
          <p>
            Edit 4-input LUT truth tables, inspect gate diagrams, and package
            custom DIP ICs.
          </p>
          <button
            class="lab-launch-btn"
            on:click={() => (activeSubpage = "fpga")}
          >
            Open Foundry →
          </button>
        </article>

        <article class="lab-card">
          <h2>Code IDE</h2>
          <p>Simulated Arduino C and Verilog HDL editor wired to board pins.</p>
          <button
            class="lab-launch-btn"
            on:click={() => (activeSubpage = "ide")}
          >
            Open IDE →
          </button>
        </article>

        <article class="lab-card">
          <h2>
            Stress Lab {#if blownCount > 0}({blownCount} blown){/if}
          </h2>
          <p>
            Sweep temperature (-40°C to +150°C), voltage surges, and EMI to test
            component failure limits.
          </p>
          <button
            class="lab-launch-btn"
            on:click={() => (activeSubpage = "stress")}
          >
            Open Stress Lab →
          </button>
        </article>

        <article class="lab-card">
          <h2>Projects Gallery</h2>
          <p>
            Manage saved boards, browse ready-made starter circuits, and track
            your course progress.
          </p>
          <button
            class="lab-launch-btn"
            on:click={() => goTo("projects")}
          >
            Open Projects →
          </button>
        </article>

        <article class="lab-card">
          <h2>Glossary &amp; About</h2>
          <p>
            Component reference notes, Ohm's law formulas, physics accuracy
            benchmarks, and project overview.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button
              class="lab-launch-btn"
              on:click={() => (activeSubpage = "glossary")}
            >
              Glossary →
            </button>
            <button
              class="lab-launch-btn"
              on:click={() => goTo("accuracy")}
            >
              Accuracy →
            </button>
            <button
              class="lab-launch-btn"
              on:click={() => (activeSubpage = "about")}
            >
              About →
            </button>
          </div>
        </article>
      </div>
    </div>
  </main>
{/if}

{#if activeSubpage === "circuit"}
  <main class="workspace">
    <!-- LEFT VISUAL SIDEBAR -->
    {#if !sidebarCollapsed}
    <aside class="desmos-sidebar">
      <div class="sidebar-mode-bar">
        {#if lesson}
          <button class="sidebar-mode-btn" class:active={sidebarTab === "lessons"} on:click={() => (sidebarTab = "lessons")}>Lessons</button>
          <button class="sidebar-mode-btn" class:active={sidebarTab !== "lessons"} on:click={() => (sidebarTab = "parts")}>Parts</button>
        {:else}
        <button
          class="sidebar-mode-btn"
          class:active={sidebarTab === "parts"}
          on:click={() => (sidebarTab = "parts")}
        >
          + Parts
        </button>
        <button
          class="sidebar-mode-btn"
          class:active={sidebarTab === "board"}
          on:click={() => (sidebarTab = "board")}
        >
          Board ({components.length})
        </button>
        {/if}
        <button
          class="sidebar-collapse-btn"
          title="Hide sidebar"
          aria-label="Hide sidebar"
          on:click={() => (sidebarCollapsed = true)}
        >
          ‹
        </button>
      </div>

      {#if lesson && sidebarTab === "lessons"}
        <LessonList current={lesson.id} done={progress.done} on:pick={(e) => openLesson(e.detail)} on:overview={() => goTo("learn")} />
      {:else if sidebarTab === "parts"}
      {#if !kit}
      <input class="part-search" id="part-search" type="search" placeholder={`Search ${CATALOG.length} parts`} aria-label="Search parts" bind:value={partSearch} />
      <div class="group-bar">
        {#each ["All", ...GROUPS] as g}<button class:active={!partSearch && activeGroup === g} on:click={() => { activeGroup = g; partSearch = ""; }}>{g}</button>{/each}
      </div>

      {/if}
      <!-- Component Palette: Click OR Drag onto Canvas -->
      <div class="palette-grid">
        {#each filteredCatalog as item, i}
          {#if kit && i === 0}<h3 class="kit-head">For this lesson</h3>{/if}
          {#if kit && i === kit.need.length}<h3 class="kit-head">To experiment with</h3>{/if}
          <button
            class="palette-tile"
            class:wanted={wanted.includes(item.type)}
            draggable="true"
            on:dragstart={(e) => {
              e.dataTransfer?.setData("text/plain", item.type);
            }}
            on:click={() => { addComponent(item.type); if (window.innerWidth <= 820) { sidebarCollapsed = true; clearHover(); fitView(); } }}
            on:mouseenter={(e) =>
              setHover(
                e,
                `${item.label} — ${item.tooltipTitle}`,
                `${item.tooltipPhysics} (Click or drag onto board)`,
              )}
            on:mousemove={moveHover}
            on:mouseleave={clearHover}
          >
            {#if EXTRA[item.type]}
              {@const e = extentOf(item.pins)}
              <svg width="72" height="42" viewBox={`${e.l} ${e.t} ${e.r - e.l} ${e.b - e.t + (EXTRA[item.type].draw ? 0 : 18)}`} class="tile-drawing">{@html extraSvg(item.type, null)}</svg>
            {:else}
            <svg
              width="72"
              height="42"
              viewBox="-28 -16 56 32"
              class="tile-drawing"
            >
              {#if item.type === "R"}
                <line
                  x1="-24"
                  y1="0"
                  x2="24"
                  y2="0"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <rect
                  x="-14"
                  y="-6"
                  width="28"
                  height="12"
                  rx="3"
                  fill="#E6C280"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <rect x="-9" y="-6" width="2.5" height="12" fill="#7C3F00" />
                <rect x="-3" y="-6" width="2.5" height="12" fill="#1F2328" />
                <rect x="3" y="-6" width="2.5" height="12" fill="#C74440" />
                <rect x="9" y="-6" width="2" height="12" fill="#D4AF37" />
              {:else if item.type === "C"}
                <line
                  x1="-18"
                  y1="0"
                  x2="-4"
                  y2="0"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <line
                  x1="4"
                  y1="0"
                  x2="18"
                  y2="0"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <rect
                  x="-6"
                  y="-11"
                  width="12"
                  height="22"
                  rx="2"
                  fill="#2D70B3"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <rect x="2" y="-11" width="3" height="22" fill="#D8DEE4" />
              {:else if item.type === "L"}
                <path
                  d="M-24 0 H-15 C-15 -10 -5 -10 -5 0 C-5 -10 5 -10 5 0 C5 -10 15 -10 15 0 H24"
                  stroke="#B45309"
                  stroke-width="2.4"
                  fill="none"
                />
              {:else if item.type === "SW"}
                <line
                  x1="-22"
                  y1="4"
                  x2="-8"
                  y2="4"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <line
                  x1="8"
                  y1="4"
                  x2="22"
                  y2="4"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <circle
                  cx="-8"
                  cy="4"
                  r="2.5"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <circle
                  cx="8"
                  cy="4"
                  r="2.5"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <line
                  x1="-6"
                  y1="3"
                  x2="8"
                  y2="-7"
                  stroke="#388C46"
                  stroke-width="2.4"
                />
              {:else if item.type === "VDC"}
                <circle
                  cx="0"
                  cy="0"
                  r="12"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <path
                  d="M-4 -3 H4 M0 -7 V1"
                  stroke="#C74440"
                  stroke-width="2"
                />
                <path d="M-4 6 H4" stroke="#2D70B3" stroke-width="2" />
              {:else if item.type === "VAC"}
                <circle
                  cx="0"
                  cy="0"
                  r="12"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <path
                  d="M-7 0 C-4 -7 -1 -7 0 0 C1 7 4 7 7 0"
                  stroke="#2D70B3"
                  stroke-width="2"
                  fill="none"
                />
              {:else if item.type === "GND"}
                <line
                  x1="0"
                  y1="-11"
                  x2="0"
                  y2="-2"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <line
                  x1="-12"
                  y1="-2"
                  x2="12"
                  y2="-2"
                  stroke="#1F2328"
                  stroke-width="2.2"
                />
                <line
                  x1="-7"
                  y1="3"
                  x2="7"
                  y2="3"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <line
                  x1="-3"
                  y1="8"
                  x2="3"
                  y2="8"
                  stroke="#1F2328"
                  stroke-width="2"
                />
              {:else if item.type === "LED"}
                <line
                  x1="-5"
                  y1="6"
                  x2="-5"
                  y2="14"
                  stroke="#57606A"
                  stroke-width="1.8"
                />
                <line
                  x1="5"
                  y1="6"
                  x2="5"
                  y2="14"
                  stroke="#57606A"
                  stroke-width="1.8"
                />
                <path
                  d="M-9 6 V-3 A9 9 0 0 1 9 -3 V6 Z"
                  fill="#EF4444"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <path
                  d="M11 -8 L16 -13 M13 -13 H16 V-10"
                  stroke="#EF4444"
                  stroke-width="1.5"
                  fill="none"
                />
              {:else if item.type === "DIODE" || item.type === "ZENER"}
                <line
                  x1="-22"
                  y1="0"
                  x2="22"
                  y2="0"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <rect
                  x="-11"
                  y="-6"
                  width="22"
                  height="12"
                  rx="2"
                  fill={item.type === "ZENER" ? "#B45309" : "#24292F"}
                  stroke="#1F2328"
                  stroke-width="1.5"
                />
                <rect x="4" y="-6" width="3.5" height="12" fill="#E5E7EB" />
              {:else if item.type === "POT"}
                <rect
                  x="-13"
                  y="-9"
                  width="26"
                  height="18"
                  rx="3"
                  fill="#1E3A8A"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <circle
                  cx="0"
                  cy="0"
                  r="6"
                  fill="#FACC15"
                  stroke="#1F2328"
                  stroke-width="1.4"
                />
                <line
                  x1="0"
                  y1="0"
                  x2="4"
                  y2="-4"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
              {:else if item.type === "FUSE"}
                <line
                  x1="-22"
                  y1="0"
                  x2="22"
                  y2="0"
                  stroke="#1F2328"
                  stroke-width="2"
                />
                <rect
                  x="-12"
                  y="-6"
                  width="24"
                  height="12"
                  rx="2"
                  fill="#E0F2FE"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <path
                  d="M-8 0 Q-4 -4 0 0 Q4 4 8 0"
                  fill="none"
                  stroke="#C74440"
                  stroke-width="1.8"
                />
              {:else if item.type === "BUZZER"}
                <circle
                  cx="0"
                  cy="0"
                  r="11"
                  fill="#24292F"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <circle cx="0" cy="0" r="3.5" fill="#FA7E19" />
              {:else if item.type === "NPN" || item.type === "PNP" || item.type === "NMOS"}
                <line
                  x1="-7"
                  y1="5"
                  x2="-10"
                  y2="14"
                  stroke="#57606A"
                  stroke-width="1.8"
                />
                <line
                  x1="0"
                  y1="5"
                  x2="0"
                  y2="14"
                  stroke="#57606A"
                  stroke-width="1.8"
                />
                <line
                  x1="7"
                  y1="5"
                  x2="10"
                  y2="14"
                  stroke="#57606A"
                  stroke-width="1.8"
                />
                <path
                  d="M-11 5 V-4 A11 8 0 0 1 11 -4 V5 Z"
                  fill="#24292F"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <circle cx="0" cy="-1" r="2.5" fill="#FA7E19" />
              {:else if item.type === "OPAMP"}
                <polygon
                  points="-14,-12 -14,12 14,0"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <line
                  x1="-22"
                  y1="-6"
                  x2="-14"
                  y2="-6"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <line
                  x1="-22"
                  y1="6"
                  x2="-14"
                  y2="6"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <line
                  x1="14"
                  y1="0"
                  x2="22"
                  y2="0"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
              {:else if item.type === "LOGIC_IN"}
                <rect
                  x="-14"
                  y="-10"
                  width="28"
                  height="20"
                  rx="5"
                  fill="#2D70B3"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <circle cx="5" cy="0" r="5" fill="#FFFFFF" />
              {:else if item.type === "CLK"}
                <rect
                  x="-16"
                  y="-10"
                  width="32"
                  height="20"
                  rx="4"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <path
                  d="M-11 4 H-6 V-4 H0 V4 H6 V-4 H11"
                  stroke="#FA7E19"
                  stroke-width="2"
                  fill="none"
                />
              {:else if item.type === "AND" || item.type === "NAND"}
                <path
                  d="M-14 -11 H-1 A11 11 0 0 1 -1 11 H-14 Z"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                {#if item.type === "NAND"}
                  <circle
                    cx="13"
                    cy="0"
                    r="2.5"
                    fill="#FFFFFF"
                    stroke="#1F2328"
                    stroke-width="1.6"
                  />
                {/if}
              {:else if item.type === "OR" || item.type === "NOR" || item.type === "XOR"}
                <path
                  d="M-15 -11 H-3 Q10 -10 14 0 Q10 10 -3 11 H-15 Q-8 0 -15 -11 Z"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                {#if item.type === "XOR"}
                  <path
                    d="M-19 -11 Q-12 0 -19 11"
                    fill="none"
                    stroke="#1F2328"
                    stroke-width="1.6"
                  />
                {/if}
                {#if item.type === "NOR"}
                  <circle
                    cx="17"
                    cy="0"
                    r="2.5"
                    fill="#FFFFFF"
                    stroke="#1F2328"
                    stroke-width="1.6"
                  />
                {/if}
              {:else if item.type === "NOT"}
                <polygon
                  points="-12,-10 -12,10 10,0"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <circle
                  cx="13"
                  cy="0"
                  r="2.5"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
              {:else if item.type === "DFF" || item.type === "SR_LATCH" || item.type === "COUNTER4" || item.type === "SHIFT4"}
                <rect
                  x="-14"
                  y="-12"
                  width="28"
                  height="24"
                  rx="3"
                  fill="#FFFFFF"
                  stroke="#1F2328"
                  stroke-width="1.8"
                />
                <text
                  x="0"
                  y="4"
                  text-anchor="middle"
                  font-size="10"
                  font-weight="700"
                  fill="#1F2328"
                >
                  {item.type === "COUNTER4"
                    ? "CNT"
                    : item.type === "SHIFT4"
                      ? "SR4"
                      : item.type === "SR_LATCH"
                        ? "S/R"
                        : "DFF"}
                </text>
              {:else if item.type === "SEG7"}
                <rect
                  x="-12"
                  y="-13"
                  width="24"
                  height="26"
                  rx="3"
                  fill="#1F2328"
                  stroke="#57606A"
                  stroke-width="1.5"
                />
                <rect x="-5" y="-9" width="10" height="2.2" fill="#EF4444" />
                <rect x="5" y="-7" width="2.2" height="7" fill="#EF4444" />
                <rect x="5" y="1" width="2.2" height="7" fill="#EF4444" />
                <rect x="-5" y="8" width="10" height="2.2" fill="#EF4444" />
                <rect x="-5" y="-1" width="10" height="2.2" fill="#EF4444" />
              {:else if item.type === "FPGA"}
                <rect
                  x="-14"
                  y="-12"
                  width="28"
                  height="24"
                  rx="3"
                  fill="#24292F"
                  stroke="#6042A6"
                  stroke-width="1.8"
                />
                <rect x="-7" y="-6" width="5" height="5" fill="#2D70B3" />
                <rect x="2" y="-6" width="5" height="5" fill="#56D364" />
                <rect x="-7" y="1" width="5" height="5" fill="#FA7E19" />
                <rect x="2" y="1" width="5" height="5" fill="#2D70B3" />
              {:else if item.type === "ARDUINO"}
                <rect
                  x="-19"
                  y="-12"
                  width="38"
                  height="24"
                  rx="3"
                  fill="#008184"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <rect
                  x="-22"
                  y="-7"
                  width="6"
                  height="9"
                  fill="#D8DEE4"
                  stroke="#1F2328"
                  stroke-width="1.2"
                />
                <rect x="-5" y="1" width="16" height="6" fill="#1F2328" />
                <circle cx="11" cy="-6" r="2.2" fill="#FACC15" />
              {:else if item.type === "IC555"}
                <rect
                  x="-15"
                  y="-11"
                  width="30"
                  height="22"
                  rx="2"
                  fill="#24292F"
                  stroke="#1F2328"
                  stroke-width="1.6"
                />
                <line
                  x1="-19"
                  y1="-6"
                  x2="-15"
                  y2="-6"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="-19"
                  y1="0"
                  x2="-15"
                  y2="0"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="-19"
                  y1="6"
                  x2="-15"
                  y2="6"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="15"
                  y1="-6"
                  x2="19"
                  y2="-6"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="15"
                  y1="0"
                  x2="19"
                  y2="0"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="15"
                  y1="6"
                  x2="19"
                  y2="6"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <rect x="-6" y="-5" width="12" height="10" fill="#F59E0B" />
              {/if}
            </svg>
            {/if}
            <span class="tile-label">{item.label}</span>
          </button>
        {/each}

        {#if activeGroup === "Chips" && !partSearch}
          {#each customChips as chip}
            <button
              class="palette-tile custom-tile"
              style="border-color: {chip.color}"
              on:click={() => addComponent("CUSTOM_IC", chip.id)}
              on:mouseenter={(e) => setHover(e, chip.name, chip.description)}
              on:mousemove={moveHover}
              on:mouseleave={clearHover}
            >
              <svg
                width="56"
                height="32"
                viewBox="-28 -16 56 32"
                class="tile-drawing"
              >
                <rect
                  x="-15"
                  y="-11"
                  width="30"
                  height="22"
                  rx="2"
                  fill="#24292F"
                  stroke={chip.color}
                  stroke-width="1.8"
                />
                <line
                  x1="-19"
                  y1="-5"
                  x2="-15"
                  y2="-5"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="-19"
                  y1="5"
                  x2="-15"
                  y2="5"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="15"
                  y1="-5"
                  x2="19"
                  y2="-5"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <line
                  x1="15"
                  y1="5"
                  x2="19"
                  y2="5"
                  stroke="#57606A"
                  stroke-width="2"
                />
                <rect x="-6" y="-5" width="12" height="10" fill={chip.color} />
              </svg>
              <span class="tile-label" style="color: {chip.color}">
                {chip.name}
              </span>
            </button>
          {/each}
        {/if}
        {#if !kit && filteredCatalog.length === 0}<p class="no-parts">No part matches “{partSearch}”.</p>{/if}
      </div>
      {:else}
      <!-- BOARD INSPECTOR LIST -->
      <div class="expression-list">
        {#each components as comp, idx (comp.id)}
          {@const cat = getCatalogItem(comp.type)}
          {@const vPrimary = getCompPrimaryVoltage(comp)}
          <div
            class="expr-card"
            class:selected={selectedCompId === comp.id}
            class:blown-card={comp.blown}
            role="presentation"
            on:click={() => (selectedCompId = comp.id)}
            on:mouseenter={(e) => setCompHover(e, comp)}
            on:mousemove={moveHover}
            on:mouseleave={clearHover}
          >
            <button
              class="expr-gutter"
              style="background-color: {comp.probed
                ? comp.color
                : '#ECEEF2'}; color: {comp.probed ? '#FFFFFF' : '#57606A'}"
              on:click|stopPropagation={() => toggleProbe(comp.id)}
              on:mouseenter={(e) =>
                setHover(
                  e,
                  comp.probed
                    ? `PROBE ON (${comp.label})`
                    : `PROBE OFF (${comp.label})`,
                  "Click number tab to toggle waveform trace on the oscilloscope",
                )}
              on:mousemove={moveHover}
              on:mouseleave={clearHover}
            >
              {idx + 1}
            </button>

            <div class="expr-body">
              <div class="expr-header">
                <div class="expr-equation">
                  <span class="expr-name">{comp.label}</span>
                  {#if comp.blown}
                    <span class="blown-badge">
                      {comp.failureReason
                        ? comp.failureReason.split(" ")[0]
                        : "BLOWN!"}
                    </span>
                    <button
                      class="mini-repair-btn"
                      on:click|stopPropagation={() => repairComponent(comp.id)}
                      title="Repair this component (upgrades low-Ohm resistor to 220Ω)"
                    >
                      FIX
                    </button>
                  {:else if comp.failureReason}
                    <span class="overload-badge">OVERLOAD</span>
                  {:else if comp.type === "LOGIC_IN" || comp.type === "SW"}
                    <button
                      class="bit-toggle"
                      class:high={comp.switchClosed}
                      on:click|stopPropagation={() => {
                        comp.switchClosed = !comp.switchClosed;
                        components = [...components];
                      }}
                    >
                      = {comp.type === "LOGIC_IN"
                        ? comp.switchClosed
                          ? "1 (5V)"
                          : "0 (0V)"
                        : comp.switchClosed
                          ? "ON"
                          : "OFF"}
                    </button>
                  {:else if comp.type === "FPGA"}
                    <button
                      class="bit-toggle fpga-tag"
                      on:click|stopPropagation={() => (activeSubpage = "fpga")}
                    >
                      = {comp.fpgaProfile ?? "LUT4"}
                    </button>
                  {:else if comp.type === "SEG7"}
                    <span class="expr-val">
                      = 0x{(comp.state?.hexVal ?? 0).toString(16).toUpperCase()}
                    </span>
                  {:else if comp.type === "COUNTER4" || comp.type === "SHIFT4"}
                    <span class="expr-val">
                      = {(comp.state?.cnt ?? 0).toString(2).padStart(4, "0")} ({comp
                        .state?.cnt ?? 0})
                    </span>
                  {:else if comp.type !== "GND" && comp.type !== "CUSTOM_IC"}
                    <span class="expr-val">
                      = {formatSI(comp.value, cat.shortUnit)}
                    </span>
                  {/if}
                </div>

                <div class="expr-right">
                  <span class="telemetry-pill">
                    {formatElec(vPrimary, "V")}
                  </span>
                  <button
                    class="icon-action"
                    on:click|stopPropagation={() => rotateComponent(comp.id)}
                    on:mouseenter={(e) =>
                      setHover(e, "ROTATE [R]", "Rotate 90° clockwise")}
                    on:mousemove={moveHover}
                    on:mouseleave={clearHover}
                  >
                    ↻
                  </button>
                  <button
                    class="icon-action"
                    on:click|stopPropagation={() => deleteComponent(comp.id)}
                    on:mouseenter={(e) =>
                      setHover(e, "DELETE", "Remove component from board")}
                    on:mousemove={moveHover}
                    on:mouseleave={clearHover}
                  >
                    ✕
                  </button>
                </div>
              </div>

              {#if comp.type !== "GND" && comp.type !== "CUSTOM_IC" && comp.type !== "SW" && comp.type !== "LOGIC_IN" && comp.type !== "SEG7" && comp.type !== "FPGA" && comp.type !== "COUNTER4" && comp.type !== "SHIFT4" && comp.type !== "SR_LATCH"}
                <div class="slider-wrap">
                  {#if cat.logScale}
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="0.5"
                      value={toSliderVal(comp, cat)}
                      on:input={(e) => {
                        comp.value = fromSliderVal(
                          parseFloat(e.currentTarget.value),
                          cat,
                        );
                        if (comp.blown) {
                          comp.blown = false;
                          comp.failureReason = undefined;
                          stressConfig.repairGraceUntil = simTime + 0.08;
                        }
                        components = [...components];
                      }}
                    />
                  {:else}
                    <input
                      type="range"
                      min={cat.minVal}
                      max={cat.maxVal}
                      step={cat.stepVal}
                      bind:value={comp.value}
                      on:input={() => {
                        if (comp.blown) {
                          comp.blown = false;
                          comp.failureReason = undefined;
                          stressConfig.repairGraceUntil = simTime + 0.08;
                        }
                        components = [...components];
                      }}
                    />
                  {/if}
                </div>
              {/if}

              {#if cat.param2Label && comp.param2 !== undefined}
                <div class="slider-wrap secondary-row">
                  <span class="param2-label">
                    {cat.param2Label}: {comp.param2}{cat.param2Label ===
                      "DUTY" || cat.param2Label === "WIPER"
                      ? "%"
                      : "Hz"}
                  </span>
                  <input
                    type="range"
                    min={cat.minParam2}
                    max={cat.maxParam2}
                    step={cat.stepParam2}
                    bind:value={comp.param2}
                    on:input={() => (components = [...components])}
                  />
                </div>
              {/if}
            </div>
          </div>
        {/each}
      </div>
      {/if}
    </aside>
    {:else}
      <button
        class="sidebar-expand-tab"
        title="Show sidebar"
        aria-label="Show sidebar"
        on:click={() => (sidebarCollapsed = false)}
      >
        ›
      </button>
    {/if}

    <!-- RIGHT STAGE: 2D Canvas + Interactive Guided Tutorial Dock + Collapsible 3D Drawer -->
    <section class="canvas-stage">
      {#if !full3D}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="pane-2d"
          on:dragover|preventDefault
          on:drop|preventDefault={(e) => {
            const type = e.dataTransfer?.getData("text/plain") as ComponentType;
            if (type) {
              const g = clientToGrid(e.clientX, e.clientY);
              addComponent(type, undefined, g);
            }
          }}
        >
          <!-- Minimal 2-Corner Floating Canvas Toolbar -->
          <div class="canvas-top-bar">
            <div class="canvas-top-pills">
              <div class="seg-group" role="group" aria-label="View style">
                <button
                  class="seg-btn"
                  class:active={!physicalDrawingMode}
                  on:click={() => (physicalDrawingMode = false)}
                >
                  Schematic
                </button>
                <button
                  class="seg-btn"
                  class:active={physicalDrawingMode}
                  on:click={() => (physicalDrawingMode = true)}
                >
                  Parts
                </button>
              </div>
              {#if physicalDrawingMode}
                <button
                  class="mini-pill"
                  class:active={chipXray}
                  title="Show internal silicon die cutaway inside chips & transistors"
                  on:click={() => {
                    chipXray = !chipXray;
                    showToast(
                      chipXray
                        ? "X-Ray on: showing internal silicon dies"
                        : "X-Ray off: showing outer packages",
                    );
                  }}
                >
                  {chipXray ? "X-Ray: On" : "X-Ray: Off"}
                </button>
              {/if}
            </div>

            {#if !show3DDrawer}
              <button
                class="open-3d-tab"
                on:click={() => { show3DDrawer = true; fitView(); }}
              >
                3D Board
              </button>
            {/if}
          </div>

          {#if selectedComp}
            {@const selCat = getCatalogItem(selectedComp.type)}
            <div class="selected-dock">
              <span class="sel-title">{selectedComp.label}</span>
              {#if selCat.maxVal > selCat.minVal && selectedComp.type !== "SW" && selectedComp.type !== "LOGIC_IN" && selectedComp.type !== "SEG7"}
                <span class="sel-val">{formatSI(selectedComp.value, selCat.shortUnit || " ")}</span>
                <input
                  class="sel-slider"
                  type="range"
                  min={selCat.logScale ? 0 : selCat.minVal}
                  max={selCat.logScale ? 100 : selCat.maxVal}
                  step={selCat.logScale ? 1 : selCat.stepVal}
                  value={toSliderVal(selectedComp, selCat)}
                  on:input={(e) => {
                    const raw = parseFloat(e.currentTarget.value);
                    selectedComp.value = fromSliderVal(raw, selCat);
                    if (selectedComp.blown) {
                      selectedComp.blown = false;
                      selectedComp.failureReason = undefined;
                      stressConfig.repairGraceUntil = simTime + 0.05;
                    }
                    components = [...components];
                  }}
                  aria-label="Component value"
                />
              {/if}
              {#if selCat.param2Label && selectedComp.param2 !== undefined}
                <span class="sel-val">{selCat.param2Label === "WIPER" ? "Turn" : selCat.param2Label === "DUTY" ? "Duty" : "Hz"} {selectedComp.param2}</span>
                <input class="sel-slider" type="range" min={selCat.minParam2} max={selCat.maxParam2} step={selCat.stepParam2} bind:value={selectedComp.param2} on:input={() => (components = [...components])} aria-label="Second setting" />
              {/if}
              {#if selectedComp.blown}
                <button
                  class="sel-btn fix-pill-btn"
                  on:click={() => repairComponent(selectedComp.id)}
                >
                  Fix
                </button>
              {/if}
              <button
                class="sel-btn"
                on:click={() => autoWireComponent(selectedComp.id)}
              >
                Auto-Wire
              </button>
              <button
                class="sel-btn"
                on:click={() => rotateComponent(selectedComp.id)}
              >
                Rotate
              </button>
              {#if selectedComp.type === "LED" || selectedComp.type === "DIODE" || selectedComp.type === "ZENER" || selectedComp.type === "VDC" || selectedComp.type === "BUZZER" || EXTRA[selectedComp.type]?.item.pins.some((p) => p.id === "K" || p.id === "POS")}
                <button
                  class="sel-btn"
                  on:click={() => flipPolarity(selectedComp.id)}
                >
                  Flip +/−
                </button>
              {/if}
              <button
                class="sel-btn danger-text"
                title="Delete component"
                on:click={() => deleteComponent(selectedComp.id)}
              >
                ✕
              </button>
            </div>
          {/if}

          <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
          <svg
            bind:this={svgEl}
            class="schematic-svg"
            role="application"
            on:pointerdown={onCanvasPointerDown}
            on:pointermove={onCanvasPointerMove}
            on:pointerup={onCanvasPointerUp}
            on:wheel={onCanvasWheel}
          >
            <defs>
              <pattern
                id="desmos-grid"
                width={GRID}
                height={GRID}
                patternUnits="userSpaceOnUse"
              >
                <circle cx="0" cy="0" r="1.25" fill="#CBD2D9" />
              </pattern>
              <pattern
                id="desmos-grid-major"
                width={GRID * 5}
                height={GRID * 5}
                patternUnits="userSpaceOnUse"
              >
                <rect
                  width={GRID * 5}
                  height={GRID * 5}
                  fill="url(#desmos-grid)"
                />
                <path
                  d={`M ${GRID * 5} 0 L 0 0 0 ${GRID * 5}`}
                  fill="none"
                  stroke="#E4E7EB"
                  stroke-width="1"
                />
              </pattern>
            </defs>

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              <rect
                x={(-pan.x - 4000) / zoom}
                y={(-pan.y - 4000) / zoom}
                width={12000 / zoom}
                height={12000 / zoom}
                fill="url(#desmos-grid-major)"
              />

              {#each wires as w (w.id)}
                {@const pts = routes.get(w.id)}
                {#if pts}
                  {@const dots = getElectronDots(pts, w.current, animPhase)}
                  {@const d = pathD(pts, GRID)}
                  <!-- svelte-ignore a11y-click-events-have-key-events -->
                  <!-- svelte-ignore a11y-no-static-element-interactions -->
                  <path
                    {d}
                    stroke="transparent"
                    stroke-width="14"
                    fill="none"
                    class="wire-hit"
                    on:click|stopPropagation={() => deleteWire(w.id)}
                    on:mouseenter={(e) =>
                      setHover(
                        e,
                        "Wire",
                        "Click to disconnect this wire.",
                        `${formatElec(w.voltage, "V")}  ·  ${formatElec(w.current, "A")}`,
                      )}
                    on:mousemove={moveHover}
                    on:mouseleave={clearHover}
                  />
                  <path
                    {d}
                    stroke={wireColor(w.voltage)}
                    stroke-width="2.6"
                    stroke-linejoin="round"
                    fill="none"
                    pointer-events="none"
                  />
                  {#if showElectrons}
                    {#each dots as dot}
                      <circle
                        cx={dot.x}
                        cy={dot.y}
                        r="3.2"
                        fill="#F59E0B"
                        stroke="#1F2328"
                        stroke-width="0.9"
                        pointer-events="none"
                      />
                    {/each}
                  {/if}
                {/if}
              {/each}

              {#if wiringFrom}
                {@const fromComp = components.find(
                  (c) => c.id === wiringFrom?.compId,
                )}
                {@const fromPin = fromComp
                  ? getComponentPins(fromComp, customChips).find(
                      (p) => p.id === wiringFrom?.pinId,
                    )
                  : null}
                {#if fromComp && fromPin}
                  {@const pStart = getPinWorldPos(fromComp, fromPin)}
                  {@const sx = pStart.x * GRID}
                  {@const sy = pStart.y * GRID}
                  {@const ex = mouseGridPos.x * GRID}
                  {@const ey = mouseGridPos.y * GRID}
                  <path
                    d={`M ${sx} ${sy} L ${ex} ${sy} L ${ex} ${ey}`}
                    stroke="#FA7E19"
                    stroke-width="2.8"
                    stroke-dasharray="5 4"
                    fill="none"
                    pointer-events="none"
                  />
                {/if}
              {/if}

              {#each hintRings as h}<circle cx={h.x} cy={h.y} r={h.r} class="hint-ring" pointer-events="none" />{/each}

              {#each components as comp (comp.id)}
                {@const cat = getCatalogItem(comp.type)}
                {@const pins = getComponentPins(comp, customChips)}
                {@const cx = comp.x * GRID}
                {@const cy = comp.y * GRID}
                {@const isSelected = selectedCompId === comp.id}
                {@const beside = standsUp(comp, pins)}
                {@const isReverseBiasedLed =
                  comp.type === "LED" &&
                  (comp.pinVoltages.A ?? 0) - (comp.pinVoltages.K ?? 0) < -0.4}

                <!-- svelte-ignore a11y-no-static-element-interactions -->
                <g
                  transform={`translate(${cx}, ${cy})`}
                  class="comp-group"
                  on:pointerdown={(e) => onComponentPointerDown(e, comp)}
                  on:mouseenter={(e) => setCompHover(e, comp)}
                  on:mousemove={moveHover}
                  on:mouseleave={clearHover}
                >
                  {#if comp.blown}
                    <circle
                      cx="0"
                      cy="0"
                      r="38"
                      fill="#FEE2E2"
                      stroke="#C74440"
                      stroke-width="2.5"
                      stroke-dasharray="4 3"
                    />
                  {:else if (comp.stressRatio ?? 0) > 0.75}
                    <circle
                      cx="0"
                      cy="0"
                      r="36"
                      fill="#FEF3C7"
                      stroke="#FA7E19"
                      stroke-width="2"
                    />
                  {/if}

                  <g transform={`rotate(${comp.rotation})`}>
                    {#if EXTRA[comp.type]}
                      {@const ex = extentOf(pins)}
                      {#if isSelected}<rect x={ex.l - 6} y={ex.t - 6} width={ex.r - ex.l + 12} height={ex.b - ex.t + 12} fill="none" stroke={comp.color} stroke-width="2" stroke-dasharray="5 4" rx="8" />{/if}
                      <rect x={ex.l + 8} y={ex.t + 4} width={ex.r - ex.l - 16} height={ex.b - ex.t - 8} fill="transparent" />
                      {@html extraSvg(comp.type, comp)}
                    {:else if isSelected}
                      <rect
                        x={comp.type === "ARDUINO"
                          ? -105
                          : comp.type === "IC555" ||
                              comp.type === "CUSTOM_IC" ||
                              comp.type === "FPGA" ||
                              comp.type === "SEG7"
                            ? -78
                            : -50}
                        y={comp.type === "ARDUINO"
                          ? -68
                          : comp.type === "IC555" ||
                              comp.type === "CUSTOM_IC" ||
                              comp.type === "FPGA" ||
                              comp.type === "SEG7"
                            ? -64
                            : -38}
                        width={comp.type === "ARDUINO"
                          ? 210
                          : comp.type === "IC555" ||
                              comp.type === "CUSTOM_IC" ||
                              comp.type === "FPGA" ||
                              comp.type === "SEG7"
                            ? 156
                            : 100}
                        height={comp.type === "ARDUINO"
                          ? 136
                          : comp.type === "IC555" ||
                              comp.type === "CUSTOM_IC" ||
                              comp.type === "FPGA" ||
                              comp.type === "SEG7"
                            ? 128
                            : 76}
                        fill="none"
                        stroke={comp.color}
                        stroke-width="2"
                        stroke-dasharray="5 4"
                        rx="8"
                      />
                    {/if}

                    {#if comp.type === "R"}
                      <rect
                        x="-44"
                        y="-16"
                        width="88"
                        height="32"
                        fill="transparent"
                      />
                      {#if physicalDrawingMode}
                        {@const bands = getResistorColorBands(comp.value)}
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#8C959F"
                          stroke-width="3"
                        />
                        <rect
                          x="-30"
                          y="-12"
                          width="60"
                          height="24"
                          rx="8"
                          fill="#E6C280"
                          stroke="#1F2328"
                          stroke-width="2.2"
                        />
                        <rect
                          x="-18"
                          y="-12"
                          width="5"
                          height="24"
                          fill={bands[0]}
                        />
                        <rect
                          x="-7"
                          y="-12"
                          width="5"
                          height="24"
                          fill={bands[1]}
                        />
                        <rect
                          x="4"
                          y="-12"
                          width="5"
                          height="24"
                          fill={bands[2]}
                        />
                        <rect
                          x="16"
                          y="-12"
                          width="4"
                          height="24"
                          fill={bands[3]}
                        />
                      {:else}
                        <path
                          d={`M-${GRID * 2} 0 H-30 L-24 -12 L-15 12 L-5 -12 L5 12 L15 -12 L24 12 L30 0 H${GRID * 2}`}
                          stroke="#1F2328"
                          stroke-width="2.5"
                          stroke-linejoin="round"
                          fill="none"
                        />
                      {/if}
                    {:else if comp.type === "C"}
                      <rect
                        x="-44"
                        y="-20"
                        width="88"
                        height="40"
                        fill="transparent"
                      />
                      {#if physicalDrawingMode}
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2="-16"
                          y2="0"
                          stroke="#8C959F"
                          stroke-width="3"
                        />
                        <line
                          x1="16"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#8C959F"
                          stroke-width="3"
                        />
                        <rect
                          x="-18"
                          y="-18"
                          width="36"
                          height="36"
                          rx="6"
                          fill="#1E3A8A"
                          stroke="#1F2328"
                          stroke-width="2.2"
                        />
                        <rect
                          x="8"
                          y="-18"
                          width="6"
                          height="36"
                          fill="#D8DEE4"
                        />
                        <circle
                          cx="-3"
                          cy="0"
                          r="8"
                          fill="#D1D5DB"
                          stroke="#1F2328"
                          stroke-width="1.4"
                        />
                      {:else}
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2="-7"
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                        <line
                          x1="-7"
                          y1="-18"
                          x2="-7"
                          y2="18"
                          stroke="#1F2328"
                          stroke-width="3.2"
                        />
                        <line
                          x1="7"
                          y1="-18"
                          x2="7"
                          y2="18"
                          stroke="#1F2328"
                          stroke-width="3.2"
                        />
                        <line
                          x1="7"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                      {/if}
                    {:else if comp.type === "L"}
                      <rect
                        x="-44"
                        y="-18"
                        width="88"
                        height="36"
                        fill="transparent"
                      />
                      <path
                        d={`M-${GRID * 2} 0 H-32 C-32 -16 -16 -16 -16 0 C-16 -16 0 -16 0 0 C0 -16 16 -16 16 0 C16 -16 32 -16 32 0 H${GRID * 2}`}
                        stroke={physicalDrawingMode ? "#B45309" : "#1F2328"}
                        stroke-width="2.8"
                        fill="none"
                      />
                    {:else if comp.type === "SW"}
                      <rect
                        x="-44"
                        y="-18"
                        width="88"
                        height="36"
                        fill="transparent"
                      />
                      <line
                        x1={-GRID * 2}
                        y1="0"
                        x2="-18"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="18"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <circle
                        cx="-18"
                        cy="0"
                        r="4"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.2"
                      />
                      <circle
                        cx="18"
                        cy="0"
                        r="4"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.2"
                      />
                      {#if comp.switchClosed}
                        <line
                          x1="-14"
                          y1="0"
                          x2="15"
                          y2="0"
                          stroke="#388C46"
                          stroke-width="3"
                        />
                      {:else}
                        <line
                          x1="-14"
                          y1="-2"
                          x2="14"
                          y2="-16"
                          stroke="#C74440"
                          stroke-width="3"
                        />
                      {/if}
                    {:else if comp.type === "VDC"}
                      <line
                        x1="0"
                        y1={-GRID * 2}
                        x2="0"
                        y2="-22"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="0"
                        y1="22"
                        x2="0"
                        y2={GRID * 2}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <circle
                        cx="0"
                        cy="0"
                        r="22"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="-6"
                        y1="-8"
                        x2="6"
                        y2="-8"
                        stroke="#C74440"
                        stroke-width="2.4"
                      />
                      <line
                        x1="0"
                        y1="-14"
                        x2="0"
                        y2="-2"
                        stroke="#C74440"
                        stroke-width="2.4"
                      />
                      <line
                        x1="-6"
                        y1="10"
                        x2="6"
                        y2="10"
                        stroke="#2D70B3"
                        stroke-width="2.4"
                      />
                    {:else if comp.type === "VAC"}
                      <line
                        x1="0"
                        y1={-GRID * 2}
                        x2="0"
                        y2="-22"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="0"
                        y1="22"
                        x2="0"
                        y2={GRID * 2}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <circle
                        cx="0"
                        cy="0"
                        r="22"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <path
                        d="M-12 0 C-7 -11 -2 -11 0 0 C2 11 7 11 12 0"
                        stroke="#2D70B3"
                        stroke-width="2.5"
                        fill="none"
                      />
                    {:else if comp.type === "GND"}
                      <line
                        x1="0"
                        y1={-GRID}
                        x2="0"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="-18"
                        y1="0"
                        x2="18"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.8"
                      />
                      <line
                        x1="-11"
                        y1="7"
                        x2="11"
                        y2="7"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="-5"
                        y1="14"
                        x2="5"
                        y2="14"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                    {:else if comp.type === "DIODE" || comp.type === "LED" || comp.type === "ZENER"}
                      {@const isLit =
                        !comp.blown &&
                        comp.type === "LED" &&
                        comp.branchCurrent > 0.0008}
                      <rect
                        x="-44"
                        y="-24"
                        width="88"
                        height="48"
                        fill="transparent"
                      />
                      {#if isLit}
                        <circle
                          cx="0"
                          cy="-2"
                          r={Math.min(36, 22 + comp.branchCurrent * 500)}
                          fill="#FEE2E2"
                          stroke="#EF4444"
                          stroke-width="1.8"
                        />
                      {/if}
                      {#if physicalDrawingMode && comp.type === "LED"}
                        <!-- Side-Profile 5mm LED Bulb Drawing with Anode (+) and Cathode (−) Leads (No bullseye towards screen!) -->
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2="-12"
                          y2="0"
                          stroke="#8C959F"
                          stroke-width="3"
                        />
                        <line
                          x1="12"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#8C959F"
                          stroke-width="3"
                        />
                        <path
                          d="M-14 8 V-8 A14 14 0 0 1 14 -8 V8 Z"
                          fill={isLit ? "#EF4444" : "#FCA5A5"}
                          stroke="#1F2328"
                          stroke-width="2.2"
                        />
                        <rect
                          x="-16"
                          y="6"
                          width="32"
                          height="5"
                          rx="1.5"
                          fill={isLit ? "#DC2626" : "#EF4444"}
                          stroke="#1F2328"
                          stroke-width="1.8"
                        />
                      {:else}
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2="-14"
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                        <line
                          x1="14"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                        <polygon
                          points="-14,-14 -14,14 14,0"
                          fill={isLit
                            ? "#EF4444"
                            : comp.type === "ZENER"
                              ? "#FEF3C7"
                              : "#FFFFFF"}
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                        {#if comp.type === "ZENER"}
                          <path
                            d="M8 -15 H14 V15 H20"
                            fill="none"
                            stroke="#1F2328"
                            stroke-width="3"
                          />
                        {:else}
                          <line
                            x1="14"
                            y1="-15"
                            x2="14"
                            y2="15"
                            stroke="#1F2328"
                            stroke-width="3"
                          />
                        {/if}
                        {#if comp.type === "LED"}
                          <path
                            d="M-2 -17 L7 -26 M3 -26 H7 V-22"
                            stroke="#C74440"
                            stroke-width="2"
                            fill="none"
                          />
                          <path
                            d="M6 -14 L15 -23 M11 -23 H15 V-19"
                            stroke="#C74440"
                            stroke-width="2"
                            fill="none"
                          />
                        {/if}
                      {/if}
                      <!-- Clear Beginner + and − Polarity Markers on LED / Diode Pins -->
                      <text
                        x="-34"
                        y="-10"
                        text-anchor="middle"
                        font-size="16"
                        font-weight="700"
                        fill="#C74440"
                      >
                        +
                      </text>
                      <text
                        x="34"
                        y="-10"
                        text-anchor="middle"
                        font-size="16"
                        font-weight="700"
                        fill="#2D70B3"
                      >
                        −
                      </text>
                    {:else if comp.type === "POT"}
                      <line
                        x1={-GRID * 2}
                        y1={-GRID}
                        x2="-18"
                        y2={-GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={GRID}
                        x2="-18"
                        y2={GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="18"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <rect
                        x="-18"
                        y="-30"
                        width="36"
                        height="60"
                        rx="6"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <path
                        d="M0 -22 L-8 -14 L8 -6 L-8 2 L8 10 L-8 18 L0 22"
                        fill="none"
                        stroke="#1F2328"
                        stroke-width="2.3"
                      />
                      <line
                        x1="18"
                        y1="0"
                        x2="6"
                        y2="0"
                        stroke="#FA7E19"
                        stroke-width="2.6"
                      />
                      <polygon points="4,0 11,-5 11,5" fill="#FA7E19" />
                    {:else if comp.type === "FUSE"}
                      <line
                        x1={-GRID * 2}
                        y1="0"
                        x2="-22"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="22"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <rect
                        x="-22"
                        y="-12"
                        width="44"
                        height="24"
                        rx="4"
                        fill={comp.blown ? "#FEE2E2" : "#E0F2FE"}
                        stroke="#1F2328"
                        stroke-width="2.4"
                      />
                      {#if !comp.blown}
                        <path
                          d="M-16 0 C-8 -10 0 -10 0 0 C0 10 8 10 16 0"
                          fill="none"
                          stroke="#C74440"
                          stroke-width="2.4"
                        />
                      {:else}
                        <line
                          x1="-16"
                          y1="0"
                          x2="-5"
                          y2="-4"
                          stroke="#C74440"
                          stroke-width="2.4"
                        />
                        <line
                          x1="5"
                          y1="4"
                          x2="16"
                          y2="0"
                          stroke="#C74440"
                          stroke-width="2.4"
                        />
                      {/if}
                    {:else if comp.type === "BUZZER"}
                      {@const isBuzzing =
                        !comp.blown && (comp.state?.buzzing ?? 0) > 0}
                      <line
                        x1={-GRID * 2}
                        y1="0"
                        x2="-22"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="22"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <circle
                        cx="0"
                        cy="0"
                        r="22"
                        fill={isBuzzing ? "#FEF3C7" : "#24292F"}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <circle
                        cx="0"
                        cy="0"
                        r="7"
                        fill={isBuzzing ? "#FA7E19" : "#57606A"}
                      />
                      {#if isBuzzing}
                        <path
                          d="M-14 -26 Q0 -34 14 -26"
                          fill="none"
                          stroke="#FA7E19"
                          stroke-width="2.4"
                        />
                        <path
                          d="M-20 -32 Q0 -42 20 -32"
                          fill="none"
                          stroke="#FA7E19"
                          stroke-width="2"
                        />
                      {/if}
                    {:else if comp.type === "NPN" || comp.type === "PNP"}
                      {#if physicalDrawingMode}
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2="-14"
                          y2="0"
                          stroke="#8C959F"
                          stroke-width="3"
                        />
                        <path
                          d={`M0 -14 L${GRID} -26 V-${GRID * 2}`}
                          stroke="#8C959F"
                          stroke-width="3"
                          fill="none"
                        />
                        <path
                          d={`M0 14 L${GRID} 26 V${GRID * 2}`}
                          stroke="#8C959F"
                          stroke-width="3"
                          fill="none"
                        />
                        <path
                          d="M-16 -20 H4 A18 20 0 0 1 4 20 H-16 Z"
                          fill="#24292F"
                          stroke="#1F2328"
                          stroke-width="2.4"
                        />
                        {#if chipXray}
                          <rect
                            x="-8"
                            y="-8"
                            width="14"
                            height="16"
                            rx="2"
                            fill="#F59E0B"
                            stroke="#FFFFFF"
                            stroke-width="1.2"
                          />
                        {/if}
                      {:else}
                        <circle
                          cx="2"
                          cy="0"
                          r="25"
                          fill="#FFFFFF"
                          stroke="#1F2328"
                          stroke-width="2.3"
                        />
                        <line
                          x1={-GRID * 2}
                          y1="0"
                          x2="-8"
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                        <line
                          x1="-8"
                          y1="-15"
                          x2="-8"
                          y2="15"
                          stroke="#1F2328"
                          stroke-width="3.4"
                        />
                        <path
                          d={`M-8 -7 L${GRID} -26 V-${GRID * 2}`}
                          stroke="#1F2328"
                          stroke-width="2.5"
                          fill="none"
                        />
                        <path
                          d={`M-8 7 L${GRID} 26 V${GRID * 2}`}
                          stroke="#1F2328"
                          stroke-width="2.5"
                          fill="none"
                        />
                        {#if comp.type === "NPN"}
                          <polygon points="21,23 11,22 16,14" fill="#1F2328" />
                        {:else}
                          <polygon points="-3,-9 7,-10 2,-18" fill="#1F2328" />
                        {/if}
                      {/if}
                      <text
                        x="-36"
                        y="-8"
                        font-size="15"
                        font-weight="700"
                        fill="#57606A"
                      >
                        B
                      </text>
                      <text
                        x="14"
                        y="-34"
                        font-size="15"
                        font-weight="700"
                        fill="#57606A"
                      >
                        {comp.type === "NPN" ? "C" : "E"}
                      </text>
                      <text
                        x="14"
                        y="44"
                        font-size="15"
                        font-weight="700"
                        fill="#57606A"
                      >
                        {comp.type === "NPN" ? "E" : "C"}
                      </text>
                    {:else if comp.type === "NMOS"}
                      <circle
                        cx="2"
                        cy="0"
                        r="25"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.3"
                      />
                      <line
                        x1={-GRID * 2}
                        y1="0"
                        x2="-10"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="-10"
                        y1="-14"
                        x2="-10"
                        y2="14"
                        stroke="#1F2328"
                        stroke-width="2.6"
                      />
                      <line
                        x1="-3"
                        y1="-16"
                        x2="-3"
                        y2="16"
                        stroke="#1F2328"
                        stroke-width="2.6"
                      />
                      <path
                        d={`M-3 -11 H${GRID} V-${GRID * 2}`}
                        stroke="#1F2328"
                        stroke-width="2.5"
                        fill="none"
                      />
                      <path
                        d={`M-3 11 H${GRID} V${GRID * 2}`}
                        stroke="#1F2328"
                        stroke-width="2.5"
                        fill="none"
                      />
                    {:else if comp.type === "OPAMP"}
                      <polygon
                        points="-30,-32 -30,32 32,0"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={-GRID}
                        x2="-30"
                        y2={-GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={GRID}
                        x2="-30"
                        y2={GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="32"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <text
                        x="-23"
                        y="-12"
                        font-size="16"
                        font-weight="700"
                        fill="#1F2328"
                      >
                        +
                      </text>
                      <text
                        x="-23"
                        y="22"
                        font-size="16"
                        font-weight="700"
                        fill="#1F2328"
                      >
                        −
                      </text>
                    {:else if comp.type === "LOGIC_IN"}
                      <rect
                        x="-32"
                        y="-22"
                        width="64"
                        height="44"
                        rx="8"
                        fill={comp.switchClosed ? "#2D70B3" : "#FFFFFF"}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="32"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <text
                        x="0"
                        y="6"
                        text-anchor="middle"
                        font-size="18"
                        font-weight="700"
                        fill={comp.switchClosed ? "#FFFFFF" : "#1F2328"}
                      >
                        {comp.switchClosed ? "1" : "0"}
                      </text>
                    {:else if comp.type === "CLK"}
                      <rect
                        x="-32"
                        y="-22"
                        width="64"
                        height="44"
                        rx="8"
                        fill={comp.state?.clkHigh ? "#FFE8D6" : "#FFFFFF"}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="32"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <path
                        d="M-18 6 H-10 V-6 H0 V6 H10 V-6 H18"
                        stroke="#FA7E19"
                        stroke-width="2.5"
                        fill="none"
                      />
                    {:else if comp.type === "AND" || comp.type === "NAND"}
                      <path
                        d="M-28 -32 H0 A32 32 0 0 1 0 32 H-28 Z"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={-GRID}
                        x2="-28"
                        y2={-GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={GRID}
                        x2="-28"
                        y2={GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      {#if comp.type === "NAND"}
                        <circle
                          cx="36"
                          cy="0"
                          r="5"
                          fill="#FFFFFF"
                          stroke="#1F2328"
                          stroke-width="2.3"
                        />
                        <line
                          x1="41"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                      {:else}
                        <line
                          x1="32"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                      {/if}
                      <text
                        x="-4"
                        y="5"
                        text-anchor="middle"
                        font-size="15"
                        font-weight="700"
                        fill="#1F2328"
                      >
                        {comp.type}
                      </text>
                    {:else if comp.type === "OR" || comp.type === "NOR" || comp.type === "XOR"}
                      <path
                        d="M-30 -32 H-6 Q22 -30 34 0 Q22 30 -6 32 H-30 Q-16 0 -30 -32 Z"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      {#if comp.type === "XOR"}
                        <path
                          d="M-37 -32 Q-23 0 -37 32"
                          fill="none"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                      {/if}
                      <line
                        x1={-GRID * 2}
                        y1={-GRID}
                        x2="-24"
                        y2={-GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={GRID}
                        x2="-24"
                        y2={GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      {#if comp.type === "NOR"}
                        <circle
                          cx="39"
                          cy="0"
                          r="5"
                          fill="#FFFFFF"
                          stroke="#1F2328"
                          stroke-width="2.3"
                        />
                        <line
                          x1="44"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                      {:else}
                        <line
                          x1="34"
                          y1="0"
                          x2={GRID * 2}
                          y2="0"
                          stroke="#1F2328"
                          stroke-width="2.5"
                        />
                      {/if}
                      <text
                        x="0"
                        y="5"
                        text-anchor="middle"
                        font-size="15"
                        font-weight="700"
                        fill="#1F2328"
                      >
                        {comp.type}
                      </text>
                    {:else if comp.type === "NOT"}
                      <polygon
                        points="-26,-26 -26,26 24,0"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <circle
                        cx="29"
                        cy="0"
                        r="5"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.3"
                      />
                      <line
                        x1={-GRID * 2}
                        y1="0"
                        x2="-26"
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="34"
                        y1="0"
                        x2={GRID * 2}
                        y2="0"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                    {:else if comp.type === "DFF" || comp.type === "SR_LATCH"}
                      <rect
                        x="-36"
                        y="-40"
                        width="72"
                        height="80"
                        rx="6"
                        fill="#FFFFFF"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={-GRID}
                        x2="-36"
                        y2={-GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1={-GRID * 2}
                        y1={GRID}
                        x2="-36"
                        y2={GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="36"
                        y1={-GRID}
                        x2={GRID * 2}
                        y2={-GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <line
                        x1="36"
                        y1={GRID}
                        x2={GRID * 2}
                        y2={GRID}
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      {#if comp.type === "DFF"}
                        <path
                          d="M-36 20 L-26 28 L-36 36"
                          fill="none"
                          stroke="#1F2328"
                          stroke-width="2"
                        />
                      {/if}
                      <text
                        x="-22"
                        y={-GRID + 5}
                        font-size="15"
                        font-weight="700"
                        fill="#1F2328"
                      >
                        {comp.type === "SR_LATCH" ? "S" : "D"}
                      </text>
                      {#if comp.type === "SR_LATCH"}
                        <text
                          x="-22"
                          y={GRID + 5}
                          font-size="15"
                          font-weight="700"
                          fill="#1F2328"
                        >
                          R
                        </text>
                      {/if}
                      <text
                        x="20"
                        y={-GRID + 5}
                        text-anchor="end"
                        font-size="15"
                        font-weight="700"
                        fill="#1F2328"
                      >
                        Q
                      </text>
                      <text
                        x="24"
                        y={GRID + 5}
                        text-anchor="end"
                        font-size="15"
                        font-weight="700"
                        fill="#57606A"
                      >
                        ~Q
                      </text>
                    {:else if comp.type === "COUNTER4" || comp.type === "SHIFT4"}
                      <rect
                        x="-58"
                        y="-66"
                        width="116"
                        height="132"
                        rx="7"
                        fill="#24292F"
                        stroke="#008184"
                        stroke-width="2.6"
                      />
                      <text
                        x="0"
                        y="-6"
                        text-anchor="middle"
                        font-size="15.5"
                        font-weight="700"
                        fill="#FFD8BE"
                      >
                        {comp.type === "COUNTER4" ? "4B COUNTER" : "SHIFT REG"}
                      </text>
                      <text
                        x="0"
                        y="18"
                        text-anchor="middle"
                        font-size="16"
                        font-weight="700"
                        fill="#56D364"
                      >
                        {(comp.state?.cnt ?? 0).toString(2).padStart(4, "0")} ({comp
                          .state?.cnt ?? 0})
                      </text>
                    {:else if comp.type === "SEG7"}
                      {@const segs =
                        SEG7_TABLE[comp.state?.hexVal ?? 0] ?? SEG7_TABLE[0]}
                      <rect
                        x="-54"
                        y="-68"
                        width="108"
                        height="136"
                        rx="8"
                        fill="#1F2328"
                        stroke="#57606A"
                        stroke-width="2.5"
                      />
                      <rect
                        x="-18"
                        y="-46"
                        width="36"
                        height="7"
                        rx="3"
                        fill={segs[0] ? "#EF4444" : "#32383F"}
                      />
                      <rect
                        x="18"
                        y="-40"
                        width="7"
                        height="36"
                        rx="3"
                        fill={segs[1] ? "#EF4444" : "#32383F"}
                      />
                      <rect
                        x="18"
                        y="4"
                        width="7"
                        height="36"
                        rx="3"
                        fill={segs[2] ? "#EF4444" : "#32383F"}
                      />
                      <rect
                        x="-18"
                        y="39"
                        width="36"
                        height="7"
                        rx="3"
                        fill={segs[3] ? "#EF4444" : "#32383F"}
                      />
                      <rect
                        x="-25"
                        y="4"
                        width="7"
                        height="36"
                        rx="3"
                        fill={segs[4] ? "#EF4444" : "#32383F"}
                      />
                      <rect
                        x="-25"
                        y="-40"
                        width="7"
                        height="36"
                        rx="3"
                        fill={segs[5] ? "#EF4444" : "#32383F"}
                      />
                      <rect
                        x="-18"
                        y="-3.5"
                        width="36"
                        height="7"
                        rx="3"
                        fill={segs[6] ? "#EF4444" : "#32383F"}
                      />
                    {:else if comp.type === "FPGA"}
                      <rect
                        x="-64"
                        y="-68"
                        width="128"
                        height="136"
                        rx="8"
                        fill="#24292F"
                        stroke="#6042A6"
                        stroke-width="3"
                      />
                      {#if chipXray}
                        <rect
                          x="-32"
                          y="-36"
                          width="64"
                          height="72"
                          rx="4"
                          fill="#181326"
                          stroke="#A371F7"
                          stroke-width="1.5"
                        />
                        {#each [0, 1, 2, 3] as r}
                          {#each [0, 1, 2, 3] as c}
                            {@const idx = r * 4 + c}
                            {@const bitOn =
                              (((comp.fpgaLutY0 ?? 0) >> idx) & 1) === 1}
                            {@const isCur = (comp.state?.lutAddr ?? 0) === idx}
                            <rect
                              x={-26 + c * 14}
                              y={-30 + r * 14}
                              width="10"
                              height="10"
                              rx="1.5"
                              fill={isCur
                                ? "#56D364"
                                : bitOn
                                  ? "#2D70B3"
                                  : "#32383F"}
                            />
                          {/each}
                        {/each}
                      {/if}
                      <text
                        x="0"
                        y={chipXray ? 54 : -10}
                        text-anchor="middle"
                        font-size="15.5"
                        font-weight="700"
                        fill="#FFD8BE"
                      >
                        {comp.fpgaProfile ?? "LUT4"}
                      </text>
                    {:else if comp.type === "IC555"}
                      <rect
                        x="-62"
                        y="-64"
                        width="124"
                        height="128"
                        rx="6"
                        fill="#24292F"
                        stroke="#1F2328"
                        stroke-width="2.5"
                      />
                      <path d="M-12 -64 A12 12 0 0 0 12 -64" fill="#F8F9FA" />
                      {#if chipXray}
                        <rect
                          x="-32"
                          y="-36"
                          width="64"
                          height="72"
                          rx="3"
                          fill="#322314"
                          stroke="#F59E0B"
                          stroke-width="1.6"
                        />
                        <polygon
                          points="-20,-24 -20,-6 -4,-15"
                          fill="none"
                          stroke="#FACC15"
                          stroke-width="1.5"
                        />
                        <polygon
                          points="-20,6 -20,24 -4,15"
                          fill="none"
                          stroke="#FACC15"
                          stroke-width="1.5"
                        />
                        <rect
                          x="2"
                          y="-12"
                          width="22"
                          height="24"
                          fill="none"
                          stroke="#56D364"
                          stroke-width="1.5"
                        />
                      {/if}
                      <text
                        x="0"
                        y={chipXray ? 54 : 5}
                        text-anchor="middle"
                        font-size="16"
                        font-weight="700"
                        fill="#FFD8BE"
                      >
                        NE555
                      </text>
                    {:else if comp.type === "ARDUINO"}
                      <rect
                        x="-96"
                        y="-66"
                        width="192"
                        height="132"
                        rx="8"
                        fill="#008184"
                        stroke="#1F2328"
                        stroke-width="2.6"
                      />
                      <!-- ATmega328P DIP-28 Chip -->
                      <rect
                        x="-48"
                        y="4"
                        width="96"
                        height="44"
                        rx="4"
                        fill="#1F2328"
                        stroke="#57606A"
                        stroke-width="1.5"
                      />
                      {#if chipXray}
                        <rect
                          x="-14"
                          y="9"
                          width="28"
                          height="16"
                          rx="2"
                          fill="#322314"
                          stroke="#F59E0B"
                          stroke-width="1.4"
                        />
                        <line
                          x1="-14"
                          y1="17"
                          x2="-40"
                          y2="17"
                          stroke="#FACC15"
                          stroke-width="1.2"
                        />
                        <line
                          x1="14"
                          y1="17"
                          x2="40"
                          y2="17"
                          stroke="#FACC15"
                          stroke-width="1.2"
                        />
                      {/if}
                      <text
                        x="0"
                        y={chipXray ? 41 : 31}
                        text-anchor="middle"
                        font-size="15"
                        font-weight="700"
                        fill="#FFD8BE"
                      >
                        ATmega328
                      </text>
                      <text
                        x="-6"
                        y="-24"
                        text-anchor="middle"
                        font-size="17"
                        font-weight="700"
                        fill="#FFFFFF"
                      >
                        ARDUINO UNO
                      </text>
                      <circle
                        cx="64"
                        cy="-28"
                        r="6"
                        fill={comp.state?.d13 ? "#FACC15" : "#32383F"}
                        stroke="#1F2328"
                        stroke-width="1.5"
                      />
                    {:else if comp.type === "CUSTOM_IC"}
                      {@const chip = customChips.find(
                        (c) => c.id === comp.customChipId,
                      )}
                      <rect
                        x="-62"
                        y="-54"
                        width="124"
                        height="108"
                        rx="6"
                        fill="#24292F"
                        stroke={chip?.color ?? "#FA7E19"}
                        stroke-width="2.8"
                      />
                      <path d="M-10 -54 A10 10 0 0 0 10 -54" fill="#F8F9FA" />
                      {#if chipXray}
                        <rect
                          x="-30"
                          y="-28"
                          width="60"
                          height="52"
                          rx="3"
                          fill="#2A1E17"
                          stroke={chip?.color ?? "#FA7E19"}
                          stroke-width="1.6"
                        />
                        {#each pins as p}
                          <line
                            x1="0"
                            y1="0"
                            x2={p.dx * GRID * 0.65}
                            y2={p.dy * GRID * 0.65}
                            stroke="#FACC15"
                            stroke-width="1.2"
                            stroke-dasharray="2 2"
                          />
                        {/each}
                        <circle
                          cx="0"
                          cy="-2"
                          r="12"
                          fill="none"
                          stroke="#FACC15"
                          stroke-width="1.5"
                        />
                        <path
                          d="M-8 -2 H8 M0 -10 V6"
                          stroke="#FACC15"
                          stroke-width="1.5"
                        />
                      {/if}
                      <text
                        x="0"
                        y={chipXray ? 42 : 6}
                        text-anchor="middle"
                        font-size="15.5"
                        font-weight="700"
                        fill={chip?.color ?? "#FFD8BE"}
                      >
                        {comp.label}
                      </text>
                    {/if}

                    {#each pins as pin (pin.id)}
                      {@const px = pin.dx * GRID}
                      {@const py = pin.dy * GRID}
                      {@const isWiringThis =
                        wiringFrom?.compId === comp.id &&
                        wiringFrom?.pinId === pin.id}
                      {@const isHoveredTarget =
                        hoveredPin?.compId === comp.id &&
                        hoveredPin?.pinId === pin.id}
                      {@const pVolt = comp.pinVoltages[pin.id] ?? 0}

                      {#if comp.type === "ARDUINO" || comp.type === "IC555" || comp.type === "CUSTOM_IC" || comp.type === "FPGA" || comp.type === "SEG7" || comp.type === "COUNTER4" || comp.type === "SHIFT4"}
                        <rect
                          x={pin.dx < 0 ? px : px - 18}
                          y={py - 4}
                          width="18"
                          height="8"
                          rx="1.5"
                          fill="#D0D7DE"
                          stroke="#1F2328"
                          stroke-width="1.5"
                        />
                        <text
                          x={pin.dx < 0 ? px + 24 : px - 24}
                          y={py + 5}
                          text-anchor={pin.dx < 0 ? "start" : "end"}
                          font-size="15"
                          font-weight="700"
                          fill="#FFFFFF"
                        >
                          {pin.label}
                        </text>
                      {/if}

                      <!-- Invisible Magnetic Snap Hit Area (r=13) + Crisp Visual Pin Pad -->
                      <!-- svelte-ignore a11y-no-static-element-interactions -->
                      <g
                        on:pointerdown={(e) => onPinPointerDown(e, comp, pin)}
                        on:pointerenter={(e) => {
                          hoveredPin = { compId: comp.id, pinId: pin.id };
                          setHover(
                            e,
                            `${comp.label} · PIN [${pin.label}]`,
                            pin.description,
                            `V = ${formatElec(pVolt, "V")} (Click or drag between pins to wire)`,
                          );
                        }}
                        on:pointermove={moveHover}
                        on:pointerleave={() => {
                          if (
                            hoveredPin?.compId === comp.id &&
                            hoveredPin?.pinId === pin.id
                          ) {
                            hoveredPin = null;
                          }
                          clearHover();
                        }}
                      >
                        <circle
                          cx={px}
                          cy={py}
                          r="13"
                          fill="transparent"
                          class="pin-pad"
                        />
                        <circle
                          cx={px}
                          cy={py}
                          r={isWiringThis || isHoveredTarget ? 8 : 5.8}
                          fill={isWiringThis
                            ? "#FA7E19"
                            : isHoveredTarget
                              ? "#388C46"
                              : "#FFFFFF"}
                          stroke="#1F2328"
                          stroke-width="2.2"
                          class="pin-pad"
                        />
                      </g>
                    {/each}
                  </g>

                  <text
                    x={beside ? (EXTRA[comp.type] ? Math.max(8, comp.rotation % 180 === 0 ? extentOf(pins).r : Math.max(-extentOf(pins).t, extentOf(pins).b)) + 8 : 30) : 0}
                    y={beside ? 5 : EXTRA[comp.type]
                      ? (comp.rotation % 180 === 0 ? extentOf(pins).t : extentOf(pins).l) - 8
                      : comp.type === "ARDUINO" ||
                    comp.type === "FPGA" ||
                    comp.type === "SEG7"
                      ? -76
                      : comp.type === "IC555" || comp.type === "CUSTOM_IC"
                        ? -70
                        : -38}
                    text-anchor={beside ? "start" : "middle"}
                    font-size="15.5"
                    font-weight="700"
                    fill={comp.blown
                      ? "#C74440"
                      : comp.failureReason || isReverseBiasedLed
                        ? "#FA7E19"
                        : "#1F2328"}
                    stroke="#F8F9FA"
                    stroke-width="4"
                    paint-order="stroke"
                  >
                    {comp.blown
                      ? `${comp.label} BLOWN`
                      : comp.failureReason
                        ? `${comp.label} OVERLOAD`
                        : isReverseBiasedLed
                          ? `${comp.label} (+/− REVERSED)`
                          : comp.label}
                    {#if !comp.blown && !comp.failureReason && !isReverseBiasedLed && (comp.type === "R" || comp.type === "POT" || comp.type === "FUSE" || comp.type === "ZENER" || comp.type === "C" || comp.type === "L" || comp.type === "VDC" || (EXTRA[comp.type] && cat.maxVal > cat.minVal && !/^LED_|^DIP4$|^AA$/.test(comp.type)))}
                      ({formatSI(comp.value, cat.shortUnit)})
                    {/if}
                    {#if EXTRA[comp.type]?.read && !comp.blown}· {EXTRA[comp.type].read?.(comp)}{/if}
                  </text>
                </g>
              {/each}
            </g>
          </svg>

          {#if components.length === 0}<div class="empty-board"><b>Your board is empty</b><p>Pick a battery, a resistor and an LED from the left. Then drag from one white circle to another to wire them.</p></div>{/if}
          {#if components.length > 0 && !showScope && !repairReport}<Doctor {findings} on:fix={(e) => applyFix(e.detail)} on:show={(e) => showPart(e.detail)} />{/if}

          <!-- Bottom-Left Zoom + View Popover -->
          <div class="bottom-left-dock">
            <div class="zoom-controls">
              <button on:click={() => (zoom = Math.min(2.2, zoom * 1.15))}>
                +
              </button>
              <button
                on:click={() => {
                  fitView();
                }}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button on:click={() => (zoom = Math.max(0.45, zoom * 0.85))}>
                −
              </button>
            </div>

            <div class="view-menu-wrap">
              <button
                class="view-menu-btn"
                class:active={showViewMenu}
                on:click={() => (showViewMenu = !showViewMenu)}
              >
                View
              </button>
              {#if showViewMenu}
                <div class="view-popover">
                  <button
                    class="view-pop-row"
                    class:on={showScope}
                    on:click={() => (showScope = !showScope)}
                  >
                    <span>Scope</span>
                    <span>{showScope ? "On" : "Off"}</span>
                  </button>
                  <button
                    class="view-pop-row"
                    class:on={showBomDrawer}
                    on:click={() => (showBomDrawer = !showBomDrawer)}
                  >
                    <span>Parts List</span>
                    <span>{showBomDrawer ? "On" : "Off"}</span>
                  </button>
                  <button
                    class="view-pop-row"
                    class:on={showElectrons}
                    on:click={() => (showElectrons = !showElectrons)}
                  >
                    <span>Current Flow</span>
                    <span>{showElectrons ? "On" : "Off"}</span>
                  </button>
                  {#if showElectrons}
                    <label class="view-speed-row">
                      <span>Speed {simSpeed.toFixed(1)}x</span>
                      <input
                        type="range"
                        min="0.5"
                        max="1.5"
                        step="0.5"
                        bind:value={simSpeed}
                        aria-label="Current flow speed"
                      />
                    </label>
                  {/if}
                  <div class="menu-divider"></div>
                  <button
                    class="view-pop-row"
                    on:click={() => {
                      if (components.length === 0) return;
                      pushHistory();
                      const cols = Math.max(
                        3,
                        Math.ceil(Math.sqrt(components.length)),
                      );
                      components = components.map((c, idx) => ({
                        ...c,
                        x: 6 + (idx % cols) * 6,
                        y: 6 + Math.floor(idx / cols) * 5,
                      }));
                      showViewMenu = false;
                      showToast(`Tidied ${components.length} components`);
                    }}
                  >
                    <span>Tidy Layout</span>
                  </button>
                  <button
                    class="view-pop-row"
                    on:click={() => {
                      cleanUnconnectedParts();
                      showViewMenu = false;
                    }}
                  >
                    <span>Clean Unwired</span>
                  </button>
                </div>
              {/if}
            </div>
          </div>
        </div>
      {/if}

      <!-- COLLAPSIBLE 3D PCB DRAWER -->
      {#if show3DDrawer}
        <div class="pane-3d">
          {#key current?.id}
            <Board3DView bind:this={view3d} {components} {wires} chips={customChips} selected={selectedCompId} flow={showElectrons && running} on:pick={(e) => { inspected3DCompId = e.detail; if (e.detail) selectedCompId = e.detail; }} />
          {/key}
          <div class="controls-3d">
            <button on:click={() => view3d?.reset()}>Reset view</button>
            <button on:click={() => view3d?.top()}>From above</button>
            <button on:click={() => { full3D = !full3D; if (!full3D) fitView(); }}>{full3D ? "Split view" : "Full screen"}</button>
            <button title="Download the board as an STL file" on:click={() => { downloadTextFile("circuitfab_pcb.stl", exportPcbStl(components, GRID)); showToast("Downloaded 3D board (.stl)"); }}>Download STL</button>
            <button class="close-3d-btn" on:click={() => { show3DDrawer = false; full3D = false; fitView(); }}>Close 3D</button>
          </div>
          <p class="hint-3d">Drag to turn. Scroll to zoom. Right-drag to move. Click a part to inspect it.</p>

          {#if inspected3DCompId}
            {@const c3d = components.find((c) => c.id === inspected3DCompId)}
            {#if c3d}
              {@const cat3d = getCatalogItem(c3d.type)}
              <div class="inspector-3d" on:pointerdown|stopPropagation>
                <div class="insp-top">
                  <strong>{c3d.label} · {cat3d.tooltipTitle}</strong>
                  <button
                    class="icon-action"
                    on:click={() => (inspected3DCompId = null)}
                  >
                    ✕
                  </button>
                </div>
                <p class="insp-desc">{cat3d.tooltipPhysics}</p>
                <div class="insp-metrics">
                  <span>V: {formatElec(getCompPrimaryVoltage(c3d), "V")}</span>
                  <span>I: {formatElec(c3d.branchCurrent, "A")}</span>
                  <span>T: {(c3d.tempC ?? 25).toFixed(0)}°C</span>
                </div>
              </div>
            {/if}
          {/if}
        </div>
      {/if}

      <!-- Bottom-Right Live Oscilloscope (slides into 2D pane when 3D view is open) -->
      {#if showScope}
        <div
          class="scope-card"
          class:over-2d={show3DDrawer && !full3D}
          role="region"
        >
          <div class="scope-header">
            <div class="scope-traces">
              {#each components.filter((c) => c.probed) as pc (pc.id)}
                <span class="trace-pill" style="background-color: {pc.color}">
                  {pc.label}: {formatElec(getCompPrimaryVoltage(pc), "V")}
                </span>
              {/each}
            </div>
            <div style="display:flex;gap:4px;align-items:center;">
              <button
                class="mini-pill"
                on:click={() =>
                  (simSpeed =
                    simSpeed === 1 ? 0.5 : simSpeed === 0.5 ? 0.25 : 1)}
                on:mouseenter={(e) =>
                  setHover(
                    e,
                    "TIMEBASE SPEED",
                    "Cycle oscilloscope & simulation speed (1x, 0.5x, 0.25x)",
                  )}
                on:mousemove={moveHover}
                on:mouseleave={clearHover}
              >
                {simSpeed}x
              </button>
              <button class="icon-action" on:click={() => (probeHistory = [])}>
                ↺
              </button>
            </div>
          </div>
          <canvas bind:this={scopeCanvas} width="320" height="135"></canvas>
        </div>
      {/if}
    </section>
    {#if lesson && !full3D}<LessonPanel {lesson} step={lessonStep} done={lessonDone} finished={progress.done} bind:hint={hintOn} on:doit={lessonDoIt} on:next={lessonAdvance} on:reset={() => lesson && beginLesson(lesson)} on:keep={keepBoard} on:close={() => { lesson = null; }} on:lesson={(e) => openLesson(e.detail)} />{/if}
  </main>

  <!-- =========================================================================
     SUBPAGE 2: FPGA DIGITAL LOGIC & CUSTOM CHIP FOUNDRY
     ========================================================================= -->
{:else if activeSubpage === "fpga"}
  <main class="subpage-grid">
    <section class="subpage-card">
      <div class="card-header">
        <span>FPGA LUT4 DIGITAL LOGIC</span>
        <button
          class="action-pill fpga-pill"
          on:click={() => {
            getOrEnsureFpga();
            activeSubpage = "circuit";
          }}
        >
          VIEW ON BOARD →
        </button>
      </div>

      <div class="profile-row">
        {#each Object.entries(FPGA_PROFILES) as [pKey, prof]}
          <button
            class="prof-btn"
            class:active={activeFpgaComp?.fpgaProfile === pKey}
            on:click={() => applyFpgaProfile(pKey)}
            on:mouseenter={(e) => setHover(e, prof.label, prof.desc)}
            on:mousemove={moveHover}
            on:mouseleave={clearHover}
          >
            {prof.label}
          </button>
        {/each}
      </div>

      <div class="chip-preview-box">
        <svg width="460" height="145" viewBox="0 0 460 145">
          <g transform="translate(80, 72)">
            <rect
              x="-48"
              y="-48"
              width="96"
              height="96"
              rx="6"
              fill="#24292F"
              stroke="#6042A6"
              stroke-width="2.5"
            />
            {#each [-32, -16, 0, 16, 32] as p}
              <rect x="-58" y={p - 3} width="10" height="6" fill="#D0D7DE" />
              <rect x="48" y={p - 3} width="10" height="6" fill="#D0D7DE" />
              <rect x={p - 3} y="-58" width="6" height="10" fill="#D0D7DE" />
              <rect x={p - 3} y="48" width="6" height="10" fill="#D0D7DE" />
            {/each}
            {#each [0, 1, 2, 3] as r}
              {#each [0, 1, 2, 3] as c}
                {@const idx = r * 4 + c}
                {@const bitOn =
                  (((activeFpgaComp?.fpgaLutY0 ??
                    FPGA_PROFILES["FULL-ADD"].lutY0) >>
                    idx) &
                    1) ===
                  1}
                <rect
                  x={-28 + c * 15}
                  y={-28 + r * 15}
                  width="11"
                  height="11"
                  rx="2"
                  fill={bitOn ? "#56D364" : "#3B434B"}
                />
              {/each}
            {/each}
          </g>

          <g transform="translate(300, 72)">
            <rect
              x="-135"
              y="-56"
              width="270"
              height="112"
              rx="6"
              fill="#FFFFFF"
              stroke="#D8DEE4"
              stroke-width="1.5"
            />
            <text
              x="-120"
              y="-26"
              font-size="15"
              font-weight="700"
              fill="#1F2328"
            >
              I0
            </text>
            <text
              x="-120"
              y="4"
              font-size="15"
              font-weight="700"
              fill="#1F2328"
            >
              I1
            </text>
            <text
              x="-120"
              y="34"
              font-size="15"
              font-weight="700"
              fill="#1F2328"
            >
              I2
            </text>
            <line
              x1="-100"
              y1="-30"
              x2="-40"
              y2="-30"
              stroke="#2D70B3"
              stroke-width="2"
            />
            <line
              x1="-100"
              y1="0"
              x2="-40"
              y2="-16"
              stroke="#2D70B3"
              stroke-width="2"
            />
            <line
              x1="-100"
              y1="0"
              x2="-40"
              y2="16"
              stroke="#388C46"
              stroke-width="2"
            />
            <line
              x1="-100"
              y1="30"
              x2="-40"
              y2="30"
              stroke="#388C46"
              stroke-width="2"
            />
            <path
              d="M-40 -38 H-20 Q2 -36 12 -22 Q2 -8 -20 -6 H-40 Q-30 -22 -40 -38 Z"
              fill="#FFF9F5"
              stroke="#1F2328"
              stroke-width="2"
            />
            <path
              d="M-40 8 H-16 A15 15 0 0 1 -16 38 H-40 Z"
              fill="#F4F5F7"
              stroke="#1F2328"
              stroke-width="2"
            />
            <line
              x1="12"
              y1="-22"
              x2="82"
              y2="-22"
              stroke="#6042A6"
              stroke-width="2.4"
            />
            <line
              x1="-1"
              y1="23"
              x2="82"
              y2="23"
              stroke="#FA7E19"
              stroke-width="2.4"
            />
            <text
              x="90"
              y="-17"
              font-size="15"
              font-weight="700"
              fill="#6042A6"
            >
              Y0
            </text>
            <text x="90" y="28" font-size="15" font-weight="700" fill="#FA7E19">
              Y1
            </text>
          </g>
        </svg>
      </div>

      <div class="lut-grid">
        <div class="lut-head">
          <span>I3 I2 I1 I0</span>
          <span>Y0 (LUT0)</span>
          <span>Y1 (LUT1)</span>
        </div>
        <div class="lut-rows">
          {#each Array.from({ length: 16 }, (_, i) => i) as addr}
            {@const y0Bit =
              ((activeFpgaComp?.fpgaLutY0 ?? FPGA_PROFILES["FULL-ADD"].lutY0) >>
                addr) &
              1}
            {@const y1Bit =
              ((activeFpgaComp?.fpgaLutY1 ?? FPGA_PROFILES["FULL-ADD"].lutY1) >>
                addr) &
              1}
            {@const isActiveAddr =
              (activeFpgaComp?.state?.lutAddr ?? -1) === addr}
            <div class="lut-row" class:active-addr={isActiveAddr}>
              <span class="addr-bits">
                {(addr >> 3) & 1}
                {(addr >> 2) & 1}
                {(addr >> 1) & 1}
                {addr & 1}
              </span>
              <button
                class="lut-cell"
                class:one={y0Bit === 1}
                on:click={() => toggleFpgaLutBit(0, addr)}
              >
                {y0Bit}
              </button>
              <button
                class="lut-cell"
                class:one={y1Bit === 1}
                on:click={() => toggleFpgaLutBit(1, addr)}
              >
                {y1Bit}
              </button>
            </div>
          {/each}
        </div>
      </div>
    </section>

    <section class="subpage-card">
      <div class="card-header">
        <span>+IC SILICON CHIP FOUNDRY</span>
        <button class="action-pill ic-pill" on:click={createCustomChip}>
          + FABRICATE & DROP [{newChipName}]
        </button>
      </div>

      <div class="foundry-row">
        <input
          type="text"
          maxlength="9"
          bind:value={newChipName}
          placeholder="IC-NAME"
        />
        <div class="color-swatches">
          {#each TRACE_COLORS as col}
            <button
              class="swatch-btn"
              aria-label={col}
              class:active={newChipColor === col}
              style="background-color: {col}"
              on:click={() => (newChipColor = col)}
            ></button>
          {/each}
        </div>
      </div>

      <div class="chip-preview-box">
        <svg width="420" height="165" viewBox="0 0 420 165">
          <g transform="translate(90, 82)">
            <rect
              x="-54"
              y="-46"
              width="108"
              height="92"
              rx="6"
              fill="#24292F"
              stroke={newChipColor}
              stroke-width="2.6"
            />
            <path d="M-10 -46 A10 10 0 0 0 10 -46" fill="#F4F5F7" />
            <rect
              x="-68"
              y="-26"
              width="14"
              height="8"
              fill="#D0D7DE"
              stroke="#1F2328"
            />
            <rect
              x="-68"
              y="18"
              width="14"
              height="8"
              fill="#D0D7DE"
              stroke="#1F2328"
            />
            <rect
              x="54"
              y="-26"
              width="14"
              height="8"
              fill="#D0D7DE"
              stroke="#1F2328"
            />
            <rect
              x="54"
              y="18"
              width="14"
              height="8"
              fill="#D0D7DE"
              stroke="#1F2328"
            />
            <rect
              x="-24"
              y="-22"
              width="48"
              height="44"
              rx="3"
              fill="#322314"
              stroke="#F59E0B"
              stroke-width="1.5"
            />
            <line
              x1="-24"
              y1="-12"
              x2="-54"
              y2="-22"
              stroke="#FACC15"
              stroke-width="1.3"
            />
            <line
              x1="-24"
              y1="12"
              x2="-54"
              y2="22"
              stroke="#FACC15"
              stroke-width="1.3"
            />
            <line
              x1="24"
              y1="-12"
              x2="54"
              y2="-22"
              stroke="#FACC15"
              stroke-width="1.3"
            />
            <line
              x1="24"
              y1="12"
              x2="54"
              y2="22"
              stroke="#FACC15"
              stroke-width="1.3"
            />
            <text
              x="0"
              y="5"
              text-anchor="middle"
              font-size="15.5"
              font-weight="700"
              fill="#FFFFFF"
            >
              {newChipName}
            </text>
          </g>

          <g transform="translate(295, 82)">
            <rect
              x="-100"
              y="-60"
              width="200"
              height="120"
              rx="6"
              fill="#FFFFFF"
              stroke="#D8DEE4"
              stroke-width="1.5"
            />
            {#if newChipTemplate === "bjt-stage"}
              <path
                d="M-75 0 H-45 L-40 -7 L-32 7 L-24 -7 L-18 0 H-4"
                stroke="#1F2328"
                stroke-width="2"
                fill="none"
              />
              <circle
                cx="14"
                cy="0"
                r="18"
                fill="none"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="6"
                y1="-11"
                x2="6"
                y2="11"
                stroke="#1F2328"
                stroke-width="2.6"
              />
              <path
                d="M6 -5 L26 -18 V-42"
                stroke="#1F2328"
                stroke-width="2"
                fill="none"
              />
              <path
                d="M6 5 L26 18 V42"
                stroke="#1F2328"
                stroke-width="2"
                fill="none"
              />
              <line
                x1="26"
                y1="-22"
                x2="75"
                y2="-22"
                stroke="#2D70B3"
                stroke-width="2.2"
              />
              <text
                x="-75"
                y="-12"
                font-size="15"
                font-weight="700"
                fill="#1F2328"
              >
                IN
              </text>
              <text
                x="45"
                y="-28"
                font-size="15"
                font-weight="700"
                fill="#2D70B3"
              >
                OUT
              </text>
            {:else if newChipTemplate === "h-bridge"}
              <circle
                cx="0"
                cy="-22"
                r="15"
                fill="none"
                stroke="#1F2328"
                stroke-width="2"
              />
              <circle
                cx="0"
                cy="22"
                r="15"
                fill="none"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="-65"
                y1="0"
                x2="-15"
                y2="-22"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="-65"
                y1="0"
                x2="-15"
                y2="22"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="15"
                y1="-22"
                x2="15"
                y2="22"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="15"
                y1="0"
                x2="70"
                y2="0"
                stroke="#FA7E19"
                stroke-width="2.4"
              />
              <text
                x="-85"
                y="5"
                font-size="15"
                font-weight="700"
                fill="#1F2328"
              >
                DRV
              </text>
              <text
                x="38"
                y="-8"
                font-size="15"
                font-weight="700"
                fill="#FA7E19"
              >
                OUT
              </text>
            {:else if newChipTemplate === "schmitt"}
              <polygon
                points="-45,-16 -45,16 -15,0"
                fill="none"
                stroke="#1F2328"
                stroke-width="2"
              />
              <circle
                cx="-11"
                cy="0"
                r="3.5"
                fill="none"
                stroke="#1F2328"
                stroke-width="1.8"
              />
              <polygon
                points="8,-16 8,16 38,0"
                fill="none"
                stroke="#1F2328"
                stroke-width="2"
              />
              <circle
                cx="42"
                cy="0"
                r="3.5"
                fill="none"
                stroke="#1F2328"
                stroke-width="1.8"
              />
              <line
                x1="-75"
                y1="0"
                x2="-45"
                y2="0"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="-7"
                y1="0"
                x2="8"
                y2="0"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="46"
                y1="0"
                x2="75"
                y2="0"
                stroke="#388C46"
                stroke-width="2.2"
              />
            {:else}
              <path
                d="M-70 0 H-35 L-28 -8 L-18 8 L-8 -8 L0 0 H70"
                stroke="#1F2328"
                stroke-width="2"
                fill="none"
              />
              <line
                x1="20"
                y1="0"
                x2="20"
                y2="16"
                stroke="#1F2328"
                stroke-width="2"
              />
              <line
                x1="10"
                y1="16"
                x2="30"
                y2="16"
                stroke="#1F2328"
                stroke-width="2.5"
              />
              <line
                x1="10"
                y1="23"
                x2="30"
                y2="23"
                stroke="#1F2328"
                stroke-width="2.5"
              />
            {/if}
          </g>
        </svg>
      </div>

      <div class="template-grid">
        <button
          class="prof-btn"
          class:active={newChipTemplate === "bjt-stage"}
          on:click={() => {
            newChipTemplate = "bjt-stage";
            newChipName = "AMP-BJT";
          }}
        >
          NPN-AMP DIE
        </button>

        <button
          class="prof-btn"
          class:active={newChipTemplate === "h-bridge"}
          on:click={() => {
            newChipTemplate = "h-bridge";
            newChipName = "TOTEM-PP";
          }}
        >
          PUSH-PULL DIE
        </button>

        <button
          class="prof-btn"
          class:active={newChipTemplate === "schmitt"}
          on:click={() => {
            newChipTemplate = "schmitt";
            newChipName = "CMOS-BUF";
          }}
        >
          CMOS-BUF DIE
        </button>

        <button
          class="prof-btn"
          class:active={newChipTemplate === "capture-board"}
          on:click={() => {
            newChipTemplate = "capture-board";
            newChipName = "USR-IC1";
          }}
        >
          CAPTURE BOARD→IC
        </button>
      </div>
    </section>
  </main>

  <!-- =========================================================================
     SUBPAGE 3: OPEN-SOURCE LOW-LEVEL CODE IDE & COMPILER
     ========================================================================= -->
{:else if activeSubpage === "ide"}
  <main class="subpage-grid">
    <section class="subpage-card">
      <div class="card-header">
        <div class="ide-tabs">
          <button
            class="prof-btn"
            class:active={ideTarget === "avr"}
            on:click={() => (ideTarget = "avr")}
          >
            AVR C / ASM (UNO)
          </button>
          <button
            class="prof-btn"
            class:active={ideTarget === "verilog"}
            on:click={() => (ideTarget = "verilog")}
          >
            VERILOG HDL (FPGA)
          </button>
        </div>

        <div style="display:flex;gap:8px;align-items:center;">
          <button
            class="action-pill fpga-pill"
            on:click={syncWorkspaceToIdeCode}
            title="Inspect live circuit netlist and generate matching AVR C or Verilog HDL code"
          >
            SYNC FROM WORKSPACE
          </button>
          <button class="action-pill ic-pill" on:click={runIdeCompiler}>
            ▶ COMPILE & FLASH
          </button>
        </div>
      </div>

      {#if ideTarget === "avr"}
        <textarea
          class="code-editor"
          spellcheck="false"
          bind:value={avrSourceCode}></textarea>
      {:else}
        <textarea
          class="code-editor"
          spellcheck="false"
          bind:value={verilogSourceCode}></textarea>
      {/if}

      <div class="compiler-status">{compilerLog}</div>
    </section>

    <section class="subpage-card">
      <div class="card-header">
        <span>HARDWARE REGISTERS & BITSTREAM</span>
        <button
          class="action-pill fpga-pill"
          on:click={() => (activeSubpage = "circuit")}
        >
          OPEN CIRCUIT →
        </button>
      </div>

      <div class="reg-grid">
        <div class="reg-box">
          <span class="reg-name">PORTB (D13/D11/D9)</span>
          <span class="reg-val">
            0b00{activeArduinoComp?.state?.d13 ?? 0}0{activeArduinoComp?.state
              ?.d11 ?? 0}0{activeArduinoComp?.state?.d9 ?? 0}0
          </span>
        </div>
        <div class="reg-box">
          <span class="reg-name">ADC0 (PIN A0)</span>
          <span class="reg-val">
            {activeArduinoComp?.state?.adcA0 ?? 0} / 1023
          </span>
        </div>
        <div class="reg-box">
          <span class="reg-name">FPGA LUT4 HEX</span>
          <span class="reg-val">{verilogSynthInfo.bitstreamHex}</span>
        </div>
        <div class="reg-box">
          <span class="reg-name">SYNTH GATE COUNT</span>
          <span class="reg-val">{verilogSynthInfo.gateCount} CLBs</span>
        </div>
        <div class="reg-box">
          <span class="reg-name">I2C / SPI BUS</span>
          <span class="reg-val">{compiledArduino?.busMode ?? "NONE"}</span>
        </div>
        <div class="reg-box">
          <span class="reg-name">SERIAL MONITOR (9600)</span>
          <span class="reg-val">
            {compiledArduino?.serialLines?.[0] ?? "IDLE"}
          </span>
        </div>
      </div>

      <div class="profile-row">
        <button
          class="prof-btn"
          on:click={() => {
            ideTarget = "avr";
            avrSourceCode = DEFAULT_ARDUINO_CODE;
            runIdeCompiler();
          }}
        >
          AVR: 2.5Hz PWM
        </button>
        <button
          class="prof-btn"
          on:click={() => {
            ideTarget = "avr";
            avrSourceCode = `// High-Speed 10Hz Burst Mode Driver\nvoid loop() {\n  // BURST mode on D13\n  PORTB |= (1 << PB5);\n  analogWrite(11, 200);\n  delay(50);\n  PORTB &= ~(1 << PB5);\n  delay(50);\n}`;
            runIdeCompiler();
          }}
        >
          AVR: 10Hz BURST
        </button>
        <button
          class="prof-btn"
          on:click={() => {
            ideTarget = "verilog";
            verilogSourceCode = FPGA_PROFILES["FULL-ADD"].verilog;
            runIdeCompiler();
          }}
        >
          HDL: FULL ADDER
        </button>
        <button
          class="prof-btn"
          on:click={() => {
            ideTarget = "verilog";
            verilogSourceCode = FPGA_PROFILES["PARITY-4"].verilog;
            runIdeCompiler();
          }}
        >
          HDL: 4B PARITY
        </button>
      </div>
    </section>
  </main>

  <!-- =========================================================================
     SUBPAGE 4: SIMULATED ENVIRONMENT STRESS LAB
     ========================================================================= -->
{:else if activeSubpage === "stress"}
  <main class="subpage-grid">
    <section class="subpage-card">
      <div class="card-header">
        <span>ENVIRONMENTAL STRESS CHAMBER</span>
        <button class="repair-pill" on:click={repairAllComponents}>
          ↺ RESET & REPAIR ALL
        </button>
      </div>

      <!-- PHYSICS & BURNOUT MODE SELECTOR -->
      <div class="physics-mode-row">
        <button
          class="prof-btn"
          class:active={(stressConfig.physicsMode ?? "realistic") ===
            "realistic"}
          on:click={() => setPhysicsMode("realistic")}
        >
          REALISTIC (EXACT + BURNOUT)
        </button>
        <button
          class="prof-btn"
          class:active={stressConfig.physicsMode === "limited"}
          on:click={() => setPhysicsMode("limited")}
        >
          LIMITED BURNOUT (WARNINGS)
        </button>
        <button
          class="prof-btn"
          class:active={stressConfig.physicsMode === "sandbox"}
          on:click={() => setPhysicsMode("sandbox")}
        >
          SANDBOX (IDEAL MODELS)
        </button>
      </div>

      <!-- LIVE 3D STRESS CHAMBER VIEWPORT -->
      <div class="stress-3d-box">
        <Board3DView {components} {wires} chips={customChips} selected={selectedCompId} flow={running} on:pick={(e) => { if (e.detail) selectedCompId = e.detail; }} />
      </div>

      <div class="profile-row">
        <button
          class="prof-btn"
          on:click={() => {
            stressConfig.ambientTempC = -40;
            stressConfig.voltageSurge = 1.0;
          }}
        >
          CRYO (-40°C)
        </button>
        <button
          class="prof-btn"
          on:click={() => {
            stressConfig.ambientTempC = 130;
            stressConfig.voltageSurge = 1.4;
            stressConfig.burnoutEnabled = true;
          }}
        >
          THERMAL (+130°C)
        </button>
        <button
          class="prof-btn"
          on:click={() => {
            stressConfig.voltageSurge = 2.8;
            stressConfig.burnoutEnabled = true;
          }}
        >
          2.8x SURGE (BLOW!)
        </button>
        <button
          class="prof-btn"
          on:click={() => {
            stressConfig.emiNoiseV = 1.8;
            stressConfig.clockOverdrive = 3.0;
          }}
        >
          EMI + 3x OVERCLOCK
        </button>
      </div>

      <div class="stress-sliders">
        <div class="stress-row">
          <span>AMBIENT TEMP: {stressConfig.ambientTempC}°C</span>
          <input
            type="range"
            min="-40"
            max="150"
            step="5"
            bind:value={stressConfig.ambientTempC}
          />
        </div>

        <div class="stress-row">
          <span>VOLTAGE SURGE: {stressConfig.voltageSurge.toFixed(1)}x</span>
          <input
            type="range"
            min="0.5"
            max="3.0"
            step="0.1"
            bind:value={stressConfig.voltageSurge}
            on:input={() => {
              if (stressConfig.voltageSurge > 1.8)
                stressConfig.burnoutEnabled = true;
            }}
          />
        </div>

        <div class="stress-row">
          <span>EMI / EMP NOISE: {stressConfig.emiNoiseV.toFixed(1)}V</span>
          <input
            type="range"
            min="0"
            max="2.5"
            step="0.1"
            bind:value={stressConfig.emiNoiseV}
          />
        </div>

        <div class="stress-row">
          <span>
            CLOCK OVERDRIVE: {stressConfig.clockOverdrive.toFixed(1)}x
          </span>
          <input
            type="range"
            min="0.5"
            max="4.0"
            step="0.25"
            bind:value={stressConfig.clockOverdrive}
          />
        </div>
      </div>
    </section>

    <section class="subpage-card">
      <div class="card-header">
        <span>COMPONENT THERMAL & LOAD TELEMETRY</span>
        <button
          class="action-pill fpga-pill"
          on:click={() => (activeSubpage = "circuit")}
        >
          VIEW CIRCUIT →
        </button>
      </div>

      <div class="stress-table">
        {#each components.filter((c) => c.type !== "GND") as comp (comp.id)}
          {@const cat = getCatalogItem(comp.type)}
          {@const pct = Math.min(
            150,
            Math.round((comp.stressRatio ?? 0) * 100),
          )}
          <div class="stress-item" class:blown-row={comp.blown}>
            <div class="stress-meta">
              <strong>{comp.label} ({comp.type})</strong>
              <span>
                {(comp.tempC ?? 25).toFixed(0)}°C · {formatElec(
                  comp.power,
                  "W",
                )} / {formatElec(cat.maxPowerW, "W")}
              </span>
              {#if comp.blown}
                <span class="blown-badge">{comp.failureReason ?? "BLOWN"}</span>
              {:else if comp.failureReason}
                <span class="overload-badge">{comp.failureReason}</span>
              {:else}
                <span class="stress-pct">
                  {pct}% LOAD · {formatElec(comp.branchCurrent, "A")}
                </span>
              {/if}
            </div>
            <div class="stress-bar-bg">
              <div
                class="stress-bar-fill"
                style="width: {Math.min(
                  100,
                  pct,
                )}%; background-color: {comp.blown || pct > 100
                  ? '#C74440'
                  : pct > 75
                    ? '#FA7E19'
                    : '#388C46'}"
              ></div>
            </div>
          </div>
        {/each}
      </div>
    </section>
  </main>
{/if}

<!-- =========================================================================
     SUBPAGE 5: ACCESSIBLE ELECTRONICS & FPGA GLOSSARY
     ========================================================================= -->
{#if activeSubpage === "glossary"}
  <main class="glossary-page">
    <section class="fpga-explainer-card">
      <div class="card-header">
        <span>WHAT IS AN FPGA & HOW DOES IT WORK IN A CIRCUIT?</span>
        <button
          class="action-pill fpga-pill"
          on:click={() => {
            loadPresetById("fpga-adder");
            activeSubpage = "circuit";
          }}
        >
          TRY FPGA CIRCUIT
        </button>
      </div>
      <div class="fpga-explainer-body">
        <p>
          <strong>An FPGA (Field-Programmable Gate Array)</strong> is a blank-slate
          silicon chip whose internal wiring can be reprogrammed after it is manufactured.
          Unlike an Arduino (which runs software instructions one line at a time),
          an FPGA physically becomes the hardware circuit you design.
        </p>
        <p>
          <strong>How it works in the circuit diagram:</strong> Inside our FPGA
          block are tiny programmable memory tables called
          <strong>LUTs (Look-Up Tables)</strong>. The 4 input pins on the left (<strong>
            I0, I1, I2, I3
          </strong>) read live 0V (OFF) or 5V (ON) signals from your circuit.
          Those 4 bits form a 4-bit address (0000 to 1111) that looks up the
          output in the FPGA's truth table and immediately drives the output
          pins on the right (<strong>Y0, Y1</strong>) to control LEDs, 7-segment
          displays, or other chips.
        </p>
      </div>
    </section>

    <section class="glossary-controls">
      <div class="ide-tabs">
        <button
          class="prof-btn"
          class:active={glossaryFilter === "concepts"}
          on:click={() => (glossaryFilter = "concepts")}
        >
          How Things Work
        </button>
        <button
          class="prof-btn"
          class:active={glossaryFilter === "all"}
          on:click={() => (glossaryFilter = "all")}
        >
          All Parts
        </button>
        <button
          class="prof-btn"
          class:active={glossaryFilter === "analog"}
          on:click={() => (glossaryFilter = "analog")}
        >
          Analog
        </button>
        <button
          class="prof-btn"
          class:active={glossaryFilter === "digital"}
          on:click={() => (glossaryFilter = "digital")}
        >
          Digital
        </button>
        <button
          class="prof-btn"
          class:active={glossaryFilter === "chips"}
          on:click={() => (glossaryFilter = "chips")}
        >
          Chips
        </button>
      </div>
      <input
        class="glossary-search"
        type="text"
        placeholder="Search topics or parts (e.g. 0.7V, diode, LED, transistor, FPGA)..."
        bind:value={glossarySearch}
      />
    </section>

    {#if glossaryFilter === "concepts"}
      <section class="concepts-list">
        {#each CONCEPT_GUIDES.filter((g) => glossarySearch.trim() === "" || g.question
              .toLowerCase()
              .includes(glossarySearch.toLowerCase()) || g.shortAnswer
              .toLowerCase()
              .includes(glossarySearch.toLowerCase()) || g.explanation
              .toLowerCase()
              .includes(glossarySearch.toLowerCase()) || g.example
              .toLowerCase()
              .includes(glossarySearch.toLowerCase())) as guide}
          <article class="concept-card">
            <h2>{guide.question}</h2>
            <p class="concept-tldr">{guide.shortAnswer}</p>
            <p class="concept-body">{guide.explanation}</p>
            <div class="concept-example">
              <strong>Example:</strong> {guide.example}
            </div>
          </article>
        {/each}
      </section>
    {:else}
      <section class="glossary-grid">
        {#each CATALOG.filter((item) => (glossaryFilter === "all" || item.category === glossaryFilter) && (glossarySearch.trim() === "" || item.label
                .toLowerCase()
                .includes(glossarySearch.toLowerCase()) || item.tooltipTitle
                .toLowerCase()
                .includes(glossarySearch.toLowerCase()) || item.tooltipPhysics
                .toLowerCase()
                .includes(glossarySearch.toLowerCase()) || (GLOSSARY_INFO[item.type]?.plain ?? "")
                .toLowerCase()
                .includes(glossarySearch.toLowerCase()))) as item}
          {@const gInfo = GLOSSARY_INFO[item.type]}
          <div class="glossary-card">
            <div class="glossary-card-top">
              <span class="glossary-badge">{item.label}</span>
              <strong>{item.tooltipTitle}</strong>
              <button
                class="mini-pill"
                on:click={() => {
                  addComponent(item.type);
                  activeSubpage = "circuit";
                }}
              >
                + Add
              </button>
            </div>
            <p class="glossary-desc">{gInfo?.plain ?? item.tooltipPhysics}</p>
            {#if gInfo?.broaderRole}
              <p class="glossary-role">{gInfo.broaderRole}</p>
            {/if}
            {#if gInfo?.tip}
              <div class="glossary-tip">{gInfo.tip}</div>
            {/if}
            <div class="glossary-pins">
              {#each item.pins as pin}
                <span class="pin-chip">
                  <strong>{pin.label}</strong>: {pin.description}
                </span>
              {/each}
            </div>
          </div>
        {/each}
      </section>
    {/if}
  </main>
{/if}

<!-- =========================================================================
     SUBPAGE 6: ABOUT (Plain, Human-Readable)
     ========================================================================= -->
{#if activeSubpage === "about"}
  <main class="about-page">
    <section class="about-card">
      <h1>About CircuitFab</h1>
      <p>CircuitFab is an electronics lab and course that runs in your browser. Build a circuit, watch the current move, and get a plain explanation when something goes wrong.</p>
      <p>It is built on the open source <a href="https://github.com/Sankalp-coder-dev/CircuitsFab" target="_blank" rel="noreferrer">CircuitFab by Sankalp</a>, used under the MIT license. This version adds the course, the project gallery, the circuit check, the 3D view and about 100 more parts.</p>
      <div class="formula-grid">
        <div class="formula-box">
          <div class="formula-title">Ohm's Law</div>
          <div class="formula-math">V = I &middot; R</div>
          <div class="formula-note">Voltage = Current &times; Resistance</div>
        </div>
        <div class="formula-box">
          <div class="formula-title">Power &amp; Heat</div>
          <div class="formula-math">P = V &middot; I</div>
          <div class="formula-note">1/4W resistors blow above 250 mW</div>
        </div>
      </div>
      <div class="about-actions">
        <button
          class="action-pill fpga-pill"
          on:click={() => goTo("projects")}
        >
          Start building
        </button>
        <button
          class="action-pill ic-pill"
          on:click={() => (activeSubpage = "home")}
        >
          BACK TO HOME
        </button>
        <button
          class="action-pill ic-pill"
          on:click={() => (activeSubpage = "glossary")}
        >
          READ GLOSSARY
        </button>
      </div>
    </section>
  </main>
{/if}

{#if showBomDrawer && activeSubpage === "circuit"}
  <div class="bom-card" role="region" aria-label="Bill of Materials">
    <div class="bom-header">
      <span>Bill of Materials ({components.length} parts)</span>
      <div style="display:flex;gap:6px;align-items:center;">
        <button
          class="mini-pill"
          on:click={() => {
            const rows = [
              "Designator,Type,Value,Power_mW",
              ...components.map(
                (c) =>
                  `${c.label},${c.type},${c.value},${(c.power * 1000).toFixed(2)}`,
              ),
            ].join("\n");
            navigator.clipboard?.writeText(rows).catch(() => {});
            showToast("Copied BOM CSV to clipboard");
          }}
        >
          Copy CSV
        </button>
        <button class="icon-action" on:click={() => (showBomDrawer = false)}>
          ✕
        </button>
      </div>
    </div>
    <div class="bom-summary">
      <span>Total Power: {(components.reduce((s, c) => s + c.power, 0) * 1000).toFixed(1)} mW</span>
      <span>Est. Cost: ${(components.length * 0.45).toFixed(2)}</span>
    </div>
    <div class="bom-list">
      {#each components as c}
        <div class="bom-row">
          <strong>{c.label}</strong>
          <span>{c.type}</span>
          <span>{(c.power * 1000).toFixed(1)} mW</span>
        </div>
      {/each}
    </div>
  </div>
{/if}

<!-- STATUS TOAST -->
{#if statusToast}
  <div class="status-toast">{statusToast}</div>
{/if}

<!-- VERIFIED REPAIR REPORT CARD -->
{#if repairReport && activeSubpage === "circuit"}
  <div class="repair-report-card" role="region" aria-label="Verified Repair Report">
    <div class="repair-report-top">
      <strong class:ok-head={repairReport.ok}>{repairReport.headline}</strong>
      <button
        class="icon-action"
        aria-label="Close repair report"
        on:click={() => (repairReport = null)}
      >
        ✕
      </button>
    </div>
    <p class="repair-why">{repairReport.whyFailed}</p>
    <p class="repair-summary">{repairReport.appliedSummary}</p>
    {#if repairReport.appliedChanges.length > 0}
      <div class="repair-changes">
        {#each repairReport.appliedChanges as ch}
          <span class="repair-chip">{ch}</span>
        {/each}
      </div>
    {/if}
    <div class="repair-verify">{repairReport.verification}</div>

    {#if repairReport.alternatives.length > 0}
      <div class="repair-alts">
        <div class="repair-alts-title">Other ways you could fix this:</div>
        {#each repairReport.alternatives as alt}
          <div class="repair-alt-row">
            <div class="repair-alt-info">
              <strong>{alt.title}</strong>
              <span>{alt.description}</span>
              <span class="repair-alt-ver">{alt.verification}</span>
            </div>
            {#if alt.canApply}
              <button
                class="mini-pill"
                on:click={() => applyRepairAlternative(alt)}
              >
                Try instead
              </button>
            {/if}
          </div>
        {/each}
      </div>
    {/if}

    <div class="repair-footer">
      <button
        class="mini-pill"
        on:click={() => {
          undo();
          repairReport = null;
        }}
      >
        Undo Fix
      </button>
      <button
        class="mini-pill"
        on:click={() => {
          activeSubpage = "glossary";
          glossaryFilter = "concepts";
        }}
      >
        Why parts blow →
      </button>
    </div>
  </div>
{/if}

<!-- FLOATING VISUAL INSPECTOR TOOLTIP -->
{#if hoverInfo}
  <div
    class="hover-hud"
    style="left: {Math.min(
      window.innerWidth - 320,
      hoverInfo.x + 16,
    )}px; top: {Math.min(window.innerHeight - 210, hoverInfo.y + 16)}px"
  >
    <div class="hud-title">{hoverInfo.title}</div>
    <div class="hud-detail">{hoverInfo.detail}</div>
    {#if hoverInfo.subdetail}
      <div class="hud-subdetail">{hoverInfo.subdetail}</div>
    {/if}
    {#if hoverInfo.alert}
      <div class="hud-alert">{hoverInfo.alert}</div>
    {/if}
    {#if hoverInfo.metrics}
      <div class="hud-metrics">{hoverInfo.metrics}</div>
    {/if}
  </div>
{/if}

{#if showSaveAsModal}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div class="shortcuts-backdrop" on:click={() => (showSaveAsModal = false)}>
    <form class="shortcuts-modal" on:click|stopPropagation on:submit|preventDefault={() => commitSaveAs(false)}>
      <div class="shortcuts-head">
        <h3>Save Board</h3>
        <button type="button" class="shortcuts-close" aria-label="Close save dialog" on:click={() => (showSaveAsModal = false)}>✕</button>
      </div>
      <label class="save-as-label" for="save-as-name">Board name</label>
      <input
        id="save-as-name"
        class="save-as-input"
        type="text"
        maxlength="60"
        placeholder="e.g. 555 LED Dimmer"
        bind:this={saveAsInput}
        bind:value={saveAsName}
      />
      <p class="save-as-note">
        Stored locally in your browser using cookies &amp; local storage. No account required.
      </p>
      <div class="save-as-actions">
        <button type="button" class="save-as-sec" on:click={() => commitSaveAs(true)}>Save as Copy</button>
        <button type="submit" class="save-as-pri">Save Board</button>
      </div>
    </form>
  </div>
{/if}

{#if showShortcuts}
  <div class="shortcuts-shade" role="presentation" on:click|self={() => (showShortcuts = false)}>
    <div class="shortcuts-card" role="dialog" aria-label="Keyboard shortcuts">
      <div class="shortcuts-head">
        <strong>Keyboard shortcuts</strong>
        <button class="icon-action" aria-label="Close shortcuts" on:click={() => (showShortcuts = false)}>✕</button>
      </div>
      <div class="shortcuts-grid">
        <kbd>Space</kbd><span>Pause or resume simulation</span>
        <kbd>R</kbd><span>Rotate selected part 90°</span>
        <kbd>Del / Backspace</kbd><span>Delete selected part</span>
        <kbd>Ctrl / Cmd + Z</kbd><span>Undo last edit</span>
        <kbd>Ctrl / Cmd + Shift + Z</kbd><span>Redo edit</span>
        <kbd>Esc</kbd><span>Cancel wire or close panel</span>
        <kbd>?</kbd><span>Toggle this shortcut list</span>
      </div>
    </div>
  </div>
{/if}

{#if asking}<Consent on:answer={(e) => answer(e.detail)} />{/if}

<style>
  .board-name-input {
    margin-left: 4px;
    padding: 4px 8px;
    width: 165px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 6px;
    user-select: text;
    transition: border-color 0.12s, background-color 0.12s;
  }
  .board-name-input:hover {
    border-color: var(--peach-border);
    background: rgba(255, 255, 255, 0.55);
  }
  .board-name-input:focus {
    outline: none;
    border-color: var(--blue);
    background: #ffffff;
  }
  .save-as-label {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
    margin-bottom: 6px;
  }
  .save-as-input {
    width: 100%;
    padding: 8px 10px;
    font-size: 14px;
    border: 1px solid var(--border);
    border-radius: 8px;
    color: var(--ink);
    background: #fff;
    user-select: text;
  }
  .save-as-input:focus {
    outline: none;
    border-color: var(--blue);
  }
  .save-as-note {
    margin: 8px 0 14px;
    font-size: 12px;
    color: var(--ink-muted);
    line-height: 1.4;
  }
  .save-as-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .save-as-sec {
    padding: 7px 12px;
    font-size: 13px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg-panel);
    color: var(--ink);
  }
  .save-as-pri {
    padding: 7px 14px;
    font-size: 13px;
    font-weight: 600;
    border-radius: 7px;
    border: 1px solid var(--blue);
    background: var(--blue);
    color: #fff;
  }
  .save-as-pri:hover {
    background: var(--blue-hover);
  }
  .hint-3d { position: absolute; left: 14px; bottom: 12px; margin: 0; font-size: 13px; color: #fff; background: rgba(23, 25, 28, 0.72); padding: 5px 10px; border-radius: 6px; pointer-events: none; }
  .demo-tag { font-size: 13px; padding: 3px 9px; border-radius: 6px; background: #ffc929; white-space: nowrap; }
  .proj-name { font-size: 15px; font-weight: 600; padding: 5px 8px; width: 190px; border: 1px solid transparent; background: transparent; cursor: text; margin-left: 6px; }
  .proj-name:hover, .proj-name:focus { border-color: #9ca3af; background: #fff; }
  .proj-tag { font-size: 13px; font-weight: 600; padding: 3px 9px; border-radius: 6px; background: #17191c; color: #fff; }
  .lesson-name { font-size: 16px; margin-left: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kit-head { grid-column: 1 / -1; font-size: 15px; font-weight: 600; margin: 6px 2px 0; }
  .palette-tile.wanted { border-color: #2563eb; box-shadow: 0 0 0 3px #bfd3ff; }
  .hint-ring { fill: rgba(37, 99, 235, 0.14); stroke: #2563eb; stroke-width: 3; animation: ring 1.1s ease-in-out infinite alternate; }
  @keyframes ring { to { stroke-opacity: 0.25; } }
  @media (prefers-reduced-motion: reduce) { .hint-ring { animation: none; } }
  .part-search { margin: 8px 10px 4px; min-height: 40px; padding: 0 12px; font-size: 15px; font-weight: 400; cursor: text; border-color: #9ca3af; }
  .group-bar { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px 10px 8px; border-bottom: 1px solid var(--border); }
  .group-bar button { border: 0; background: #f1f3f6; border-radius: 6px; padding: 5px 8px; font-size: 13px; }
  .group-bar button.active { background: #17191c; color: #fff; }
  .no-parts { grid-column: 1 / -1; padding: 16px 6px; font-size: 15px; }
  .empty-board { position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%); text-align: center; width: min(380px, 80%); pointer-events: none; z-index: 2; }
  .empty-board b { font-size: 22px; }
  .empty-board p { font-size: 16px; line-height: 1.5; margin-top: 6px; }
  /* UNCLUTTERED PEACH BANNER */
  .peach-banner {
    height: 50px;
    background-color: var(--peach-banner);
    border-bottom: 1px solid var(--peach-border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 8px;
    gap: 6px;
    overflow-x: auto;
    overflow-y: hidden;
  }

  .banner-left,
  .banner-right,
  .subpage-nav {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .brand-pill {
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.02em;
    padding: 4px 10px 4px 6px;
    cursor: pointer;
    white-space: nowrap;
  }

  .subpage-btn {
    padding: 7px 11px;
    font-size: 14px;
    font-weight: 500;
    background: transparent;
    border: 0;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .subpage-btn:hover { background: #eef0f3; }

  .subpage-btn.active {
    background-color: #e8eefc;
    color: #1d4fd0;
    border-color: var(--ink);
  }



  .alert-dot {
    background-color: var(--red);
    color: #ffffff;
    font-size: 15px;
    padding: 0 6px;
    border-radius: 99px;
  }

  .preset-select {
    padding: 4px 6px;
    font-size: 14px;
    font-weight: 700;
    border: 1px solid var(--peach-border);
    border-radius: 6px;
    background-color: var(--bg-panel);
  }

  .repair-pill {
    padding: 4px 8px;
    font-size: 14px;
    font-weight: 700;
    background-color: var(--red);
    color: #ffffff;
    border: none;
    border-radius: 6px;
    white-space: nowrap;
  }

  .action-pill {
    padding: 6px 12px;
    font-size: 15px;
    font-weight: 700;
    color: #ffffff;
    border: none;
    border-radius: 6px;
  }

  .fpga-pill {
    background-color: var(--purple);
  }

  .ic-pill {
    background-color: var(--orange);
  }

  .ctrl-btn {
    min-width: 30px;
    height: 32px;
    padding: 0 7px;
    font-size: 14px;
    font-weight: 700;
    background-color: var(--bg-panel);
    border: 1px solid var(--peach-border);
    white-space: nowrap;
  }

  .ctrl-btn.active {
    background-color: var(--ink);
    color: #ffffff;
    border-color: var(--ink);
  }

  .ctrl-btn.danger:hover {
    background-color: var(--red);
    color: #ffffff;
    border-color: var(--red);
  }

  /* DESMOS WORKSPACE */
  .workspace {
    display: flex;
    width: 100%;
    height: calc(100vh - 50px);
    overflow: hidden;
  }

  .desmos-sidebar {
    width: 272px;
    min-width: 272px;
    height: 100%;
    background-color: var(--bg-panel);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
  }

  .sidebar-mode-bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 8px;
    border-bottom: 1px solid var(--border);
    background-color: var(--bg-panel);
  }

  .sidebar-mode-btn {
    flex: 1;
    padding: 6px 8px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-muted);
    cursor: pointer;
  }

  .sidebar-mode-btn.active {
    background-color: var(--bg-card);
    border-color: var(--border);
    color: var(--ink);
  }

  .sidebar-collapse-btn {
    width: 28px;
    height: 28px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg-panel);
    color: var(--ink-muted);
    font-size: 16px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sidebar-collapse-btn:hover {
    color: var(--ink);
    border-color: var(--ink);
  }

  .sidebar-expand-tab {
    position: fixed;
    left: 10px;
    top: 62px;
    z-index: 30;
    width: 32px;
    height: 36px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg-panel);
    color: var(--ink);
    font-size: 18px;
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
    cursor: pointer;
  }

  .cat-bar {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
    background-color: var(--bg-panel);
  }

  .cat-bar button {
    border: none;
    border-radius: 6px;
    padding: 6px 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
    background: transparent;
    cursor: pointer;
  }

  .cat-bar button.active {
    background-color: var(--peach-banner);
    color: var(--ink);
  }

  .palette-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    align-content: start;
    gap: 8px;
    padding: 10px;
    background-color: var(--bg-canvas);
    overflow-y: auto;
  }

  .palette-tile {
    padding: 10px 6px 8px;
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    cursor: grab;
    transition: border-color 0.12s ease, transform 0.12s ease;
  }

  .palette-tile:hover {
    border-color: var(--blue);
    transform: translateY(-1px);
  }

  .tile-drawing {
    display: block;
  }

  .custom-tile {
    border-width: 1.5px;
  }

  .tile-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink);
  }

  /* BOARD INSPECTOR CARDS */
  .expression-list {
    flex: 1;
    overflow-y: auto;
  }

  .expr-card {
    display: flex;
    border-bottom: 1px solid var(--border);
    background-color: var(--bg-panel);
    min-height: 62px;
  }

  .expr-card.selected {
    background-color: #f8fbff;
  }

  .expr-card.blown-card {
    background-color: #fef2f2;
  }

  .expr-gutter {
    width: 28px;
    min-width: 28px;
    border: none;
    border-right: 1px solid var(--border);
    border-radius: 0;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .expr-body {
    flex: 1;
    min-width: 0;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
  }

  .expr-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px;
  }

  .expr-equation {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 16px;
    font-weight: 700;
  }

  .expr-val {
    color: var(--blue);
    font-size: 16px;
    font-weight: 700;
  }

  .blown-badge {
    background-color: var(--red);
    color: #ffffff;
    font-size: 15px;
    font-weight: 700;
    padding: 1px 8px;
    border-radius: 5px;
  }

  .overload-badge {
    background-color: var(--orange);
    color: #ffffff;
    font-size: 15px;
    font-weight: 700;
    padding: 1px 8px;
    border-radius: 5px;
  }

  .mini-repair-btn,
  .fix-pill-btn {
    background-color: var(--green);
    color: #ffffff;
    border: none;
    font-size: 15px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 5px;
    cursor: pointer;
  }

  .physics-mode-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .mode-select {
    border-color: var(--ink);
    background-color: #fff9f5;
  }

  .bit-toggle {
    padding: 2px 9px;
    font-size: 15px;
    font-weight: 700;
    border-radius: 5px;
    background-color: var(--bg-card);
  }

  .bit-toggle.high {
    background-color: var(--blue);
    color: #ffffff;
    border-color: var(--blue);
  }

  .fpga-tag {
    background-color: var(--purple);
    color: #ffffff;
    border-color: var(--purple);
  }

  .expr-right {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .telemetry-pill {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink-muted);
    background-color: var(--bg-card);
    padding: 2px 8px;
    border-radius: 5px;
  }

  .icon-action {
    width: 28px;
    height: 28px;
    padding: 0;
    font-size: 15px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 5px;
  }

  .slider-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .param2-label {
    font-size: 15px;
    color: var(--ink-muted);
    min-width: 85px;
  }

  /* CANVAS & INTERACTIVE TUTORIAL DOCK */
  .canvas-stage {
    flex: 1;
    height: 100%;
    position: relative;
    display: flex;
    background-color: var(--bg-canvas);
  }

  .pane-2d {
    flex: 1.25;
    height: 100%;
    position: relative;
    overflow: hidden;
  }

  .pane-3d {
    flex: 1;
    height: 100%;
    position: relative;
    overflow: hidden;
    border-left: 1.5px solid var(--border);
  }

  /* GUIDED TUTORIAL DOCK AT TOP OF CANVAS */

















  .canvas-top-bar {
    position: absolute;
    top: 12px;
    left: 14px;
    right: 14px;
    z-index: 18;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    pointer-events: none;
  }

  .canvas-top-bar.shifted-down {
    top: 162px;
  }

  .canvas-top-pills {
    display: flex;
    gap: 6px;
    pointer-events: auto;
  }

  .selected-toolbar {
    background-color: var(--bg-panel);
    border: 1.5px solid var(--blue);
    border-radius: 8px;
    padding: 4px 8px;
    display: flex;
    align-items: center;
    gap: 6px;
    pointer-events: auto;
  }

  .sel-title {
    font-size: 15px;
    font-weight: 700;
    color: var(--blue);
    padding: 0 6px;
  }

  .sel-btn {
    padding: 4px 9px;
    font-size: 15px;
    font-weight: 700;
    border-radius: 5px;
  }

  .danger-text {
    color: var(--red);
  }

  .mini-pill {
    padding: 5px 11px;
    font-size: 15px;
    font-weight: 700;
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 6px;
  }

  .mini-pill.active {
    background-color: var(--blue);
    color: #ffffff;
    border-color: var(--blue);
  }

  .open-3d-tab {
    pointer-events: auto;
    padding: 7px 14px;
    font-size: 15.5px;
    font-weight: 700;
    background-color: var(--ink);
    color: #ffffff;
    border: none;
    border-radius: 6px;
  }

  .open-3d-tab:hover {
    background-color: var(--orange);
    color: #ffffff;
  }

  .canvas-3d {
    width: 100%;
    height: 100%;
    display: block;
    cursor: grab;
  }

  .canvas-3d:active {
    cursor: grabbing;
  }

  .controls-3d {
    position: absolute;
    top: 12px;
    right: 12px;
    display: flex;
    gap: 5px;
    background-color: var(--bg-panel);
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 8px;
  }

  .controls-3d button {
    border: none;
    padding: 4px 10px;
    font-size: 15px;
    font-weight: 700;
  }

  .close-3d-btn {
    background-color: var(--ink) !important;
    color: #ffffff !important;
    border-radius: 5px !important;
  }

  .inspector-3d {
    position: absolute;
    bottom: 16px;
    left: 16px;
    max-width: 310px;
    background-color: var(--bg-panel);
    border: 1.5px solid var(--blue);
    border-radius: 8px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    z-index: 20;
  }

  .insp-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 15.5px;
  }

  .insp-desc {
    font-size: 15px;
    line-height: 1.35;
    color: var(--ink-muted);
  }

  .insp-metrics {
    display: flex;
    gap: 10px;
    font-size: 15px;
    font-weight: 700;
    color: var(--blue);
  }

  /* SUBPAGE FULL-SCREEN 2-COLUMN LAYOUT */
  .subpage-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    padding: 16px;
    width: 100%;
    height: calc(100vh - 54px);
    background-color: var(--bg-canvas);
    overflow-y: auto;
  }

  .subpage-card {
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-y: auto;
  }

  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 17px;
    font-weight: 700;
    background-color: var(--peach-banner);
    padding: 9px 14px;
    border-radius: 6px;
  }

  .ide-tabs {
    display: flex;
    gap: 6px;
  }

  .code-editor {
    flex: 1;
    min-height: 290px;
    width: 100%;
    padding: 12px;
    font-family: "Calibri", "Carlito", monospace;
    font-size: 16px;
    font-weight: 600;
    line-height: 1.45;
    background-color: #1f2328;
    color: #f0f3f6;
    border: 1px solid var(--border);
    border-radius: 8px;
    resize: none;
    user-select: text;
  }

  .compiler-status {
    padding: 9px 12px;
    background-color: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: 15px;
    font-weight: 700;
    color: var(--green);
  }

  .reg-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .reg-box {
    background-color: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .reg-name {
    font-size: 15px;
    color: var(--ink-muted);
    font-weight: 700;
  }

  .reg-val {
    font-size: 18px;
    font-weight: 700;
    color: var(--blue);
  }

  /* STRESS LAB */
  .stress-sliders {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 8px 4px;
  }

  .stress-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 16px;
    font-weight: 700;
  }

  .stress-table {
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }

  .stress-item {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background-color: var(--bg-card);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .stress-item.blown-row {
    background-color: #fef2f2;
    border-color: var(--red);
  }

  .stress-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 15.5px;
  }

  .stress-pct {
    font-size: 15px;
    font-weight: 700;
    color: var(--ink-muted);
  }

  .stress-bar-bg {
    width: 100%;
    height: 8px;
    background-color: var(--border);
    border-radius: 4px;
    overflow: hidden;
  }

  .stress-bar-fill {
    height: 100%;
    transition: width 0.15s ease;
  }





  .schematic-svg {
    width: 100%;
    height: 100%;
    display: block;
    cursor: grab;
  }

  .schematic-svg:active {
    cursor: grabbing;
  }

  .comp-group {
    cursor: move;
  }

  .pin-pad {
    cursor: crosshair;
  }

  .wire-hit {
    cursor: pointer;
  }

  .bottom-left-dock {
    position: absolute;
    bottom: 16px;
    left: 16px;
    z-index: 22;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .zoom-controls {
    display: flex;
    gap: 2px;
    background-color: var(--bg-panel);
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
  }

  .zoom-controls button {
    border: none;
    background: transparent;
    padding: 4px 10px;
    font-size: 13px;
    font-weight: 600;
    border-radius: 5px;
    cursor: pointer;
  }

  .zoom-controls button:hover {
    background: var(--bg-card);
  }

  .view-menu-wrap {
    position: relative;
  }

  .view-menu-btn {
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 7px 12px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
    cursor: pointer;
  }

  .view-menu-btn.active,
  .view-menu-btn:hover {
    border-color: var(--blue);
    color: var(--blue);
  }

  .view-popover {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    width: 200px;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    z-index: 40;
  }

  .view-pop-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    border: none;
    background: transparent;
    padding: 7px 9px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink);
    cursor: pointer;
  }

  .view-pop-row:hover {
    background: var(--bg-card);
  }

  .view-pop-row.on span:last-child {
    color: var(--blue);
  }

  .view-speed-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 9px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
  }

  .view-speed-row input[type="range"] {
    width: 76px;
    accent-color: var(--blue);
    cursor: pointer;
  }

  .menu-section-label {
    padding: 6px 10px 4px;
    font-size: 11px;
    font-weight: 700;
    color: var(--ink-subtle);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .menu-mode-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 2px 8px 6px;
  }

  .menu-mode-row button {
    padding: 4px 6px;
    font-size: 11.5px;
    font-weight: 600;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg-card);
    color: var(--ink-muted);
    cursor: pointer;
  }

  .menu-mode-row button.active {
    background: var(--blue);
    border-color: var(--blue);
    color: #ffffff;
  }

  .menu-divider {
    height: 1px;
    background: var(--border);
    margin: 4px 0;
  }

  .menu-danger {
    color: var(--red) !important;
  }

  .first-hint-pill {
    position: absolute;
    bottom: 18px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 20;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid var(--border);
    border-radius: 999px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);
    padding: 6px 14px;
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 12.5px;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  .first-hint-pill strong {
    color: var(--ink);
  }

  .hint-close {
    border: none;
    background: transparent;
    color: var(--ink-subtle);
    font-size: 12px;
    cursor: pointer;
    padding: 0 2px;
  }

  .hint-close:hover {
    color: var(--ink);
  }

  .scope-card {
    position: absolute;
    bottom: 16px;
    right: 16px;
    width: 342px;
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 15;
    transition: right 0.18s ease;
  }

  .scope-card.over-2d {
    right: calc(44.5% + 16px);
  }

  .scope-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .scope-traces {
    display: flex;
    flex-wrap: nowrap;
    overflow-x: auto;
    gap: 6px;
    flex: 1;
    min-width: 0;
  }

  .trace-pill {
    font-size: 15px;
    font-weight: 700;
    color: #ffffff;
    padding: 2px 8px;
    border-radius: 5px;
  }

  .chip-preview-box {
    background-color: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 6px;
  }

  .profile-row,
  .template-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .prof-btn {
    padding: 8px 10px;
    font-size: 15px;
    font-weight: 700;
  }

  .prof-btn.active {
    background-color: var(--peach-banner);
    border-color: var(--ink);
  }

  .lut-grid {
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
    flex: 1;
    display: flex;
    flex-direction: column;
  }

  .lut-head {
    display: grid;
    grid-template-columns: 1fr 90px 90px;
    background-color: var(--bg-card);
    padding: 6px 12px;
    font-size: 15px;
    font-weight: 700;
    border-bottom: 1px solid var(--border);
  }

  .lut-rows {
    max-height: 220px;
    overflow-y: auto;
  }

  .lut-row {
    display: grid;
    grid-template-columns: 1fr 90px 90px;
    align-items: center;
    padding: 4px 12px;
    border-bottom: 1px solid var(--border);
    font-size: 15px;
  }

  .lut-row.active-addr {
    background-color: #fff4ec;
  }

  .addr-bits {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0.08em;
  }

  .lut-cell {
    width: 54px;
    height: 28px;
    font-size: 15px;
    font-weight: 700;
    background-color: var(--bg-card);
  }

  .lut-cell.one {
    background-color: var(--blue);
    color: #ffffff;
    border-color: var(--blue);
  }

  .foundry-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .foundry-row input[type="text"] {
    flex: 1;
    padding: 7px 10px;
    font-size: 16px;
    font-weight: 700;
  }

  .color-swatches {
    display: flex;
    gap: 5px;
  }

  .swatch-btn {
    width: 22px;
    height: 22px;
    border-radius: 50%;
  }

  .swatch-btn.active {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }

  /* GLOSSARY SUBPAGE */
  .glossary-page {
    padding: 16px;
    width: 100%;
    height: calc(100vh - 54px);
    background-color: var(--bg-canvas);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .fpga-explainer-card {
    background-color: var(--bg-panel);
    border: 1.5px solid var(--purple);
    border-radius: 10px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .fpga-explainer-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 16px;
    line-height: 1.45;
  }

  .glossary-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .glossary-search {
    flex: 1;
    min-width: 260px;
    padding: 8px 12px;
    font-size: 15.5px;
    border: 1px solid var(--border);
    border-radius: 6px;
    user-select: text;
  }

  .glossary-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
    gap: 12px;
  }

  .glossary-card {
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .glossary-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 16px;
  }

  .glossary-badge {
    background-color: var(--peach-banner);
    padding: 2px 8px;
    border-radius: 5px;
    font-size: 15px;
    font-weight: 700;
  }

  .glossary-desc {
    font-size: 15.5px;
    line-height: 1.4;
    color: var(--ink-muted);
  }

  .glossary-analogy {
    font-size: 15px;
    line-height: 1.4;
    color: var(--ink);
  }

  .math-pill {
    background-color: #f4f5f7;
    border-left: 3px solid var(--blue);
    padding: 5px 10px;
    font-size: 16px;
    font-weight: 700;
    color: var(--ink);
    border-radius: 4px;
  }

  .glossary-pins {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pin-chip {
    background-color: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 2px 8px;
    font-size: 15px;
  }

  .export-wrap {
    position: relative;
  }

  .export-menu {
    position: absolute;
    top: 40px;
    right: 0;
    z-index: 80;
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 165px;
  }

  .export-menu button {
    border: none;
    text-align: left;
    padding: 6px 10px;
    font-size: 15px;
  }

  .ai-bar {
    position: absolute;
    bottom: 16px;
    left: 155px;
    right: 374px;
    z-index: 16;
    display: flex;
    align-items: center;
    gap: 6px;
    background-color: var(--bg-panel);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    padding: 5px 8px;
  }

  .ai-bar input {
    flex: 1;
    border: none;
    padding: 4px 8px;
    font-size: 15px;
    user-select: text;
  }

  .ai-bar button {
    padding: 4px 12px;
    background-color: var(--ink);
    color: #ffffff;
    border: none;
    border-radius: 5px;
    font-size: 15px;
    font-weight: 700;
  }

  .status-toast {
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 120;
    background-color: var(--ink);
    color: var(--peach-banner);
    padding: 8px 16px;
    border-radius: 8px;
    font-size: 15.5px;
    font-weight: 700;
  }

  .ai-modes {
    display: flex;
    gap: 3px;
  }

  .ai-modes button {
    padding: 3px 7px;
    font-size: 15px;
    font-weight: 700;
    border: 1px solid var(--border);
    background-color: var(--bg-card);
    color: var(--ink);
  }

  .ai-modes button.active {
    background-color: var(--blue);
    color: #ffffff;
    border-color: var(--blue);
  }

  .ai-ask-btn {
    padding: 4px 12px;
    background-color: var(--ink);
    color: #ffffff;
    border: none;
    border-radius: 5px;
    font-size: 15px;
    font-weight: 700;
  }

  .ai-reply-card {
    position: absolute;
    bottom: 66px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 22;
    width: min(520px, calc(100% - 380px));
    background-color: var(--bg-panel);
    border: 1.5px solid var(--blue);
    border-radius: 8px;
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .ai-reply-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 16px;
  }

  .ai-reply-body {
    font-size: 15px;
    line-height: 1.45;
    color: var(--ink-muted);
  }

  .stress-3d-box {
    height: 230px;
    min-height: 230px;
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
    background-color: #f0f2f5;
  }

  .labs-page {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 36px 24px 64px;
    background: var(--bg-canvas);
    color: var(--ink);
  }

  .labs-container {
    max-width: 920px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  .labs-header h1 {
    margin: 0 0 6px;
    font-size: 28px;
    font-weight: 700;
    color: var(--ink);
  }

  .labs-header p {
    margin: 0;
    font-size: 14px;
    color: var(--ink-muted);
  }

  .labs-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 16px;
  }

  .lab-card {
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .lab-card h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    color: var(--ink);
  }

  .lab-card p {
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--ink-muted);
    flex: 1;
  }

  .lab-launch-btn {
    align-self: flex-start;
    margin-top: 6px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
    cursor: pointer;
  }

  .lab-launch-btn:hover {
    border-color: var(--blue);
    color: var(--blue);
  }

  .lab-launch-btn.primary {
    background: var(--blue);
    border-color: var(--blue);
    color: #ffffff;
  }

  .lab-launch-btn.primary:hover {
    filter: brightness(1.08);
    color: #ffffff;
  }

  .home-page {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 32px 20px;
    background: var(--bg-canvas);
    color: var(--ink);
  }

  .home-center {
    width: 100%;
    max-width: 520px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 14px;
  }

  .home-hero-svg {
    width: 280px;
    height: auto;
    margin-bottom: 4px;
  }

  .home-title {
    margin: 0;
    font-size: 32px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
  }

  .home-subtitle {
    margin: -6px 0 4px;
    font-size: 14px;
    color: var(--ink-muted);
  }

  .home-cta-row {
    display: flex;
    gap: 10px;
    width: 100%;
    justify-content: center;
    flex-wrap: wrap;
  }

  .home-primary-btn {
    background: var(--blue);
    color: #ffffff;
    border: none;
    border-radius: 5px;
    padding: 9px 20px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .home-primary-btn:hover {
    filter: brightness(1.08);
  }

  .home-secondary-btn {
    background: var(--bg-panel);
    color: var(--ink);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 9px 16px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .home-secondary-btn:hover {
    border-color: var(--blue);
    color: var(--blue);
  }

  .home-tutorial-btn {
    background: var(--peach-banner);
    color: var(--ink);
    border: 1px solid var(--peach-border);
    border-radius: 5px;
    padding: 9px 16px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .home-tutorial-btn:hover {
    background: var(--peach-hover);
  }

  .home-quick-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 4px;
  }

  .home-chip {
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
    cursor: pointer;
  }

  .home-chip:hover {
    border-color: var(--blue);
    color: var(--blue);
  }

  .speed-slider-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 12px;
    font-weight: 700;
    color: var(--ink-muted);
    pointer-events: auto;
  }

  .speed-slider-pill input[type="range"] {
    width: 56px;
    accent-color: var(--blue);
    cursor: pointer;
  }

  .bom-card {
    position: fixed;
    bottom: 20px;
    left: 280px;
    width: 320px;
    max-height: 280px;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(31, 35, 40, 0.12);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 60;
  }

  .bom-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
  }

  .bom-summary {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--ink-muted);
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }

  .bom-list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .bom-row {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 8px;
    font-size: 12px;
    color: var(--ink);
  }

  .about-page {
    padding: 28px;
    width: 100%;
    height: calc(100vh - 54px);
    background-color: var(--bg-canvas);
    overflow-y: auto;
    display: flex;
    justify-content: center;
    align-items: flex-start;
  }

  .about-card {
    max-width: 720px;
    background-color: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .about-card h1 {
    font-size: 24px;
    font-weight: 700;
  }

  .about-card p {
    font-size: 16px;
    line-height: 1.55;
    color: var(--ink);
  }

  .about-actions {
    display: flex;
    gap: 10px;
    margin-top: 6px;
  }

  .formula-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
    margin: 4px 0;
  }

  .formula-box {
    background-color: var(--bg-card);
    border: 1px solid var(--border);
    border-left: 3.5px solid var(--blue);
    border-radius: 8px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .formula-title {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink-muted);
    text-transform: uppercase;
  }

  .formula-math {
    font-family: "Cambria Math", "Times New Roman", Georgia, serif;
    font-size: 19px;
    font-weight: 700;
    color: var(--ink);
  }

  .formula-note {
    font-size: 14px;
    color: var(--ink-muted);
  }

  .shortcuts-shade {
    position: fixed;
    inset: 0;
    background: rgba(23, 25, 28, 0.45);
    display: grid;
    place-items: center;
    z-index: 120;
  }

  .shortcuts-card {
    background: #ffffff;
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px 20px;
    width: min(380px, calc(100vw - 32px));
    box-shadow: 0 16px 40px rgba(15, 23, 42, 0.18);
  }

  .shortcuts-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
    font-size: 15px;
  }

  .shortcuts-grid {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 8px 14px;
    align-items: center;
    font-size: 13px;
    color: var(--ink-muted);
  }

  .shortcuts-grid kbd {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 3px 7px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink);
    white-space: nowrap;
  }

  /* CRISP LIGHT INSPECTOR HOVER CARD */
  .hover-hud {
    position: fixed;
    z-index: 100;
    max-width: 310px;
    background-color: #ffffff;
    color: var(--ink);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
    padding: 12px 14px;
    pointer-events: none;
  }

  .hud-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
    margin-bottom: 4px;
  }

  .hud-detail {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ink);
  }

  .hud-subdetail {
    margin-top: 5px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--ink-muted);
  }

  /* VERIFIED REPAIR REPORT CARD */
  .repair-report-card {
    position: fixed;
    top: 62px;
    right: 16px;
    width: 360px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 96px);
    overflow-y: auto;
    background: #ffffff;
    border: 1px solid var(--border);
    border-left: 4px solid var(--green);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 90;
  }

  .repair-report-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    font-size: 13.5px;
  }

  .repair-report-top strong.ok-head {
    color: var(--green);
  }

  .repair-why {
    margin: 0;
    font-size: 12px;
    color: #b91c1c;
    background: #fef2f2;
    border-radius: 6px;
    padding: 6px 8px;
    line-height: 1.4;
  }

  .repair-summary {
    margin: 0;
    font-size: 12.5px;
    color: var(--ink);
    line-height: 1.45;
  }

  .repair-changes {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .repair-chip {
    font-size: 11.5px;
    font-weight: 700;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 3px 8px;
    color: var(--ink);
  }

  .repair-verify {
    font-size: 12px;
    font-weight: 600;
    color: #166534;
    background: #f0fdf4;
    border: 1px solid #bbf7d0;
    border-radius: 6px;
    padding: 6px 8px;
    line-height: 1.4;
  }

  .repair-alts {
    border-top: 1px solid var(--border);
    padding-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .repair-alts-title {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--ink-muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .repair-alt-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 8px;
    background: var(--bg-canvas);
    border: 1px solid var(--border);
    border-radius: 7px;
  }

  .repair-alt-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
    color: var(--ink-muted);
    line-height: 1.35;
  }

  .repair-alt-info strong {
    color: var(--ink);
    font-size: 12.5px;
  }

  .repair-alt-ver {
    font-size: 11px;
    color: var(--blue);
  }

  .repair-footer {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding-top: 4px;
  }

  /* GLOSSARY HOW THINGS WORK CONCEPTS */
  .concepts-list {
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-width: 860px;
  }

  .concept-card {
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .concept-card h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    color: var(--ink);
  }

  .concept-tldr {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--blue);
    line-height: 1.45;
  }

  .concept-body {
    margin: 0;
    font-size: 13.5px;
    color: var(--ink);
    line-height: 1.6;
  }

  .concept-example {
    font-size: 12.5px;
    color: var(--ink-muted);
    background: var(--bg-canvas);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 10px 12px;
    line-height: 1.5;
  }

  .glossary-role {
    margin: 0;
    font-size: 13px;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .glossary-tip {
    font-size: 12px;
    color: var(--ink);
    background: var(--bg-canvas);
    border-left: 3px solid var(--blue);
    padding: 6px 10px;
    border-radius: 4px;
    line-height: 1.4;
  }

  .hud-alert {
    margin-top: 7px;
    padding: 6px 8px;
    border-radius: 6px;
    background-color: #fef2f2;
    border: 1px solid #fecaca;
    color: #b91c1c;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.35;
  }

  .hud-metrics {
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px solid var(--border);
    font-size: 11.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--blue);
  }

  .seg-group {
    display: inline-flex;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 2px;
    pointer-events: auto;
  }

  .seg-btn {
    border: none;
    background: transparent;
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-muted);
    cursor: pointer;
  }

  .seg-btn.active {
    background: var(--bg-panel);
    color: var(--ink);
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
  }

  .selected-dock {
    position: absolute;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 24;
    background: rgba(255, 255, 255, 0.96);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
    padding: 7px 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 32px);
    flex-wrap: wrap;
  }

  .sel-val {
    font-size: 12.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--blue);
    min-width: 52px;
  }

  .sel-slider {
    width: 96px;
    accent-color: var(--blue);
    cursor: pointer;
  }

  /* MOBILE & TABLET RESPONSIVE LAYOUT */
  @media (max-width: 820px) {
    .peach-banner {
      height: auto;
      min-height: 48px;
      padding: 6px 8px;
      gap: 6px;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: none;
    }

    .peach-banner::-webkit-scrollbar {
      display: none;
    }

    .workspace {
      flex-direction: column-reverse;
      height: calc(100vh - 50px);
    }

    .sidebar-expand-tab {
      top: 176px;
      height: 44px;
    }

    .desmos-sidebar {
      position: absolute;
      inset: 50px 0 0;
      width: auto;
      min-width: 0;
      height: auto;
      border-right: none;
      z-index: 40;
    }

    .palette-grid {
      grid-template-columns: repeat(3, 1fr);
      max-height: none;
      padding: 6px;
      gap: 5px;
    }

    .canvas-stage {
      flex: 1;
      min-height: 50vh;
      flex-direction: column;
    }

    .canvas-top-bar {
      top: 6px;
      left: 6px;
      right: 6px;
      gap: 4px;
    }

    .canvas-top-pills {
      flex-wrap: wrap;
      gap: 4px;
    }

    .mini-pill,
    .sel-btn,
    .open-3d-tab {
      padding: 4px 8px;
      font-size: 13.5px;
    }

    .ai-bar {
      left: 8px;
      right: 8px;
      bottom: 8px;
      padding: 4px 6px;
      flex-wrap: wrap;
      gap: 4px;
    }

    .ai-bar input {
      min-width: 110px;
    }

    .ai-reply-card {
      width: calc(100% - 16px);
      bottom: 62px;
      max-height: 36vh;
      overflow-y: auto;
    }

    .zoom-controls {
      bottom: 62px;
      left: 8px;
    }

    .scope-card,
    .scope-card.over-2d {
      width: min(220px, calc(100% - 115px));
      bottom: 62px;
      right: 8px;
      padding: 6px;
      gap: 4px;
    }

    .scope-card canvas {
      height: 76px;
    }

    .tut-dock-body {
      flex-wrap: wrap;
      gap: 6px;
    }

    .subpage-grid {
      grid-template-columns: 1fr;
      height: auto;
      min-height: calc(100vh - 50px);
      padding: 10px;
      gap: 12px;
    }

    .physics-mode-row {
      grid-template-columns: 1fr;
    }

    .glossary-page {
      padding: 10px;
      height: auto;
      min-height: calc(100vh - 50px);
    }

    .glossary-grid {
      grid-template-columns: 1fr;
    }

    .labs-page {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 36px 24px 64px;
      background: var(--bg-canvas);
      color: var(--ink);
    }

    .labs-container {
      max-width: 920px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }

    .labs-header h1 {
      margin: 0 0 6px;
      font-size: 28px;
      font-weight: 700;
      color: var(--ink);
    }

    .labs-header p {
      margin: 0;
      font-size: 14px;
      color: var(--ink-muted);
    }

    .labs-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 16px;
    }

    .lab-card {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .lab-card h2 {
      margin: 0;
      font-size: 17px;
      font-weight: 700;
      color: var(--ink);
    }

    .lab-card p {
      margin: 0;
      font-size: 13px;
      line-height: 1.45;
      color: var(--ink-muted);
      flex: 1;
    }

    .lab-launch-btn {
      align-self: flex-start;
      margin-top: 6px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 700;
      color: var(--ink);
      cursor: pointer;
    }

    .lab-launch-btn:hover {
      border-color: var(--blue);
      color: var(--blue);
    }

    .lab-launch-btn.primary {
      background: var(--blue);
      border-color: var(--blue);
      color: #ffffff;
    }

    .lab-launch-btn.primary:hover {
      filter: brightness(1.08);
      color: #ffffff;
    }

    .home-page {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 32px 20px;
      background: var(--bg-canvas);
      color: var(--ink);
    }

    .home-center {
      width: 100%;
      max-width: 520px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 14px;
    }

    .home-hero-svg {
      width: 280px;
      height: auto;
      margin-bottom: 4px;
    }

    .home-title {
      margin: 0;
      font-size: 32px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--ink);
    }

    .home-subtitle {
      margin: -6px 0 4px;
      font-size: 14px;
      color: var(--ink-muted);
    }

    .home-cta-row {
      display: flex;
      gap: 10px;
      width: 100%;
      justify-content: center;
      flex-wrap: wrap;
    }

    .home-primary-btn {
      background: var(--blue);
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 10px 24px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }

    .home-primary-btn:hover {
      filter: brightness(1.08);
    }

    .home-secondary-btn {
      background: var(--bg-panel);
      color: var(--ink);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 18px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }

    .home-secondary-btn:hover {
      border-color: var(--blue);
      color: var(--blue);
    }

    .home-tutorial-btn {
      background: var(--peach-banner);
      color: var(--ink);
      border: 1px solid var(--peach-border);
      border-radius: 8px;
      padding: 10px 18px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }

    .home-tutorial-btn:hover {
      background: var(--peach-hover);
    }

    .home-quick-row {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-top: 4px;
    }

    .home-chip {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 6px 14px;
      font-size: 12px;
      font-weight: 600;
      color: var(--ink-muted);
      cursor: pointer;
    }

    .home-chip:hover {
      border-color: var(--blue);
      color: var(--blue);
    }

    .home-footer-desc {
      margin: 8px 0 0;
      max-width: 440px;
      font-size: 12px;
      line-height: 1.45;
      color: var(--ink-subtle);
    }

    .speed-slider-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 12px;
    font-weight: 700;
    color: var(--ink-muted);
    pointer-events: auto;
  }

  .speed-slider-pill input[type="range"] {
    width: 56px;
    accent-color: var(--blue);
    cursor: pointer;
  }

  .bom-card {
    position: fixed;
    bottom: 20px;
    left: 280px;
    width: 320px;
    max-height: 280px;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(31, 35, 40, 0.12);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 60;
  }

  .bom-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 700;
    color: var(--ink);
  }

  .bom-summary {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--ink-muted);
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }

  .bom-list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .bom-row {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 8px;
    font-size: 12px;
    color: var(--ink);
  }

  .about-page {
      padding: 12px;
      height: auto;
      min-height: calc(100vh - 50px);
    }

    .about-card {
      padding: 16px;
    }

    .about-actions {
      flex-wrap: wrap;
    }
  }
</style>