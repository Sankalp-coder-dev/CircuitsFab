import type { ComponentType } from './types.ts';

export interface GlossaryEntry {
  plain: string;
  broaderRole: string;
  tip: string;
}

export interface ConceptGuide {
  id: string;
  question: string;
  shortAnswer: string;
  explanation: string;
  example: string;
}

export const CONCEPT_GUIDES: ConceptGuide[] = [
  {
    id: 'why-07v-drop',
    question: 'Why do silicon diodes and transistors always drop ~0.7V?',
    shortAnswer: 'Every silicon P-N junction has a built-in electrical barrier of about 0.65V–0.7V that electrons must pay like a tollgate to cross.',
    explanation:
      'Inside a silicon diode (or the Base-to-Emitter junction of an NPN transistor), two specially treated layers of silicon meet: P-type (missing electrons) and N-type (extra electrons). Where they touch, electrons diffuse across and create a thin empty strip called the depletion zone with a natural electric field blocking more flow. Pushing current forward requires enough voltage to flatten that barrier—for silicon, physics fixes that barrier right around 0.7V.',
    example:
      'Put 5.0V into a silicon diode + resistor: the diode takes ~0.7V, leaving 4.3V for the resistor. On an NPN transistor, Base sits ~0.7V above Emitter whenever it is turned ON. Schottky diodes use metal-to-silicon junctions so their barrier is smaller (~0.3V), while LEDs use wider-bandgap materials so their voltage drop matches the energy of the light color they emit (Red ~1.8V, Green ~2.2V, Blue/White ~3.1V).',
  },
  {
    id: 'why-led-resistor',
    question: 'Why does an LED blow up without a resistor?',
    shortAnswer: 'Once voltage crosses an LED’s turn-on voltage (~1.8V), its resistance collapses and current shoots up like a cliff.',
    explanation:
      'A resistor follows a gentle straight line (double the voltage, double the current). A diode or LED follows an exponential curve: below ~1.6V almost zero current flows, at 1.8V a nice glow starts, and by 2.2V it tries to pull hundreds of milliamps—far past its 30 mA melt limit. Putting a resistor in series absorbs the leftover voltage (Supply − LED voltage) and turns it into a steady, safe current.',
    example:
      'With a 5V battery and a 1.8V Red LED, there is 5.0V − 1.8V = 3.2V left over. Through a 220Ω resistor, current is 3.2V ÷ 220Ω = 14.5 mA (bright and safe). Through a 25Ω resistor, current spikes to 128 mA—instantly burning out the LED.',
  },
  {
    id: 'why-ground',
    question: 'Why does every circuit need Ground (0V)?',
    shortAnswer: 'Voltage is always a difference between two points, and current only flows in a complete loop.',
    explanation:
      'Saying a pin is "at 5V" really means "5 volts higher than Ground (0V)", just like saying a building is 50 feet tall means 50 feet above street level. If you connect a wire to 5V but never give electricity a return path back to the battery’s negative (−) terminal (Ground), charges have nowhere to go and zero current flows.',
    example:
      'In CircuitFab, every Ground (0V) symbol, Arduino GND pin, and 555 GND pin is automatically connected to the same 0V reference bus, keeping schematics clean.',
  },
  {
    id: 'how-transistors-switch',
    question: 'How does a transistor act as a switch (and build computers)?',
    shortAnswer: 'A tiny signal on one pin opens or closes a much larger current path between the other two pins.',
    explanation:
      'An NPN transistor has three legs: Base (control), Collector (in), and Emitter (out). When Base rises ~0.7V above Emitter and a tiny current (~1–2 mA) flows into Base, the transistor unlocks a 100× larger path from Collector to Emitter (dropping only ~0.1–0.2V when fully ON). A MOSFET (NMOS) does the same job using voltage alone on its Gate pin with almost zero input current—making it ideal for modern CPUs with billions of switches.',
    example:
      'An Arduino pin can only safely output 40 mA, so instead of powering a heavy load directly, the pin sends 2 mA through a base resistor into Q1, and Q1 switches the full load cleanly to ground.',
  },
  {
    id: 'how-capacitors-work',
    question: 'How do capacitors smooth bumpy voltage and make timers?',
    shortAnswer: 'Capacitors store charge like tiny tanks; filling or draining them through a resistor takes a predictable amount of time.',
    explanation:
      'A capacitor resists sudden voltage jumps. When you feed a choppy 0V/5V square wave through a resistor into a capacitor, the capacitor charges up during the HIGH pulses and slowly drains during the LOW pauses—smoothing the pulses into a steady average voltage. The speed of charging is controlled by R × C (bigger resistor or bigger capacitor = slower, smoother response).',
    example:
      'In the UNO + NPN preset, R3 (4.7kΩ) and C1 (95µF) smooth the pulsing signal into a steady ~2.6V reading on Arduino pin A0. In the 555 Blinker, the chip watches the capacitor cross 1/3 and 2/3 of supply voltage to flip its output back and forth forever.',
  },
  {
    id: 'how-fpga-works',
    question: 'How does an FPGA work (what is a 4-input LUT)?',
    shortAnswer: 'Instead of fixed logic gates, an FPGA stores a 16-row truth table in tiny memory cells and looks up the answer instantly.',
    explanation:
      'With ordinary chips, an AND gate is an AND gate forever. Inside an FPGA, each Logic Block contains a Look-Up Table (LUT4): 16 tiny 1-bit memory cells holding the desired output (0 or 1) for every possible combination of 4 inputs (I0, I1, I2, I3). Whenever the inputs change, they select one of the 16 rows and output that stored bit immediately—letting software rewrite real digital hardware.',
    example:
      'In the FPGA Adder preset, changing the 16 bits in Labs → FPGA turns the exact same chip from a Full Adder into a Parity Checker, Multiplexer, or custom Boolean function without moving a single wire.',
  },
  {
    id: 'why-parts-burn-out',
    question: 'Why do real components burn out (Power = Voltage × Current)?',
    shortAnswer: 'Every milliwatt of electrical power turns directly into heat inside a tiny package.',
    explanation:
      'Power in Watts equals Voltage drop times Current (P = V × I). A standard 1/4W resistor can only shed 250 mW of heat into the air before its core climbs past 150°C and chars open. An Arduino Uno GPIO pin uses microscopic internal MOSFETs that overheat past 40 mA. Electrolytic capacitors break down if voltage exceeds their 16V insulation rating—and hot room temperatures reduce how much extra heat any part can safely take.',
    example:
      'Try putting 12V across a 100Ω resistor: current is 120 mA, power is 12V × 0.12A = 1.44W—almost 6× the 0.25W limit of a standard resistor, so it burns out in Realistic mode.',
  },
];

export const GLOSSARY_INFO: Partial<Record<ComponentType, GlossaryEntry>> = {
  VDC: {
    plain: 'Pushes electricity steadily in one direction at a fixed voltage, like a battery or USB power adapter.',
    broaderRole: 'Provides the voltage pressure that drives current through every branch of your circuit.',
    tip: 'Always complete a loop from its + terminal back to its − terminal (or Ground).',
  },
  VAC: {
    plain: 'Swings voltage smoothly between positive and negative in a sine wave.',
    broaderRole: 'Used to test audio circuits, diode rectifiers, filters, and amplifiers.',
    tip: 'Adjust both amplitude (V) and frequency (Hz) to watch how capacitors and inductors react.',
  },
  GND: {
    plain: 'The shared 0V reference point for your entire circuit.',
    broaderRole: 'All voltages are measured relative to Ground, and current returns here to complete the circuit.',
    tip: 'Every Ground symbol you place on the board is automatically tied together.',
  },
  R: {
    plain: 'Slows down electric current and drops excess voltage as heat.',
    broaderRole: 'Protects LEDs and transistor bases, splits voltages in dividers, and sets timing with capacitors.',
    tip: 'Standard 1/4W resistors handle up to 250 mW. Use 220Ω–330Ω for a 5V LED.',
  },
  C: {
    plain: 'Stores electrical charge briefly between two plates and resists sudden voltage changes.',
    broaderRole: 'Smooths noisy power rails, filters PWM into steady DC, and sets blink timing in 555 circuits.',
    tip: 'Rated to 16V in Realistic mode—higher voltage will puncture the dielectric.',
  },
  L: {
    plain: 'A copper coil that stores energy in a magnetic field and resists sudden changes in current.',
    broaderRole: 'Used in power converters, radio tuners, and high-frequency filters.',
    tip: 'Acts almost like a plain wire to steady DC, but pushes back strongly against fast AC changes.',
  },
  SW: {
    plain: 'A mechanical break in a wire that you click to open or close.',
    broaderRole: 'Lets you manually turn power or signals on and off while the simulation runs.',
    tip: 'Click directly on the switch on the canvas to toggle it.',
  },
  LED: {
    plain: 'A one-way diode that emits light when current flows from + (Anode) to − (Cathode).',
    broaderRole: 'Gives instant visual feedback on circuit state, PWM brightness, or digital logic outputs.',
    tip: 'Always pair with a series resistor (like 220Ω on 5V) to keep current safely under 30 mA.',
  },
  DIODE: {
    plain: 'A one-way electrical valve that conducts from + to − once voltage exceeds ~0.7V.',
    broaderRole: 'Protects circuits from backward batteries and converts AC waves into one-way DC.',
    tip: 'Drops ~0.7V across its silicon P-N junction while conducting.',
  },
  ZENER: {
    plain: 'A special diode engineered to conduct backward at an exact voltage (Vz) to hold a rail steady.',
    broaderRole: 'Builds simple voltage regulators and protects sensitive pins from voltage spikes.',
    tip: 'Wire it backward (Cathode to the regulated rail, Anode to Ground) with a series resistor upstream.',
  },
  POT: {
    plain: 'An adjustable 3-pin voltage divider with a sliding wiper knob.',
    broaderRole: 'Dials any smooth voltage between its top and bottom pins—like a volume knob or dimmer.',
    tip: 'Connect pin 1 to 5V and pin 3 to Ground, then take your variable 0–5V output from W (Wiper).',
  },
  FUSE: {
    plain: 'A resettable safety link that deliberately opens first if current exceeds its rating.',
    broaderRole: 'Protects power supplies, chips, and LEDs from accidental short circuits.',
    tip: 'Place it right next to your power supply so it guards the whole board.',
  },
  BUZZER: {
    plain: 'A piezoelectric tone maker that activates whenever voltage across + and − exceeds 2V.',
    broaderRole: 'Turns electrical signals into an audible alert.',
    tip: 'Great for testing threshold alarms or 555 timer outputs.',
  },
  NPN: {
    plain: 'A 3-pin current-controlled switch: a tiny current into Base (B) opens a much larger Collector → Emitter path.',
    broaderRole: 'Lets low-current microcontroller pins safely switch higher-current loads to ground.',
    tip: 'Base sits ~0.7V above Emitter when ON. Always put a 1kΩ–4.7kΩ resistor in front of Base.',
  },
  PNP: {
    plain: 'The mirror image of an NPN transistor: turns ON when Base (B) is pulled ~0.7V below Emitter (E).',
    broaderRole: 'Used for high-side switching (connecting a load up to the positive rail).',
    tip: 'Remember it is active-LOW: pulling Base toward Ground turns it ON.',
  },
  NMOS: {
    plain: 'A voltage-controlled switch: raise Gate (G) above its threshold voltage to connect Drain (D) to Source (S).',
    broaderRole: 'The core building block of modern CPUs, memory, and efficient power switching.',
    tip: 'Draws virtually zero steady current into its Gate pin.',
  },
  OPAMP: {
    plain: 'Compares its + and − inputs and amplifies their difference dramatically.',
    broaderRole: 'Builds voltage comparators, sensor amplifiers, and active filters.',
    tip: 'Whenever + is higher than −, the output swings high; whenever − is higher, it swings low.',
  },
  LOGIC_IN: {
    plain: 'A clickable digital bit switch outputting either 0 (0V) or 1 (5V).',
    broaderRole: 'Lets you manually feed binary test patterns into gates, latches, and FPGAs.',
    tip: 'Click directly on the tile on the canvas to flip between 0 and 1.',
  },
  CLK: {
    plain: 'A digital square-wave generator that alternates steadily between 0V and 5V.',
    broaderRole: 'Drives counters, flip-flops, and shift registers in lockstep.',
    tip: 'Adjust its Hz slider to speed up or slow down digital circuits.',
  },
  AND: {
    plain: 'Outputs 1 (5V) only when BOTH input A and input B are 1.',
    broaderRole: 'Checks whether two conditions are true at the same time (also forms the Carry of a half adder).',
    tip: 'If either input is 0, the output stays 0.',
  },
  OR: {
    plain: 'Outputs 1 (5V) whenever input A, input B, or both are 1.',
    broaderRole: 'Triggers an output if at least one input signal is active.',
    tip: 'Outputs 0 only when both inputs are 0.',
  },
  NOT: {
    plain: 'Flips a single digital bit: 1 becomes 0, and 0 becomes 1.',
    broaderRole: 'Inverts control signals and helps build oscillators and latches.',
    tip: 'Sometimes called an inverter.',
  },
  NAND: {
    plain: 'Outputs 0 only when both inputs are 1 (the exact opposite of AND).',
    broaderRole: 'A "universal gate"—every other logic gate and entire CPUs can be built purely from NAND gates.',
    tip: 'Tie both inputs together to make a NOT gate.',
  },
  NOR: {
    plain: 'Outputs 1 only when both inputs are 0 (the exact opposite of OR).',
    broaderRole: 'Another universal gate—two cross-coupled NOR gates create an SR Memory Latch.',
    tip: 'Used heavily in Apollo Guidance Computer logic.',
  },
  XOR: {
    plain: 'Outputs 1 when inputs A and B are different (one is 1 and the other is 0).',
    broaderRole: 'Computes the Sum bit of binary addition (0+1=1, 1+1=0 with carry) and parity checks.',
    tip: 'Think of it as a "different?" detector.',
  },
  DFF: {
    plain: 'Captures the bit on D every time the Clock ticks from 0 to 1, and holds it steady on Q.',
    broaderRole: 'Stores synchronized state inside CPUs, registers, and state machines.',
    tip: 'Changes on D are ignored until the next rising Clock edge.',
  },
  SR_LATCH: {
    plain: 'Remembers 1 bit of memory: pulse S (Set) to latch Q = 1, pulse R (Reset) to clear Q = 0.',
    broaderRole: 'Demonstrates how digital hardware stores memory even after an input button is released.',
    tip: 'When both S and R return to 0, it holds its last value.',
  },
  COUNTER4: {
    plain: 'Counts upward in 4-bit binary (0 to 15) on every rising Clock edge.',
    broaderRole: 'Drives number displays, frequency dividers, and memory addresses.',
    tip: 'Wire Q0, Q1, Q2, Q3 straight into pins 1, 2, 4, 8 of a 7-Segment Display to watch it count 0–F.',
  },
  SHIFT4: {
    plain: 'Marches incoming serial bits sideways across 4 outputs (Q0 → Q1 → Q2 → Q3) on each Clock tick.',
    broaderRole: 'Turns 1 serial wire into 4 parallel wires—the core of SPI buses and LED drivers.',
    tip: 'Toggle IN between 0 and 1 while a slow Clock ticks to watch bits walk down the chain.',
  },
  SEG7: {
    plain: 'Reads 4 binary wires (weights 1, 2, 4, 8) and lights up the matching digit from 0 to F.',
    broaderRole: 'Makes binary outputs from counters and FPGA adders readable at a glance.',
    tip: 'Pin 1 = least significant bit (1), Pin 8 = most significant bit (8).',
  },
  FPGA: {
    plain: 'A reprogrammable logic chip using two 4-input Look-Up Tables (LUT4) to map inputs I0–I3 to outputs Y0 and Y1.',
    broaderRole: 'Lets you invent custom digital hardware (adders, muxes, ALUs) without rewiring discrete gates.',
    tip: 'Open Labs → FPGA & Chip Foundry to edit its truth table or write Verilog.',
  },
  ARDUINO: {
    plain: 'A programmable microcontroller board with 5V/GND power rails, digital output pins (D13, D11, D9), and an analog sensor input (A0).',
    broaderRole: 'Runs C-style firmware to blink LEDs, generate PWM signals, and react to voltages on A0.',
    tip: 'Each GPIO pin is rated to 40 mA max—always use a resistor (e.g. 220Ω) when driving an LED.',
  },
  IC555: {
    plain: 'A classic timer IC that toggles its output HIGH and LOW by watching a capacitor bounce between 1/3 and 2/3 of supply voltage.',
    broaderRole: 'Creates reliable blinkers, tone generators, and clock pulses with just two resistors and a capacitor.',
    tip: 'Change the timing resistor or capacitor to tune the blink speed live.',
  },
};
