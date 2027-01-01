import { EXTRA_ITEMS } from './moreParts.ts';
import type { CatalogItem, CircuitComponent, ComponentType, CustomChipDefinition, PinDef } from './types.ts';

export const TRACE_COLORS = [
  '#2D70B3',
  '#C74440',
  '#388C46',
  '#FA7E19',
  '#6042A6',
  '#008184',
];

export const FPGA_PROFILES: Record<string, { label: string; desc: string; lutY0: number; lutY1: number; verilog: string }> = {
  'FULL-ADD': {
    label: 'Full Adder',
    desc: 'Adds three binary bits (I0, I1, I2) and outputs the Sum on Y0 and Carry on Y1.',
    lutY0: 0b1001011010010110,
    lutY1: 0b1110100011101000,
    verilog: `// Open-Source iCE40 FPGA LUT4 Full Adder
module fpga_clb (
  input  I0, I1, I2, I3,
  output Y0, Y1
);
  assign Y0 = I0 ^ I1 ^ I2;
  assign Y1 = (I0 & I1) | (I1 & I2) | (I0 & I2);
endmodule`,
  },
  'PARITY-4': {
    label: 'Parity Check',
    desc: 'Checks whether an odd or even number of inputs are turned on.',
    lutY0: 0b0110100110010110,
    lutY1: 0b1001011001101001,
    verilog: `// 4-Bit Parity Generator & Checker
module fpga_clb (
  input  I0, I1, I2, I3,
  output Y0, Y1
);
  assign Y0 = I0 ^ I1 ^ I2 ^ I3;
  assign Y1 = ~(I0 ^ I1 ^ I2 ^ I3);
endmodule`,
  },
  'MUX-2TO1': {
    label: '2-to-1 Selector',
    desc: 'Uses I2 like a switch to pick between input I0 or input I1.',
    lutY0: 0b1100101011001010,
    lutY1: 0b0011010100110101,
    verilog: `// 2-to-1 Digital Multiplexer
module fpga_clb (
  input  I0, I1, I2, I3,
  output Y0, Y1
);
  assign Y0 = (~I2 & I0) | (I2 & I1);
  assign Y1 = ~((~I2 & I0) | (I2 & I1));
endmodule`,
  },
  'ALU-LOGIC': {
    label: 'Logic ALU',
    desc: 'Combines inputs with AND, OR, and XOR logic like a tiny slice of a processor.',
    lutY0: 0b0111100001111000,
    lutY1: 0b0000000011101110,
    verilog: `// Bit-Slice Logic ALU
module fpga_clb (
  input  I0, I1, I2, I3,
  output Y0, Y1
);
  assign Y0 = (I0 & I1) ^ I2;
  assign Y1 = (I0 | I1) & ~I3;
endmodule`,
  },
};

export const INITIAL_CUSTOM_CHIPS: CustomChipDefinition[] = [
  {
    id: 'chip-darlington',
    name: 'DARL-NPN',
    description: 'Darlington Pair Super-Transistor IC (β² ≈ 10,000) with internal stabilization resistor',
    color: '#FA7E19',
    pins: [
      { id: 'B', label: 'B', dx: -3, dy: 0, description: 'Base Input' },
      { id: 'C', label: 'C', dx: 3, dy: -1, description: 'Collector Output' },
      { id: 'E', label: 'E', dx: 3, dy: 1, description: 'Emitter Return' },
    ],
    subcircuit: [
      { type: 'NPN', pins: { B: 'B', C: 'C', E: 'N_MID' }, value: 100 },
      { type: 'NPN', pins: { B: 'N_MID', C: 'C', E: 'E' }, value: 100 },
      { type: 'R', pins: { A: 'N_MID', B: 'E' }, value: 10000 },
    ],
  },
  {
    id: 'chip-rc-filter',
    name: 'LPF-2ND',
    description: '2-Stage Cascaded RC Low-Pass Filter IC',
    color: '#008184',
    pins: [
      { id: 'IN', label: 'IN', dx: -3, dy: -1, description: 'Signal Input' },
      { id: 'GND', label: 'GND', dx: -3, dy: 1, description: 'Ground Reference' },
      { id: 'OUT', label: 'OUT', dx: 3, dy: 0, description: 'Filtered Output' },
    ],
    subcircuit: [
      { type: 'R', pins: { A: 'IN', B: 'N1' }, value: 1000 },
      { type: 'C', pins: { A: 'N1', B: 'GND' }, value: 0.00001 },
      { type: 'R', pins: { A: 'N1', B: 'OUT' }, value: 1000 },
      { type: 'C', pins: { A: 'OUT', B: 'GND' }, value: 0.00001 },
    ],
  },
];

export const CATALOG: CatalogItem[] = [
  // ANALOG (Sources, RLC Passives, Semiconductors)
  {
    type: 'VDC',
    label: 'Battery',
    shortUnit: 'V',
    category: 'analog',
    defaultValue: 5,
    minVal: -15,
    maxVal: 15,
    stepVal: 0.5,
    maxPowerW: 10,
    maxVoltageV: 50,
    tooltipTitle: 'DC Battery / Power Supply',
    tooltipPhysics: 'Pushes steady direct current from + to −. Use this to power LEDs, resistors, and chips.',
    pins: [
      { id: 'POS', label: '+', dx: 0, dy: -2, description: 'Positive Terminal (+V)' },
      { id: 'NEG', label: '−', dx: 0, dy: 2, description: 'Negative Terminal (−V)' },
    ],
  },
  {
    type: 'VAC',
    label: 'AC Wave',
    shortUnit: 'V',
    category: 'analog',
    defaultValue: 5,
    minVal: 0.5,
    maxVal: 15,
    stepVal: 0.5,
    param2Label: 'Hz',
    defaultParam2: 4,
    minParam2: 0.5,
    maxParam2: 25,
    stepParam2: 0.5,
    maxPowerW: 10,
    maxVoltageV: 50,
    tooltipTitle: 'AC Sine Wave Source',
    tooltipPhysics: 'Smoothly alternates voltage positive and negative like wall power or audio signals.',
    pins: [
      { id: 'POS', label: '~', dx: 0, dy: -2, description: 'AC Output' },
      { id: 'NEG', label: '−', dx: 0, dy: 2, description: 'AC Return' },
    ],
  },
  {
    type: 'GND',
    label: 'Ground',
    shortUnit: '0V',
    category: 'digital',
    defaultValue: 0,
    minVal: 0,
    maxVal: 0,
    stepVal: 0,
    maxPowerW: 100,
    maxVoltageV: 100,
    tooltipTitle: 'Ground (0V Return)',
    tooltipPhysics: 'Shared 0V reference for the whole board. Every Ground symbol connects together automatically.',
    pins: [
      { id: 'GND', label: '0V', dx: 0, dy: -1, description: 'Common 0V Ground Pin' },
    ],
  },
  {
    type: 'R',
    label: 'Resistor',
    shortUnit: 'Ω', 
    category: 'analog',
    defaultValue: 1000,
    minVal: 10,
    maxVal: 100000,
    stepVal: 10,
    logScale: true,
    maxPowerW: 0.25, // 1/4 Watt resistor rating
    maxVoltageV: 200,
    tooltipTitle: 'Resistor (1/4W)',
    tooltipPhysics: 'Slows down electric current so delicate parts like LEDs stay safe. Higher Ω = less current (max 250 mW).',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: 0, description: 'Terminal A' },
      { id: 'B', label: 'B', dx: 2, dy: 0, description: 'Terminal B' },
    ],
  },
  {
    type: 'C',
    label: 'Capacitor',
    shortUnit: 'F',
    category: 'analog',
    defaultValue: 0.000047,
    minVal: 0.000001,
    maxVal: 0.001,
    stepVal: 0.000001,
    logScale: true,
    maxPowerW: 1.0,
    maxVoltageV: 16, // 16V Electrolytic rating
    tooltipTitle: 'Capacitor (16V)',
    tooltipPhysics: 'Stores electrical charge like a tiny fast-charging tank. Smooths bumpy voltage and sets timer delays.',
    pins: [
      { id: 'A', label: '+', dx: -2, dy: 0, description: 'Plate A' },
      { id: 'B', label: '−', dx: 2, dy: 0, description: 'Plate B' },
    ],
  },
  {
    type: 'L',
    label: 'Inductor',
    shortUnit: 'H',
    category: 'analog',
    defaultValue: 0.5,
    minVal: 0.01,
    maxVal: 5,
    stepVal: 0.05,
    maxPowerW: 0.5,
    maxVoltageV: 40,
    tooltipTitle: 'Inductor Coil',
    tooltipPhysics: 'Stores energy in a magnetic field and resists sudden changes in current. Used in filters and power converters.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: 0, description: 'Coil A' },
      { id: 'B', label: 'B', dx: 2, dy: 0, description: 'Coil B' },
    ],
  },
  {
    type: 'SW',
    label: 'Switch',
    shortUnit: '',
    category: 'analog',
    defaultValue: 1,
    minVal: 0,
    maxVal: 1,
    stepVal: 1,
    maxPowerW: 2.0,
    maxVoltageV: 30,
    tooltipTitle: 'Toggle Switch',
    tooltipPhysics: 'Click on the board to open or close the circuit path manually.',
    pins: [
      { id: 'A', label: '1', dx: -2, dy: 0, description: 'Terminal 1' },
      { id: 'B', label: '2', dx: 2, dy: 0, description: 'Terminal 2' },
    ],
  },
  {
    type: 'LED',
    label: 'LED',
    shortUnit: 'V',
    category: 'analog',
    defaultValue: 1.8,
    minVal: 1.6,
    maxVal: 3.4,
    stepVal: 0.1,
    maxPowerW: 0.065,
    maxCurrentA: 0.03, // 30mA continuous max (20mA nominal, >35mA blows)
    maxVoltageV: 5.0,
    tooltipTitle: 'Light-Emitting Diode',
    tooltipPhysics: 'Glows when current flows from + to −. Always pair with a resistor (e.g. 220Ω on 5V) so current stays under 30 mA.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: 0, description: 'Anode (+)' },
      { id: 'K', label: 'K', dx: 2, dy: 0, description: 'Cathode (−)' },
    ],
  },
  {
    type: 'DIODE',
    label: 'Diode',
    shortUnit: 'V',
    category: 'analog',
    defaultValue: 0.7,
    minVal: 0.3,
    maxVal: 1.0,
    stepVal: 0.05,
    maxPowerW: 0.3,
    maxCurrentA: 0.2,
    maxVoltageV: 35,
    tooltipTitle: 'One-Way Diode (1N4148)',
    tooltipPhysics: 'Lets electricity flow only from + to − and blocks reverse current. Drops about 0.7V when conducting.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: 0, description: 'Anode (+)' },
      { id: 'K', label: 'K', dx: 2, dy: 0, description: 'Cathode (−)' },
    ],
  },
  {
    type: 'ZENER',
    label: 'Zener',
    shortUnit: 'Vz',
    category: 'analog',
    defaultValue: 5.1,
    minVal: 2.4,
    maxVal: 12.0,
    stepVal: 0.3,
    maxPowerW: 0.5,
    maxCurrentA: 0.09,
    maxVoltageV: 15,
    tooltipTitle: 'Zener Voltage Regulator',
    tooltipPhysics: 'Holds voltage steady at its rated limit (like 5.1V) when wired in reverse with a series resistor.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: 0, description: 'Anode (+)' },
      { id: 'K', label: 'K', dx: 2, dy: 0, description: 'Cathode (Clamped Vz)' },
    ],
  },
  {
    type: 'POT',
    label: 'Dial (Pot)',
    shortUnit: 'Ω',
    category: 'analog',
    defaultValue: 10000,
    minVal: 100,
    maxVal: 100000,
    stepVal: 100,
    logScale: true,
    param2Label: 'WIPER',
    defaultParam2: 50,
    minParam2: 1,
    maxParam2: 99,
    stepParam2: 1,
    maxPowerW: 0.25,
    maxVoltageV: 50,
    tooltipTitle: 'Potentiometer (Adjustable Dial)',
    tooltipPhysics: 'Adjustable voltage divider like a volume knob. Slide Wiper % to output any voltage between pin 1 and pin 3.',
    pins: [
      { id: 'A', label: '1', dx: -2, dy: -1, description: 'Terminal 1 (High)' },
      { id: 'B', label: '3', dx: -2, dy: 1, description: 'Terminal 3 (Low)' },
      { id: 'W', label: 'W', dx: 2, dy: 0, description: 'Variable Wiper Output' },
    ],
  },
  {
    type: 'FUSE',
    label: 'Fuse',
    shortUnit: 'A',
    category: 'analog',
    defaultValue: 0.05,
    minVal: 0.01,
    maxVal: 0.5,
    stepVal: 0.01,
    maxPowerW: 2.0,
    maxVoltageV: 60,
    tooltipTitle: 'Safety Fuse',
    tooltipPhysics: 'Protects your circuit by automatically breaking the connection if current exceeds its limit.',
    pins: [
      { id: 'A', label: 'IN', dx: -2, dy: 0, description: 'Fuse Input' },
      { id: 'B', label: 'OUT', dx: 2, dy: 0, description: 'Protected Output' },
    ],
  },
  {
    type: 'BUZZER',
    label: 'Buzzer',
    shortUnit: 'V',
    category: 'analog',
    defaultValue: 5,
    minVal: 3,
    maxVal: 12,
    stepVal: 1,
    maxPowerW: 0.3,
    maxCurrentA: 0.05,
    maxVoltageV: 15,
    tooltipTitle: 'Piezo Buzzer',
    tooltipPhysics: 'Turns on and vibrates when powered with more than 2V across + and −.',
    pins: [
      { id: 'A', label: '+', dx: -2, dy: 0, description: 'Positive Drive (+)' },
      { id: 'K', label: '−', dx: 2, dy: 0, description: 'Negative Return (−)' },
    ],
  },
  {
    type: 'NPN',
    label: 'NPN',
    shortUnit: 'β',
    category: 'analog',
    defaultValue: 100,
    minVal: 20,
    maxVal: 400,
    stepVal: 10,
    maxPowerW: 0.35, // 350mW TO-92 limit
    maxVoltageV: 30,
    tooltipTitle: 'NPN Transistor (2N3904)',
    tooltipPhysics: 'Electronic switch and amplifier. A tiny current into Base (B) lets a much larger current flow from C to E.',
    pins: [
      { id: 'B', label: 'B', dx: -2, dy: 0, description: 'Base (Control)' },
      { id: 'C', label: 'C', dx: 1, dy: -2, description: 'Collector (Current In)' },
      { id: 'E', label: 'E', dx: 1, dy: 2, description: 'Emitter (Current Out)' },
    ],
  },
  {
    type: 'PNP',
    label: 'PNP',
    shortUnit: 'β',
    category: 'analog',
    defaultValue: 100,
    minVal: 20,
    maxVal: 400,
    stepVal: 10,
    maxPowerW: 0.35,
    maxVoltageV: 30,
    tooltipTitle: 'PNP Transistor (2N3906)',
    tooltipPhysics: 'High-side electronic switch. Turns on from E to C when Base (B) is pulled lower than Emitter.',
    pins: [
      { id: 'B', label: 'B', dx: -2, dy: 0, description: 'Base (Active-Low)' },
      { id: 'E', label: 'E', dx: 1, dy: -2, description: 'Emitter (Current In)' },
      { id: 'C', label: 'C', dx: 1, dy: 2, description: 'Collector (Current Out)' },
    ],
  },
  {
    type: 'NMOS',
    label: 'MOSFET',
    shortUnit: 'Vth',
    category: 'analog',
    defaultValue: 1.5,
    minVal: 0.5,
    maxVal: 3.5,
    stepVal: 0.1,
    maxPowerW: 0.4,
    maxVoltageV: 25,
    tooltipTitle: 'N-Channel MOSFET (2N7000)',
    tooltipPhysics: 'Voltage-controlled switch used inside modern CPUs. Raise Gate (G) above threshold to connect Drain (D) to Source (S).',
    pins: [
      { id: 'G', label: 'G', dx: -2, dy: 0, description: 'Gate' },
      { id: 'D', label: 'D', dx: 1, dy: -2, description: 'Drain' },
      { id: 'S', label: 'S', dx: 1, dy: 2, description: 'Source' },
    ],
  },
  {
    type: 'OPAMP',
    label: 'Op-Amp',
    shortUnit: 'Av',
    category: 'analog',
    defaultValue: 1000,
    minVal: 10,
    maxVal: 10000,
    stepVal: 50,
    logScale: true,
    maxPowerW: 0.5,
    maxVoltageV: 24,
    tooltipTitle: 'Op-Amp (Amplifier)',
    tooltipPhysics: 'Compares + and − inputs and amplifies the difference. Used to boost weak sensor signals or build comparators.',
    pins: [
      { id: 'INP', label: '+', dx: -2, dy: -1, description: 'Non-Inverting (+)' },
      { id: 'INN', label: '−', dx: -2, dy: 1, description: 'Inverting (−)' },
      { id: 'OUT', label: 'OUT', dx: 2, dy: 0, description: 'Amplified Output' },
    ],
  },

  // DIGITAL GATES & FPGA
  {
    type: 'LOGIC_IN',
    label: '0 / 1 Bit',
    shortUnit: '',
    category: 'digital',
    defaultValue: 1,
    minVal: 0,
    maxVal: 1,
    stepVal: 1,
    maxPowerW: 0.5,
    maxVoltageV: 15,
    tooltipTitle: 'Digital Input (0 or 1)',
    tooltipPhysics: 'Click on the board to flip between 0 (0V / OFF) and 1 (5V / ON). Great for testing gates and FPGAs.',
    pins: [
      { id: 'Y', label: 'OUT', dx: 2, dy: 0, description: 'Digital Bit Output (0V / 5V)' },
    ],
  },
  {
    type: 'CLK',
    label: 'Clock',
    shortUnit: 'Hz',
    category: 'digital',
    defaultValue: 2,
    minVal: 0.5,
    maxVal: 15,
    stepVal: 0.5,
    maxPowerW: 0.5,
    maxVoltageV: 15,
    tooltipTitle: 'Clock Pulse Generator',
    tooltipPhysics: 'Ticks steadily between 0V and 5V like a metronome to step counters, flip-flops, and shift registers.',
    pins: [
      { id: 'Y', label: 'CLK', dx: 2, dy: 0, description: '5V Square Wave Clock Output' },
    ],
  },
  {
    type: 'AND',
    label: 'AND',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'AND Gate',
    tooltipPhysics: 'Outputs 1 (5V) only when BOTH input A and input B are 1.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: -1, description: 'Input A' },
      { id: 'B', label: 'B', dx: -2, dy: 1, description: 'Input B' },
      { id: 'Y', label: 'Y', dx: 2, dy: 0, description: 'Output Y = A · B' },
    ],
  },
  {
    type: 'OR',
    label: 'OR',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'OR Gate',
    tooltipPhysics: 'Outputs 1 (5V) if EITHER input A or input B (or both) is 1.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: -1, description: 'Input A' },
      { id: 'B', label: 'B', dx: -2, dy: 1, description: 'Input B' },
      { id: 'Y', label: 'Y', dx: 2, dy: 0, description: 'Output Y = A + B' },
    ],
  },
  {
    type: 'NOT',
    label: 'NOT',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'NOT Gate (Inverter)',
    tooltipPhysics: 'Flips the input: 1 becomes 0, and 0 becomes 1.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: 0, description: 'Input A' },
      { id: 'Y', label: 'Y', dx: 2, dy: 0, description: 'Output Y = ¬A' },
    ],
  },
  {
    type: 'NAND',
    label: 'NAND',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'NAND Gate',
    tooltipPhysics: 'Opposite of AND: outputs 0 only when both inputs are 1. Any digital circuit can be built from NAND gates.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: -1, description: 'Input A' },
      { id: 'B', label: 'B', dx: -2, dy: 1, description: 'Input B' },
      { id: 'Y', label: 'Y', dx: 2, dy: 0, description: 'Output Y = ¬(A · B)' },
    ],
  },
  {
    type: 'NOR',
    label: 'NOR',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'NOR Gate',
    tooltipPhysics: 'Opposite of OR: outputs 1 only when both inputs are 0.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: -1, description: 'Input A' },
      { id: 'B', label: 'B', dx: -2, dy: 1, description: 'Input B' },
      { id: 'Y', label: 'Y', dx: 2, dy: 0, description: 'Output Y = ¬(A + B)' },
    ],
  },
  {
    type: 'XOR',
    label: 'XOR',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'XOR Gate',
    tooltipPhysics: 'Outputs 1 when inputs A and B are DIFFERENT (one is 1 and the other is 0). Key building block for binary adders.',
    pins: [
      { id: 'A', label: 'A', dx: -2, dy: -1, description: 'Input A' },
      { id: 'B', label: 'B', dx: -2, dy: 1, description: 'Input B' },
      { id: 'Y', label: 'Y', dx: 2, dy: 0, description: 'Output Y = A ⊕ B' },
    ],
  },
  {
    type: 'DFF',
    label: 'D Flip-Flop',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'D Flip-Flop (1-Bit Register)',
    tooltipPhysics: 'Saves whatever bit is on D every time the Clock ticks upward, and holds it steady on Q.',
    pins: [
      { id: 'D', label: 'D', dx: -2, dy: -1, description: 'Data Input D' },
      { id: 'CLK', label: '>', dx: -2, dy: 1, description: 'Rising-Edge Clock Input' },
      { id: 'Q', label: 'Q', dx: 2, dy: -1, description: 'Latched Output Q' },
      { id: 'NQ', label: '~Q', dx: 2, dy: 1, description: 'Inverted Output ~Q' },
    ],
  },
  {
    type: 'SR_LATCH',
    label: 'Memory',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.25,
    maxVoltageV: 14,
    tooltipTitle: 'SR Memory Latch (1 Bit)',
    tooltipPhysics: 'Stores 1 bit of memory: pulse S (Set) to remember 1, pulse R (Reset) to clear back to 0.',
    pins: [
      { id: 'S', label: 'S', dx: -2, dy: -1, description: 'Set Input (Latches Q=1)' },
      { id: 'R', label: 'R', dx: -2, dy: 1, description: 'Reset Input (Clears Q=0)' },
      { id: 'Q', label: 'Q', dx: 2, dy: -1, description: 'Latched Output Q' },
      { id: 'NQ', label: '~Q', dx: 2, dy: 1, description: 'Inverted Output ~Q' },
    ],
  },
  {
    type: 'COUNTER4',
    label: 'Counter',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.3,
    maxVoltageV: 14,
    tooltipTitle: '4-Bit Binary Counter (0–15)',
    tooltipPhysics: 'Counts up by 1 in binary on every Clock tick (0 to 15). Wire Q0–Q3 into a 7-Seg Display to watch it count.',
    pins: [
      { id: 'CLK', label: 'CLK', dx: -3, dy: -1, description: 'Rising-Edge Clock Input' },
      { id: 'RST', label: 'RST', dx: -3, dy: 1, description: 'Active-High Reset to 0' },
      { id: 'Q0', label: 'Q0', dx: 3, dy: -2, description: 'Bit 0 Output (Weight 1)' },
      { id: 'Q1', label: 'Q1', dx: 3, dy: -1, description: 'Bit 1 Output (Weight 2)' },
      { id: 'Q2', label: 'Q2', dx: 3, dy: 1, description: 'Bit 2 Output (Weight 4)' },
      { id: 'Q3', label: 'Q3', dx: 3, dy: 2, description: 'Bit 3 Output (Weight 8)' },
    ],
  },
  {
    type: 'SHIFT4',
    label: 'Shift Reg',
    shortUnit: 'V',
    category: 'digital',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 12,
    stepVal: 0.1,
    maxPowerW: 0.3,
    maxVoltageV: 14,
    tooltipTitle: '4-Bit Shift Register',
    tooltipPhysics: 'Passes a stream of 0s and 1s down a line (Q0 → Q1 → Q2 → Q3) one step per Clock tick.',
    pins: [
      { id: 'DIN', label: 'IN', dx: -3, dy: -1, description: 'Serial Data Input' },
      { id: 'CLK', label: 'CLK', dx: -3, dy: 1, description: 'Rising-Edge Shift Clock' },
      { id: 'Q0', label: 'Q0', dx: 3, dy: -2, description: 'Stage 0 Output' },
      { id: 'Q1', label: 'Q1', dx: 3, dy: -1, description: 'Stage 1 Output' },
      { id: 'Q2', label: 'Q2', dx: 3, dy: 1, description: 'Stage 2 Output' },
      { id: 'Q3', label: 'Q3', dx: 3, dy: 2, description: 'Stage 3 Output' },
    ],
  },
  {
    type: 'SEG7',
    label: '7-Seg',
    shortUnit: 'HEX',
    category: 'digital',
    defaultValue: 5,
    minVal: 5,
    maxVal: 5,
    stepVal: 1,
    maxPowerW: 0.4,
    maxVoltageV: 12,
    tooltipTitle: '7-Segment Number Display',
    tooltipPhysics: 'Turns 4 binary wires (1, 2, 4, 8) into a glowing number or hex digit from 0 to F.',
    pins: [
      { id: 'B0', label: '1', dx: -3, dy: -2, description: 'Bit 0 (LSB = 1)' },
      { id: 'B1', label: '2', dx: -3, dy: -1, description: 'Bit 1 (Weight = 2)' },
      { id: 'B2', label: '4', dx: -3, dy: 1, description: 'Bit 2 (Weight = 4)' },
      { id: 'B3', label: '8', dx: -3, dy: 2, description: 'Bit 3 (MSB = 8)' },
    ],
  },

  // CHIPS & MICROCONTROLLERS
  {
    type: 'FPGA',
    label: 'FPGA',
    shortUnit: 'LUT4',
    category: 'chips',
    defaultValue: 5,
    minVal: 3.3,
    maxVal: 5,
    stepVal: 0.1,
    maxPowerW: 0.45,
    maxVoltageV: 6.5,
    tooltipTitle: 'FPGA Logic Block (LUT4)',
    tooltipPhysics: 'Reprogrammable hardware chip. Uses a truth table to turn 4 inputs (I0–I3) into any custom logic on Y0 and Y1. Edit it in Labs → FPGA.',
    pins: [
      { id: 'I0', label: 'I0', dx: -3, dy: -2, description: 'FPGA LUT Input 0 (LSB)' },
      { id: 'I1', label: 'I1', dx: -3, dy: -1, description: 'FPGA LUT Input 1' },
      { id: 'I2', label: 'I2', dx: -3, dy: 1, description: 'FPGA LUT Input 2' },
      { id: 'I3', label: 'I3', dx: -3, dy: 2, description: 'FPGA LUT Input 3 (MSB)' },
      { id: 'Y0', label: 'Y0', dx: 3, dy: -1, description: 'Synthesized Logic Output Y0' },
      { id: 'Y1', label: 'Y1', dx: 3, dy: 1, description: 'Synthesized Logic Output Y1' },
    ],
  },
  {
    type: 'ARDUINO',
    label: 'Arduino',
    shortUnit: 'Hz',
    category: 'chips',
    defaultValue: 2.5,
    minVal: 0.5,
    maxVal: 15,
    stepVal: 0.5,
    param2Label: 'DUTY',
    defaultParam2: 50,
    minParam2: 10,
    maxParam2: 90,
    stepParam2: 5,
    maxPowerW: 0.2,
    maxCurrentA: 0.04, // 40mA absolute max per ATmega328P GPIO pin
    maxVoltageV: 6.0,
    tooltipTitle: 'Arduino Uno',
    tooltipPhysics: 'A small programmable computer board. Gives 5V power and switches pins D13, D11, and D9 on and off to drive lights or transistors (keep pin current under 40 mA).',
    pins: [
      { id: 'VCC', label: '5V', dx: -4, dy: -2, description: '+5.0V Regulated Supply' },
      { id: 'GND', label: 'GND', dx: -4, dy: 0, description: '0V Ground Reference' },
      { id: 'A0', label: 'A0', dx: -4, dy: 2, description: 'Analog ADC Input A0 (0–5V)' },
      { id: 'D13', label: 'D13', dx: 4, dy: -2, description: 'Digital Pin 13 (PWM / Clock Output)' },
      { id: 'D11', label: 'D11', dx: 4, dy: 0, description: 'Digital Pin 11 (Inverted Phase Output)' },
      { id: 'D9', label: 'D9', dx: 4, dy: 2, description: 'Digital Pin 9 (A0 Threshold Output)' },
    ],
  },
  {
    type: 'IC555',
    label: '555 Timer',
    shortUnit: 'V',
    category: 'chips',
    defaultValue: 5,
    minVal: 3,
    maxVal: 15,
    stepVal: 0.5,
    maxPowerW: 0.6,
    maxVoltageV: 18,
    tooltipTitle: 'NE555 Timer Chip',
    tooltipPhysics: 'Classic timing chip used to make blinking lights, buzzers, and square waves using resistors and a capacitor.',
    pins: [
      { id: 'VCC', label: 'VCC', dx: -3, dy: -2, description: 'Pin 8: Supply Voltage' },
      { id: 'DIS', label: 'DIS', dx: -3, dy: 0, description: 'Pin 7: Open-Collector Discharge' },
      { id: 'GND', label: 'GND', dx: -3, dy: 2, description: 'Pin 1: Ground' },
      { id: 'OUT', label: 'OUT', dx: 3, dy: -2, description: 'Pin 3: Timer Output' },
      { id: 'THR', label: 'THR', dx: 3, dy: 0, description: 'Pin 6: Threshold (> ⅔Vcc)' },
      { id: 'TRG', label: 'TRG', dx: 3, dy: 2, description: 'Pin 2: Trigger (< ⅓Vcc)' },
    ],
  },
];

CATALOG.push(...EXTRA_ITEMS);
const BY_TYPE = new Map(CATALOG.map((c) => [c.type as string, c]));

export function getCatalogItem(type: ComponentType): CatalogItem {
  return BY_TYPE.get(type) ?? CATALOG[0];
}

export function getComponentPins(
  comp: CircuitComponent,
  customChips: CustomChipDefinition[]
): PinDef[] {
  if (comp.type === 'CUSTOM_IC' && comp.customChipId) {
    const chip = customChips.find((c) => c.id === comp.customChipId);
    if (chip) return chip.pins;
  }
  return getCatalogItem(comp.type).pins;
}

export function getPinWorldPos(
  comp: CircuitComponent,
  pin: PinDef
): { x: number; y: number } {
  const rad = (comp.rotation * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const rx = pin.dx * cos - pin.dy * sin;
  const ry = pin.dx * sin + pin.dy * cos;
  return {
    x: comp.x + rx,
    y: comp.y + ry,
  };
}

export function formatSI(val: number, unit: string): string {
  if (unit === '0V' || unit === '' || unit === 'LUT4' || unit === 'HEX') return unit;
  if (/^( cells|%| mT|°|N$|mA|s$|β|:1|× )/.test(unit)) return `${Number(val.toFixed(2))}${unit}`;
  const abs = Math.abs(val);
  if (abs === 0) return `0${unit}`;
  if (abs >= 1e6) return `${(val / 1e6).toFixed(1)}M${unit}`;
  if (abs >= 1e3) return `${(val / 1e3).toFixed(1)}k${unit}`;
  if (abs >= 1) return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}${unit}`;
  if (abs >= 1e-3) return `${(val * 1e3).toFixed(1)}m${unit}`;
  if (abs >= 1e-6) return `${(val * 1e6).toFixed(0)}μ${unit}`;
  if (abs >= 1e-9) return `${(val * 1e9).toFixed(0)}n${unit}`;
  return `${val.toExponential(1)}${unit}`;
}

export function formatElec(val: number, unit: string): string {
  const abs = Math.abs(val);
  if (abs < 5e-5) return `0.0${unit}`;
  if (abs >= 1) return `${val.toFixed(2)}${unit}`;
  if (abs >= 1e-3) return `${(val * 1e3).toFixed(1)}m${unit}`;
  return `${(val * 1e6).toFixed(0)}μ${unit}`;
}
