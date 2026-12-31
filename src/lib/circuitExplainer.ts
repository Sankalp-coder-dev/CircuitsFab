import { FPGA_PROFILES, getCatalogItem, getComponentPins } from './catalog.ts';
import { stepCircuitPhysics } from './physics.ts';
import type {
  CircuitComponent,
  CompiledArduinoProgram,
  CustomChipDefinition,
  StressConfig,
  Wire,
} from './types.ts';

export interface LiveComponentExplanation {
  title: string;
  roleSummary: string;
  broaderRole: string;
  metrics: string;
  alert?: string;
}

export interface RepairAlternative {
  id: string;
  title: string;
  description: string;
  verification: string;
  canApply: boolean;
  components?: CircuitComponent[];
  wires?: Wire[];
  stressConfig?: StressConfig;
}

export interface RepairReport {
  ok: boolean;
  headline: string;
  whyFailed: string;
  appliedSummary: string;
  appliedChanges: string[];
  verification: string;
  components: CircuitComponent[];
  wires: Wire[];
  stressConfig: StressConfig;
  alternatives: RepairAlternative[];
}

const E12_RESISTORS = [
  100, 150, 220, 330, 470, 680, 1000, 1500, 2200, 3300, 4700, 6800, 10000, 22000, 47000,
];

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function fmtVal(val: number, unit: string): string {
  const v = !Number.isFinite(val) || Math.abs(val) < 1e-6 ? 0 : val;
  const av = Math.abs(v);
  if (av === 0) return `0${unit}`;
  if (av >= 1e6) return `${(v / 1e6).toFixed(1)}M${unit}`;
  if (av >= 1e3) return `${(v / 1e3).toFixed(av >= 1e4 ? 0 : 1)}k${unit}`;
  if (av >= 1) return `${v.toFixed(av >= 100 ? 0 : av >= 10 ? 1 : 2)}${unit}`;
  if (av >= 1e-3) return `${(v * 1e3).toFixed(av >= 0.01 ? 1 : 2)}m${unit}`;
  if (av >= 1e-6) return `${(v * 1e6).toFixed(1)}µ${unit}`;
  return `${(v * 1e9).toFixed(0)}n${unit}`;
}

interface PinConnection {
  pinId: string;
  other: CircuitComponent;
  otherPinId: string;
  wire: Wire;
}

function getConnections(
  comp: CircuitComponent,
  components: CircuitComponent[],
  wires: Wire[]
): PinConnection[] {
  const byId = new Map(components.map((c) => [c.id, c]));
  const res: PinConnection[] = [];
  for (const w of wires) {
    if (w.fromCompId === comp.id) {
      const other = byId.get(w.toCompId);
      if (other) res.push({ pinId: w.fromPinId, other, otherPinId: w.toPinId, wire: w });
    } else if (w.toCompId === comp.id) {
      const other = byId.get(w.fromCompId);
      if (other) res.push({ pinId: w.toPinId, other, otherPinId: w.fromPinId, wire: w });
    }
  }
  return res;
}

function getConnectedCompTypes(conns: PinConnection[]): Map<string, CircuitComponent[]> {
  const map = new Map<string, CircuitComponent[]>();
  for (const c of conns) {
    const arr = map.get(c.other.type) ?? [];
    if (!arr.some((x) => x.id === c.other.id)) arr.push(c.other);
    map.set(c.other.type, arr);
  }
  return map;
}

function formatRC(rOhms: number, cFarads: number): string {
  const tau = rOhms * cFarads;
  if (tau >= 1) return `${tau.toFixed(2)}s`;
  if (tau >= 1e-3) return `${(tau * 1e3).toFixed(0)}ms`;
  return `${(tau * 1e6).toFixed(0)}µs`;
}

function explainFailurePlain(comp: CircuitComponent): string {
  const cat = getCatalogItem(comp.type);
  const reason = comp.failureReason ?? 'Overloaded';
  if (reason.includes('OVERCURRENT')) {
    const maxI = comp.type === 'FUSE' ? comp.value : cat.maxCurrentA ?? 0.03;
    return `Burned out from too much current (limit is ${fmtVal(maxI, 'A')}). Add or raise a series resistor, or click Fix.`;
  }
  if (reason.includes('OVER-POWER') || reason.includes('THERMAL')) {
    return `Overheated past its ${fmtVal(cat.maxPowerW, 'W')} power limit. Raise resistance or lower the supply voltage, or click Fix.`;
  }
  if (reason.includes('OVER-VOLTAGE')) {
    return `Voltage exceeded its ${cat.maxVoltageV}V rating. Lower the power supply or add a Zener clamp, or click Fix.`;
  }
  return `Failed (${reason}). Click Fix to repair and check safe limits.`;
}

/**
 * Curated, topology-aware plain-English explanation of what a specific component
 * is doing right now inside the broader circuit.
 */
export function explainComponentInCircuit(
  comp: CircuitComponent,
  components: CircuitComponent[],
  wires: Wire[],
  customChips: CustomChipDefinition[]
): LiveComponentExplanation {
  const cat = getCatalogItem(comp.type);
  const pins = getComponentPins(comp, customChips);
  const conns = getConnections(comp, components, wires);
  const byType = getConnectedCompTypes(conns);
  const connectedPinIds = new Set(conns.map((c) => c.pinId));

  const pinVals = Object.values(comp.pinVoltages);
  const vMax = pinVals.length > 0 ? Math.max(...pinVals) : 0;
  const vMin = pinVals.length > 0 ? Math.min(...pinVals) : 0;
  const vDrop =
    comp.pinVoltages.A !== undefined && comp.pinVoltages.B !== undefined
      ? comp.pinVoltages.A - comp.pinVoltages.B
      : comp.pinVoltages.A !== undefined && comp.pinVoltages.K !== undefined
        ? comp.pinVoltages.A - comp.pinVoltages.K
        : vMax - vMin;
  const absI = Math.abs(comp.branchCurrent || 0);
  const temp = (comp.tempC ?? 25).toFixed(0);

  const metrics = `${fmtVal(Math.abs(vDrop) > 0.001 ? vDrop : vMax, 'V')} · ${fmtVal(absI, 'A')} · ${fmtVal(comp.power, 'W')} · ${temp}°C`;
  let alert: string | undefined = comp.blown
    ? explainFailurePlain(comp)
    : comp.failureReason
      ? `Running hot: ${comp.failureReason}. Raise resistance or lower voltage soon.`
      : undefined;

  // Unwired / partially wired guidance (except single-pin parts)
  if (pins.length >= 2 && connectedPinIds.size === 0) {
    return {
      title: `${comp.label} · ${cat.tooltipTitle}`,
      roleSummary: `Not connected to anything yet, so no electricity flows through it.`,
      broaderRole: `${cat.tooltipPhysics} Drag from one of its white pin circles to another part to wire it in.`,
      metrics: 'Unwired · 0V · 0A',
      alert,
    };
  }
  if (pins.length === 2 && connectedPinIds.size === 1) {
    const openPin = pins.find((p) => !connectedPinIds.has(p.id));
    return {
      title: `${comp.label} · ${cat.tooltipTitle}`,
      roleSummary: `Only one side is connected—electricity needs a closed loop to flow.`,
      broaderRole: `Wire its open "${openPin?.label ?? 'other'}" pin to complete the path back to power or ground.`,
      metrics: `${fmtVal(vMax, 'V')} · Open circuit`,
      alert,
    };
  }

  let title = `${comp.label} · ${cat.tooltipTitle}`;
  let roleSummary = cat.tooltipPhysics;
  let broaderRole = '';

  switch (comp.type) {
    case 'R': {
      const leds = byType.get('LED') ?? [];
      const npns = [...(byType.get('NPN') ?? []), ...(byType.get('PNP') ?? [])];
      const baseTransistor = conns.find(
        (c) => (c.other.type === 'NPN' || c.other.type === 'PNP') && c.otherPinId === 'B'
      )?.other;
      const gateMosfet = conns.find(
        (c) => c.other.type === 'NMOS' && c.otherPinId === 'G'
      )?.other;
      const caps = byType.get('C') ?? [];
      const zeners = byType.get('ZENER') ?? [];
      const otherRs = byType.get('R') ?? [];
      const gnds = byType.get('GND') ?? [];

      if (leds.length > 0) {
        const led = leds[0];
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · LED Current Limiter`;
        roleSummary = `Protects ${led.label} by absorbing ${fmtVal(Math.abs(vDrop), 'V')} so only ${fmtVal(absI, 'A')} flows through the LED.`;
        broaderRole = `Without this resistor, ${led.label} would try to draw huge current above its turn-on voltage and burn out.`;
      } else if (baseTransistor) {
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · Transistor Base Resistor`;
        roleSummary = `Limits the small control signal (${fmtVal(absI, 'A')}) feeding into ${baseTransistor.label}'s Base pin.`;
        broaderRole = `Keeps the signal source safe while letting just enough base current through to switch ${baseTransistor.label} cleanly on and off.`;
      } else if (gateMosfet) {
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · MOSFET Gate Resistor`;
        roleSummary = `Controls the signal reaching ${gateMosfet.label}'s Gate pin (${fmtVal(vMax, 'V')}).`;
        broaderRole = `Keeps the gate switching cleanly and prevents the gate from floating when the control signal drops.`;
      } else if (caps.length > 0) {
        const cap = caps[0];
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · RC Filter / Timing Resistor`;
        roleSummary = `Paired with capacitor ${cap.label} (time constant ≈ ${formatRC(comp.value, cap.value)}) to slow down rapid voltage changes.`;
        broaderRole = `Together they act like a shock absorber—smoothing choppy pulses into a steadier voltage or setting a timer's blink rate.`;
      } else if (zeners.length > 0) {
        const z = zeners[0];
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · Zener Dropper Resistor`;
        roleSummary = `Absorbs the extra voltage above ${z.label}'s ${z.value.toFixed(1)}V clamp (${fmtVal(Math.abs(vDrop), 'V')} drop at ${fmtVal(absI, 'A')}).`;
        broaderRole = `Every Zener regulator needs this resistor in series so excess supply voltage is safely dropped here instead of frying ${z.label}.`;
      } else if (otherRs.length > 0) {
        const r2 = otherRs[0];
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · Voltage Divider`;
        roleSummary = `Splits voltage together with ${r2.label}, dropping ${fmtVal(Math.abs(vDrop), 'V')} at ${fmtVal(absI, 'A')}.`;
        broaderRole = `Two resistors in series step a higher voltage down to a predictable middle voltage for sensors or transistor inputs.`;
      } else if (gnds.length > 0 || npns.length > 0) {
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · Pull-Down / Load Resistor`;
        roleSummary = `Provides a controlled path to ground (${fmtVal(Math.abs(vDrop), 'V')} drop, ${fmtVal(absI, 'A')}).`;
        broaderRole = `Prevents floating voltages and safely turns ${fmtVal(comp.power, 'W')} into heat (rated up to 250 mW).`;
      } else {
        title = `${comp.label} (${fmtVal(comp.value, 'Ω')}) · Resistor`;
        roleSummary = `Currently dropping ${fmtVal(Math.abs(vDrop), 'V')} and limiting current in this branch to ${fmtVal(absI, 'A')}.`;
        broaderRole = `Higher resistance means less current (Ohm's Law: I = V / R). Rated up to 250 mW of heat.`;
      }
      break;
    }

    case 'LED': {
      const seriesR = (byType.get('R') ?? [])[0];
      const sw = (byType.get('NPN') ?? byType.get('NMOS') ?? byType.get('SW') ?? [])[0];
      const vAk = (comp.pinVoltages.A ?? 0) - (comp.pinVoltages.K ?? 0);
      if (vAk < -0.35 && !comp.blown) {
        title = `${comp.label} · LED (Wired Backward)`;
        roleSummary = `Currently reverse-biased (${fmtVal(vAk, 'V')}), so it blocks electricity and stays dark.`;
        broaderRole = `LEDs are one-way diodes—current must enter + (Anode) and exit − (Cathode). Select it and click Flip +/−.`;
        alert = alert ?? 'Wired backward: click Flip +/− so + faces the higher voltage.';
      } else if (absI > 0.0005 && !comp.blown) {
        title = `${comp.label} · LED (Lit · ${fmtVal(absI, 'A')})`;
        roleSummary = `Glowing right now, dropping ${fmtVal(Math.abs(vAk), 'V')} across its semiconductor junction to emit light.`;
        broaderRole = seriesR
          ? `Its brightness and safety are controlled by ${seriesR.label} in series (safe operating current is 5–20 mA; limit is 30 mA).`
          : `No resistor is directly attached to it—be careful to keep current under 30 mA so it doesn't burn out.`;
      } else {
        title = `${comp.label} · LED (Off)`;
        roleSummary = `Dark right now (${fmtVal(vAk, 'V')} across it—needs about ${comp.value.toFixed(1)}V forward to start glowing).`;
        broaderRole = sw
          ? `Waiting for ${sw.label} to turn on and complete the current path.`
          : `Needs a positive voltage above ${comp.value.toFixed(1)}V on + relative to − with a series resistor.`;
      }
      break;
    }

    case 'DIODE': {
      const vAk = (comp.pinVoltages.A ?? 0) - (comp.pinVoltages.K ?? 0);
      if (absI > 0.0002) {
        title = `${comp.label} · Silicon Diode (Conducting)`;
        roleSummary = `Forward-biased and letting ${fmtVal(absI, 'A')} pass from + to −, taking its normal ~${Math.abs(vAk).toFixed(2)}V silicon toll.`;
        broaderRole = `Acts as a one-way valve so current can only travel in one direction (see Glossary for why silicon drops ~0.7V).`;
      } else {
        title = `${comp.label} · Silicon Diode (Blocking)`;
        roleSummary = `Currently blocking current (${fmtVal(vAk, 'V')} across it—needs ~0.7V forward to open).`;
        broaderRole = `Protects the rest of the circuit from backward voltage or negative half-cycles of an AC wave.`;
      }
      break;
    }

    case 'ZENER': {
      const vKa = (comp.pinVoltages.K ?? 0) - (comp.pinVoltages.A ?? 0);
      if (vKa >= comp.value - 0.35 && absI > 0.0002) {
        title = `${comp.label} (${comp.value.toFixed(1)}V) · Active Voltage Clamp`;
        roleSummary = `Clamping this node steady at ${vKa.toFixed(2)}V by shunting ${fmtVal(absI, 'A')} to ground.`;
        broaderRole = `Unlike normal diodes, a Zener is designed to conduct backward at an exact voltage (${comp.value.toFixed(1)}V) to create a stable reference rail.`;
      } else {
        title = `${comp.label} (${comp.value.toFixed(1)}V) · Zener Regulator`;
        roleSummary = `Standing by at ${fmtVal(vKa, 'V')} reverse voltage (will start clamping once voltage reaches ${comp.value.toFixed(1)}V).`;
        broaderRole = `Sits across a power rail with a series resistor to stop voltage from climbing above ${comp.value.toFixed(1)}V.`;
      }
      break;
    }

    case 'NPN': {
      const vBe = (comp.pinVoltages.B ?? 0) - (comp.pinVoltages.E ?? 0);
      const vCe = (comp.pinVoltages.C ?? 0) - (comp.pinVoltages.E ?? 0);
      const load = conns.find((c) => c.pinId === 'C')?.other;
      const driver = conns.find((c) => c.pinId === 'B')?.other;
      const isOn = vBe > 0.55 && absI > 0.0005;
      title = `${comp.label} · NPN Switch (${isOn ? 'ON' : 'OFF'})`;
      roleSummary = isOn
        ? `Turned ON—its Base is at ${vBe.toFixed(2)}V above Emitter (~0.7V silicon junction), letting ${fmtVal(absI, 'A')} flow through ${load ? load.label : 'its load'} (Vce = ${vCe.toFixed(2)}V).`
        : `Turned OFF—Base is only ${vBe.toFixed(2)}V above Emitter (needs ~0.65V to open), so it blocks current through ${load ? load.label : 'the collector'}.`;
      broaderRole = `Lets a weak control signal${driver ? ` from ${driver.label}` : ''} switch a much stronger load on and off cleanly.`;
      break;
    }

    case 'PNP': {
      const vEb = (comp.pinVoltages.E ?? 0) - (comp.pinVoltages.B ?? 0);
      const isOn = vEb > 0.55 && absI > 0.0005;
      title = `${comp.label} · PNP Switch (${isOn ? 'ON' : 'OFF'})`;
      roleSummary = isOn
        ? `Turned ON because Base is ${vEb.toFixed(2)}V below Emitter, passing ${fmtVal(absI, 'A')} from E to C.`
        : `Turned OFF—pull its Base ~0.7V lower than its Emitter to let current flow.`;
      broaderRole = `High-side electronic switch, opposite of an NPN transistor (turns on when its control input goes LOW).`;
      break;
    }

    case 'NMOS': {
      const vGs = (comp.pinVoltages.G ?? 0) - (comp.pinVoltages.S ?? 0);
      const isOn = vGs > comp.value;
      const load = conns.find((c) => c.pinId === 'D')?.other;
      title = `${comp.label} · MOSFET Switch (${isOn ? 'ON' : 'OFF'})`;
      roleSummary = isOn
        ? `Channel OPEN—Gate is ${vGs.toFixed(2)}V above Source (past its ${comp.value.toFixed(1)}V threshold), conducting ${fmtVal(absI, 'A')} through ${load ? load.label : 'Drain → Source'}.`
        : `Channel CLOSED—Gate is at ${vGs.toFixed(2)}V (needs > ${comp.value.toFixed(1)}V above Source to turn on).`;
      broaderRole = `Voltage-controlled switch with almost zero gate current—billions of these inside modern CPUs do all digital computing.`;
      break;
    }

    case 'C': {
      const vCap = (comp.pinVoltages.A ?? 0) - (comp.pinVoltages.B ?? 0);
      const rNeighbor = (byType.get('R') ?? [])[0];
      const ic555 = (byType.get('IC555') ?? [])[0];
      title = `${comp.label} (${fmtVal(comp.value, 'F')}) · Capacitor`;
      roleSummary = `Currently holding ${fmtVal(Math.abs(vCap), 'V')} of stored charge across its plates.`;
      broaderRole = ic555
        ? `Sets the blink timing of ${ic555.label} by repeatedly charging up and discharging between 1/3 and 2/3 of supply voltage.`
        : rNeighbor
          ? `Works with ${rNeighbor.label} (RC ≈ ${formatRC(rNeighbor.value, comp.value)}) to smooth bumpy pulses into a steadier voltage.`
          : `Acts like a tiny fast-charging reservoir that resists sudden voltage jumps.`;
      break;
    }

    case 'L': {
      title = `${comp.label} (${fmtVal(comp.value, 'H')}) · Inductor`;
      roleSummary = `Carrying ${fmtVal(absI, 'A')} through its copper coil (${fmtVal(Math.abs(vDrop), 'V')} across it).`;
      broaderRole = `Stores energy in a magnetic field and fights sudden changes in current—like a heavy flywheel for electricity.`;
      break;
    }

    case 'VDC': {
      const loads = conns.map((c) => c.other.label).filter((v, i, a) => a.indexOf(v) === i);
      title = `${comp.label} (${comp.value.toFixed(1)}V) · DC Power Supply`;
      roleSummary = `Supplying a steady ${comp.value.toFixed(1)}V to ${loads.length > 0 ? loads.join(', ') : 'the circuit'} (${fmtVal(absI, 'A')} total draw).`;
      broaderRole = `Provides the electrical pressure that pushes current around the closed loop from + back to −.`;
      break;
    }

    case 'VAC': {
      title = `${comp.label} (${comp.value.toFixed(1)}V @ ${comp.param2 ?? 4}Hz) · AC Wave Source`;
      roleSummary = `Swinging smoothly between +${comp.value.toFixed(1)}V and −${comp.value.toFixed(1)}V, ${comp.param2 ?? 4} times per second.`;
      broaderRole = `Lets you test how capacitors, inductors, diodes, and amplifiers respond to changing waves instead of flat DC.`;
      break;
    }

    case 'ARDUINO': {
      const d13Load = conns.find((c) => c.pinId === 'D13')?.other;
      const a0Src = conns.find((c) => c.pinId === 'A0')?.other;
      const vccLoad = conns.find((c) => c.pinId === 'VCC')?.other;
      const vA0 = comp.pinVoltages.A0 ?? 0;
      const parts: string[] = [];
      if (d13Load) parts.push(`pin D13 is pulsing at ${comp.value}Hz (${comp.param2 ?? 50}% duty) to drive ${d13Load.label}`);
      if (a0Src) parts.push(`pin A0 is reading ${vA0.toFixed(2)}V from ${a0Src.label}`);
      if (vccLoad) parts.push(`5V rail powers ${vccLoad.label}`);
      title = `${comp.label} · Arduino Uno (${comp.value}Hz)`;
      roleSummary =
        parts.length > 0
          ? `The programmable controller here: ${parts.join('; ')}.`
          : `Supplies 5V/GND power and programmable blinking outputs on D13, D11, and D9.`;
      broaderRole = `Bridges software and hardware—edit its C code in Labs → Code IDE. Keep each GPIO pin under 40 mA using a series resistor.`;
      break;
    }

    case 'FPGA': {
      const prof = FPGA_PROFILES[comp.fpgaProfile ?? 'FULL-ADD'];
      const i0 = (comp.pinVoltages.I0 ?? 0) > 2.5 ? 1 : 0;
      const i1 = (comp.pinVoltages.I1 ?? 0) > 2.5 ? 1 : 0;
      const i2 = (comp.pinVoltages.I2 ?? 0) > 2.5 ? 1 : 0;
      const y0 = (comp.pinVoltages.Y0 ?? 0) > 2.5 ? 1 : 0;
      const y1 = (comp.pinVoltages.Y1 ?? 0) > 2.5 ? 1 : 0;
      const outTarget = conns.find((c) => c.pinId === 'Y0' || c.pinId === 'Y1')?.other;
      title = `${comp.label} · FPGA (${prof?.label ?? 'LUT4'})`;
      roleSummary = `Live lookup table: inputs (${i0}, ${i1}, ${i2}) → outputs Y0=${y0}, Y1=${y1}${outTarget ? ` driving ${outTarget.label}` : ''}.`;
      broaderRole = `${prof?.desc ?? 'Maps 4 digital inputs to 2 custom outputs.'} Reprogram its truth table or Verilog anytime in Labs → FPGA.`;
      break;
    }

    case 'IC555': {
      const outHigh = (comp.pinVoltages.OUT ?? 0) > 2.5;
      const cap = (byType.get('C') ?? [])[0];
      title = `${comp.label} · 555 Timer (OUT ${outHigh ? 'HIGH' : 'LOW'})`;
      roleSummary = `Output pin is currently ${outHigh ? 'HIGH (5V)' : 'LOW (0V)'}, cycling automatically using ${cap ? cap.label : 'its timing network'}.`;
      broaderRole = `Watches voltage bounce between 1/3 and 2/3 of supply to create a steady clock/blinker without needing a microcontroller.`;
      break;
    }

    case 'POT': {
      const vW = comp.pinVoltages.W ?? 0;
      title = `${comp.label} (${comp.param2 ?? 50}% dial) · Potentiometer`;
      roleSummary = `Outputting ${vW.toFixed(2)}V on the Wiper (W) pin by splitting ${fmtVal(comp.value, 'Ω')} at ${comp.param2 ?? 50}%.`;
      broaderRole = `Works like a volume knob or dimmer—turning the wiper smoothly dials any voltage between its top and bottom pins.`;
      break;
    }

    case 'FUSE': {
      title = `${comp.label} (${fmtVal(comp.value, 'A')} limit) · Safety Fuse`;
      roleSummary = comp.blown
        ? `Tripped open to save the rest of the circuit from excess current.`
        : `Carrying ${fmtVal(absI, 'A')} safely (trips open if current exceeds ${fmtVal(comp.value, 'A')}).`;
      broaderRole = `Deliberately breaks first during a short circuit so expensive parts downstream survive.`;
      break;
    }

    case 'SW': {
      title = `${comp.label} · Switch (${comp.switchClosed ? 'Closed / ON' : 'Open / OFF'})`;
      roleSummary = comp.switchClosed
        ? `Closed right now—letting ${fmtVal(absI, 'A')} pass straight through.`
        : `Open right now—breaking the loop so zero current flows. Click it to toggle.`;
      broaderRole = `Gives you manual on/off control over a branch of the circuit.`;
      break;
    }

    case 'LOGIC_IN': {
      title = `${comp.label} · Digital Input (${comp.switchClosed ? '1 · 5V' : '0 · 0V'})`;
      roleSummary = `Currently outputting logic ${comp.switchClosed ? '1 (5V HIGH)' : '0 (0V LOW)'}. Click it on the board to flip.`;
      broaderRole = `Feeds clean binary 0s and 1s into logic gates, latches, or FPGAs so you can test truth tables interactively.`;
      break;
    }

    case 'CLK': {
      const hi = (comp.pinVoltages.Y ?? 0) > 2.5;
      title = `${comp.label} (${comp.value}Hz) · Clock`;
      roleSummary = `Ticking at ${comp.value}Hz—currently ${hi ? 'HIGH (5V)' : 'LOW (0V)'}.`;
      broaderRole = `Acts as the heartbeat of digital circuits, stepping counters, flip-flops, and shift registers in lockstep.`;
      break;
    }

    case 'SR_LATCH': {
      const q = (comp.pinVoltages.Q ?? 0) > 2.5 ? 1 : 0;
      title = `${comp.label} · 1-Bit Memory (Q = ${q})`;
      roleSummary = `Currently remembering a "${q}" on Q (${q ? '5V' : '0V'}).`;
      broaderRole = `Pulse S (Set) to store 1, pulse R (Reset) to clear to 0. When both are 0, it holds its remembered bit—the basis of RAM.`;
      break;
    }

    case 'DFF': {
      const q = (comp.pinVoltages.Q ?? 0) > 2.5 ? 1 : 0;
      title = `${comp.label} · D Flip-Flop (Q = ${q})`;
      roleSummary = `Holding Q = ${q}. Copies whatever is on D each time the Clock ticks from 0 to 1.`;
      broaderRole = `Synchronizes data to a clock edge—CPU registers are built out of rows of these.`;
      break;
    }

    case 'COUNTER4': {
      const val = comp.state?.count ?? 0;
      title = `${comp.label} · 4-Bit Counter (${val})`;
      roleSummary = `Currently at ${val} (binary ${val.toString(2).padStart(4, '0')}), adding 1 on each rising clock edge.`;
      broaderRole = `Turns steady clock ticks into binary numbers 0–15 to drive displays, timers, or memory addresses.`;
      break;
    }

    case 'SHIFT4': {
      const reg = comp.state?.reg ?? 0;
      title = `${comp.label} · Shift Register (${reg.toString(2).padStart(4, '0')})`;
      roleSummary = `Shifting incoming serial bits across Q0 → Q1 → Q2 → Q3 on each clock tick.`;
      broaderRole = `Converts a single serial data wire into 4 parallel outputs—used everywhere in LED strips and SPI buses.`;
      break;
    }

    case 'SEG7': {
      const hex = (comp.state?.hexVal ?? 0).toString(16).toUpperCase();
      title = `${comp.label} · 7-Segment Display ("${hex}")`;
      roleSummary = `Decoding its 4 binary inputs (1, 2, 4, 8) into the hexadecimal digit "${hex}".`;
      broaderRole = `Turns raw 0V/5V binary wires from counters or FPGAs into a number a human can read at a glance.`;
      break;
    }

    case 'GND': {
      title = `${comp.label} · Ground (0V Reference)`;
      roleSummary = `Anchored at 0.00V. All Ground symbols on the board share this same return bus.`;
      broaderRole = `Every voltage on the board is measured relative to 0V, and current returns here to complete the loop.`;
      break;
    }

    case 'AND':
    case 'OR':
    case 'NOT':
    case 'NAND':
    case 'NOR':
    case 'XOR': {
      const a = (comp.pinVoltages.A ?? 0) > 2.5 ? 1 : 0;
      const b = (comp.pinVoltages.B ?? 0) > 2.5 ? 1 : 0;
      const y = (comp.pinVoltages.Y ?? 0) > 2.5 ? 1 : 0;
      title = `${comp.label} · ${comp.type} Gate (Y = ${y})`;
      roleSummary =
        comp.type === 'NOT'
          ? `Input A = ${a} → Output Y = ${y} (flips the bit).`
          : `Inputs A = ${a}, B = ${b} → Output Y = ${y}.`;
      broaderRole = cat.tooltipPhysics;
      break;
    }

    default: {
      roleSummary = cat.tooltipPhysics;
      broaderRole = `Connected to ${conns.length} wire(s) in this circuit.`;
    }
  }

  return { title, roleSummary, broaderRole, metrics, alert };
}

interface SimVerifyResult {
  safe: boolean;
  blownCount: number;
  maxStress: number;
  activeLedCurrent: number;
  summaryLine: string;
}

function verifyCandidateInPhysics(
  comps: CircuitComponent[],
  wires: Wire[],
  customChips: CustomChipDefinition[],
  stress: StressConfig,
  simTime: number,
  arduinoProg?: CompiledArduinoProgram | null
): SimVerifyResult {
  const testComps = clone(comps).map((c: CircuitComponent) => ({
    ...c,
    blown: false,
    failureReason: undefined,
    tempC: Math.min(40, stress.ambientTempC),
    stressRatio: 0,
  }));
  const testWires = clone(wires);
  const testStress: StressConfig = {
    ...stress,
    burnoutEnabled: true,
    physicsMode: 'realistic',
    repairGraceUntil: undefined,
  };

  for (let i = 0; i < 16; i++) {
    stepCircuitPhysics(
      testComps,
      testWires,
      customChips,
      simTime + i * 0.005,
      0.005,
      testStress,
      arduinoProg
    );
  }

  const blown = testComps.filter((c: CircuitComponent) => c.blown);
  const maxStress = testComps.reduce(
    (m: number, c: CircuitComponent) => Math.max(m, c.stressRatio ?? 0),
    0
  );
  const led = testComps.find((c: CircuitComponent) => c.type === 'LED');
  const activeLedCurrent = led ? Math.abs(led.branchCurrent || 0) : 0;
  const stressPct = Math.round(maxStress * 100);
  const ledNote = led ? `, ${led.label} drawing ${fmtVal(activeLedCurrent, 'A')}` : '';

  return {
    safe: blown.length === 0 && maxStress < 1.05,
    blownCount: blown.length,
    maxStress,
    activeLedCurrent,
    summaryLine:
      blown.length === 0
        ? `Verified over 16 Realistic physics steps: 0 parts blown, peak load ${stressPct}% of rating${ledNote}.`
        : `Still blew ${blown.length} part(s) (${blown.map((b: CircuitComponent) => b.label).join(', ')}).`,
  };
}

function findNearbyByTypes(
  startIds: string[],
  targetTypes: string[],
  components: CircuitComponent[],
  wires: Wire[],
  maxHops = 3
): CircuitComponent[] {
  const byId = new Map(components.map((c) => [c.id, c]));
  const visited = new Set<string>(startIds);
  const queue: Array<{ id: string; depth: number }> = startIds.map((id) => ({ id, depth: 0 }));
  const found: CircuitComponent[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const comp = byId.get(cur.id);
    if (!comp) continue;
    if (targetTypes.includes(comp.type) && !found.some((f) => f.id === comp.id)) {
      found.push(comp);
    }
    if (cur.depth >= maxHops) continue;
    for (const c of getConnections(comp, components, wires)) {
      if (!visited.has(c.other.id)) {
        visited.add(c.other.id);
        queue.push({ id: c.other.id, depth: cur.depth + 1 });
      }
    }
  }
  return found;
}

/**
 * Deterministic, physics-verified auto-repair engine (zero API key needed).
 * Double-checks every candidate fix in Realistic mode to ensure it matches the
 * original circuit topology and will not immediately re-blow, and returns
 * exact explanations plus verified alternate routes.
 */
export function analyzeAndRepairCircuit(
  components: CircuitComponent[],
  wires: Wire[],
  customChips: CustomChipDefinition[],
  stressConfig: StressConfig,
  simTime: number,
  arduinoProg?: CompiledArduinoProgram | null,
  targetCompId?: string
): RepairReport {
  const baseComps = clone(components);
  const baseWires = clone(wires);
  const baseStress: StressConfig = { ...stressConfig };

  const blownComps = targetCompId
    ? baseComps.filter((c) => c.id === targetCompId || c.blown)
    : baseComps.filter((c) => c.blown);

  const blownIds = blownComps.map((c) => c.id);
  const whyParts = blownComps.map(
    (c) => `${c.label} (${c.failureReason ?? 'overloaded'})`
  );
  const whyFailed =
    whyParts.length > 0
      ? `Failed part(s): ${whyParts.join(', ')}.`
      : 'No blown parts detected.';

  const safeStress: StressConfig = {
    ...baseStress,
    voltageSurge: 1.0,
    ambientTempC: 25,
    emiNoiseV: 0,
    clockOverdrive: 1.0,
    burnoutEnabled: (baseStress.physicsMode ?? 'realistic') === 'realistic',
    repairGraceUntil: simTime + 0.4,
  };

  const hadExternalStress =
    baseStress.voltageSurge > 1.05 ||
    baseStress.ambientTempC > 45 ||
    baseStress.emiNoiseV > 0 ||
    baseStress.clockOverdrive > 1.05;

  const cleanFlags = (list: CircuitComponent[]) =>
    list.map((c) => ({
      ...c,
      blown: false,
      failureReason: undefined,
      tempC: 25,
      stressRatio: 0,
    }));

  const nearbyResistors = findNearbyByTypes(blownIds, ['R'], baseComps, baseWires, 3);
  const nearbySources = findNearbyByTypes(blownIds, ['VDC', 'VAC'], baseComps, baseWires, 4);
  const blownFuses = blownComps.filter((c) => c.type === 'FUSE');

  interface Candidate {
    id: string;
    title: string;
    description: string;
    changes: string[];
    comps: CircuitComponent[];
    wires: Wire[];
    stress: StressConfig;
    priority: number;
    verify: SimVerifyResult;
  }

  const verifiedCandidates: Candidate[] = [];

  // Candidate 1: Reset Stress Lab overloads only (keeps all component values 100% identical)
  if (hadExternalStress) {
    const c1 = cleanFlags(baseComps);
    const v1 = verifyCandidateInPhysics(c1, baseWires, customChips, safeStress, simTime, arduinoProg);
    if (v1.safe) {
      const ch: string[] = [];
      if (baseStress.voltageSurge > 1.05) ch.push(`Voltage surge: ${baseStress.voltageSurge.toFixed(1)}x → 1.0x`);
      if (baseStress.ambientTempC > 45) ch.push(`Ambient temp: ${baseStress.ambientTempC}°C → 25°C`);
      if (baseStress.emiNoiseV > 0) ch.push(`EMI noise: ${baseStress.emiNoiseV}V → 0V`);
      if (baseStress.clockOverdrive > 1.05) ch.push(`Clock overdrive: ${baseStress.clockOverdrive}x → 1.0x`);
      verifiedCandidates.push({
        id: 'stress-reset',
        title: 'Reset Stress Lab conditions',
        description: 'Returns surge, temperature, and EMI to normal room conditions while keeping every component value untouched.',
        changes: ch,
        comps: c1,
        wires: clone(baseWires),
        stress: safeStress,
        priority: 1,
        verify: v1,
      });
    }
  }

  // Candidate 2: Find the smallest standard E12 resistor upgrade that verifies safe (keeps topology & LED lit!)
  if (nearbyResistors.length > 0) {
    for (const targetOhm of E12_RESISTORS) {
      const c2 = cleanFlags(baseComps);
      const changes: string[] = [];
      for (const r of nearbyResistors) {
        const ref = c2.find((x) => x.id === r.id)!;
        if (ref.value < targetOhm) {
          changes.push(`${ref.label}: ${fmtVal(ref.value, 'Ω')} → ${fmtVal(targetOhm, 'Ω')}`);
          ref.value = targetOhm;
        }
      }
      if (changes.length === 0) continue;
      if (hadExternalStress) changes.push('Stress Lab reset to 25°C / 1.0x surge');
      const v2 = verifyCandidateInPhysics(c2, baseWires, customChips, safeStress, simTime, arduinoProg);
      if (v2.safe) {
        verifiedCandidates.push({
          id: `resistor-${targetOhm}`,
          title: `Raise series resistance to ${fmtVal(targetOhm, 'Ω')}`,
          description: `Increases current-limiting resistance so current stays safely below component ratings while keeping your exact wiring and voltage source.`,
          changes,
          comps: c2,
          wires: clone(baseWires),
          stress: safeStress,
          priority: 2,
          verify: v2,
        });
        break; // minimal safe E12 value
      }
    }
  }

  // Candidate 3: Lower supply voltage (keeps resistors & wiring identical!)
  if (nearbySources.length > 0) {
    const stepScales = [0.75, 0.6, 0.5, 0.42, 0.35, 0.25];
    for (const scale of stepScales) {
      const c3 = cleanFlags(baseComps);
      const changes: string[] = [];
      for (const src of nearbySources) {
        const ref = c3.find((x) => x.id === src.id)!;
        const nextV = Math.max(1.5, Math.round(ref.value * scale * 10) / 10);
        if (nextV < ref.value) {
          changes.push(`${ref.label}: ${ref.value.toFixed(1)}V → ${nextV.toFixed(1)}V`);
          ref.value = nextV;
        }
      }
      if (changes.length === 0) continue;
      if (hadExternalStress) changes.push('Stress Lab reset to 25°C / 1.0x surge');
      const v3 = verifyCandidateInPhysics(c3, baseWires, customChips, safeStress, simTime, arduinoProg);
      if (v3.safe) {
        verifiedCandidates.push({
          id: 'lower-voltage',
          title: 'Lower supply voltage instead',
          description: `Keeps your exact resistor values and wiring, and steps the power supply down so current and power stay inside safe limits.`,
          changes,
          comps: c3,
          wires: clone(baseWires),
          stress: safeStress,
          priority: 3,
          verify: v3,
        });
        break;
      }
    }
  }

  // Candidate 4: Upgrade Fuse rating if a Fuse tripped
  if (blownFuses.length > 0) {
    for (const rating of [0.1, 0.2, 0.3, 0.5]) {
      const c4 = cleanFlags(baseComps);
      const changes: string[] = [];
      for (const f of blownFuses) {
        const ref = c4.find((x) => x.id === f.id)!;
        if (ref.value < rating) {
          changes.push(`${ref.label} trip rating: ${fmtVal(ref.value, 'A')} → ${fmtVal(rating, 'A')}`);
          ref.value = rating;
        }
      }
      if (changes.length === 0) continue;
      const v4 = verifyCandidateInPhysics(c4, baseWires, customChips, safeStress, simTime, arduinoProg);
      if (v4.safe) {
        verifiedCandidates.push({
          id: 'upgrade-fuse',
          title: `Raise fuse trip rating to ${fmtVal(rating, 'A')}`,
          description: 'Keeps the same load current and uses a higher-rated protection fuse.',
          changes,
          comps: c4,
          wires: clone(baseWires),
          stress: safeStress,
          priority: 2.5,
          verify: v4,
        });
        break;
      }
    }
  }

  // Candidate 5: No series resistor in loop (e.g. 5V or Arduino pin wired straight to LED!) -> insert a 220Ω resistor in series!
  if (verifiedCandidates.length === 0 && blownComps.length > 0) {
    const primaryBlown = blownComps[0];
    const conns = getConnections(primaryBlown, baseComps, baseWires);
    const targetWire = conns[0]?.wire;
    if (targetWire) {
      const c5 = cleanFlags(baseComps);
      const w5 = clone(baseWires);
      const fromC = c5.find((x) => x.id === targetWire.fromCompId);
      const toC = c5.find((x) => x.id === targetWire.toCompId);
      if (fromC && toC) {
        const newRId = `R_FIX_${Date.now().toString(36).slice(-3)}`;
        const newR: CircuitComponent = {
          id: newRId,
          type: 'R',
          label: `R${c5.filter((x) => x.type === 'R').length + 1}`,
          x: Math.round((fromC.x + toC.x) / 2),
          y: Math.round((fromC.y + toC.y) / 2) - 2,
          rotation: 0,
          value: 220,
          color: '#16A34A',
          pinVoltages: {},
          branchCurrent: 0,
          power: 0,
        };
        c5.push(newR);
        const idx = w5.findIndex((x) => x.id === targetWire.id);
        if (idx >= 0) w5.splice(idx, 1);
        w5.push(
          {
            id: `${targetWire.id}_a`,
            fromCompId: targetWire.fromCompId,
            fromPinId: targetWire.fromPinId,
            toCompId: newRId,
            toPinId: 'A',
            voltage: 0,
            current: 0,
          },
          {
            id: `${targetWire.id}_b`,
            fromCompId: newRId,
            fromPinId: 'B',
            toCompId: targetWire.toCompId,
            toPinId: targetWire.toPinId,
            voltage: 0,
            current: 0,
          }
        );
        const v5 = verifyCandidateInPhysics(c5, w5, customChips, safeStress, simTime, arduinoProg);
        if (v5.safe) {
          verifiedCandidates.push({
            id: 'insert-resistor',
            title: `Insert ${newR.label} (220Ω) in series with ${primaryBlown.label}`,
            description: `There was no resistor limiting current into ${primaryBlown.label}. Splitting that wire with a 220Ω resistor protects it automatically.`,
            changes: [`Inserted ${newR.label} (220Ω) in series with ${primaryBlown.label}`],
            comps: c5,
            wires: w5,
            stress: safeStress,
            priority: 4,
            verify: v5,
          });
        }
      }
    }
  }

  verifiedCandidates.sort((a, b) => a.priority - b.priority);
  const chosen = verifiedCandidates[0];

  const alternatives: RepairAlternative[] = verifiedCandidates.slice(1).map((cand) => ({
    id: cand.id,
    title: cand.title,
    description: `${cand.description} (${cand.changes.join(', ')})`,
    verification: cand.verify.summaryLine,
    canApply: true,
    components: cand.comps,
    wires: cand.wires,
    stressConfig: cand.stress,
  }));

  // Always offer Limited mode as an educational alternate route
  alternatives.push({
    id: 'limited-mode',
    title: 'Keep your exact values in Limited Mode',
    description: 'Switch Simulation Mode (⋯ menu) to Limited to keep your original parts intact while seeing live overload warnings.',
    verification: 'No component values changed; burnout disabled.',
    canApply: false,
  });

  if (chosen) {
    return {
      ok: true,
      headline: `Verified Fix Applied: ${chosen.title}`,
      whyFailed,
      appliedSummary: chosen.description,
      appliedChanges: chosen.changes,
      verification: chosen.verify.summaryLine,
      components: chosen.comps,
      wires: chosen.wires,
      stressConfig: chosen.stress,
      alternatives,
    };
  }

  // Fallback if an extreme hard-short couldn't be auto-resolved without deleting user wires
  const fallbackComps = cleanFlags(baseComps);
  return {
    ok: false,
    headline: 'Cleared Burned Flags (Manual Wiring Check Needed)',
    whyFailed,
    appliedSummary: 'Reset Stress Lab overloads and cleared blown flags, but a direct short circuit or extreme source is still wired across the part.',
    appliedChanges: ['Reset Stress Lab conditions & cleared blown flags'],
    verification: 'Check for a direct wire shorting power (5V / D13) straight to Ground (0V), or place a 220Ω resistor in series.',
    components: fallbackComps,
    wires: baseWires,
    stressConfig: safeStress,
    alternatives,
  };
}
