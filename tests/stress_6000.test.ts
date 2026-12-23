import { stepCircuitPhysics } from '../src/lib/physics.ts';
import { PRESETS, TUTORIALS } from '../src/lib/presets.ts';
import { INITIAL_CUSTOM_CHIPS } from '../src/lib/catalog.ts';
import { compileArduinoCode, synthesizeVerilogToLut4, validateSourceSyntax } from '../src/lib/compiler.ts';
import { exportCircuitJson, importCircuitJson } from '../src/lib/exportUtils.ts';
import type { CircuitComponent, StressConfig, Wire } from '../src/lib/types.ts';

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function makeStress(overrides: Partial<StressConfig> = {}): StressConfig {
  return {
    ambientTempC: 25,
    voltageSurge: 1.0,
    emiNoiseV: 0,
    clockOverdrive: 1.0,
    burnoutEnabled: true,
    physicsMode: 'realistic',
    ...overrides,
  };
}

let total = 0;
let passed = 0;
let failed = 0;
const failureBuckets: Record<string, { count: number; sample: string }> = {};

function check(bucket: string, ok: boolean, detail: string) {
  total++;
  if (ok) {
    passed++;
  } else {
    failed++;
    if (!failureBuckets[bucket]) {
      failureBuckets[bucket] = { count: 0, sample: detail };
    }
    failureBuckets[bucket].count++;
  }
}

// 1. Ohm's Law & Extreme R/V Sweeps (1,500 cases)
const voltages = [-100, -15, -5, -0.001, 0, 0.001, 1.5, 3.3, 5, 9, 12, 24, 50, 120, 1000];
const resistances = [0, -100, 0.001, 0.1, 1, 10, 47, 100, 220, 330, 1000, 10000, 100000, 1e6, 1e9, NaN, Infinity, -Infinity];
for (const v of voltages) {
  for (const r of resistances) {
    for (const mode of ['realistic', 'limited', 'sandbox'] as const) {
      for (const temp of [-40, 25, 85, 150, 250]) {
        const comps: CircuitComponent[] = [
          { id: 'V1', type: 'VDC', label: 'V1', x: 0, y: 0, rotation: 0, value: v, color: '#000', pinVoltages: {}, branchCurrent: 0, power: 0 },
          { id: 'R1', type: 'R', label: 'R1', x: 4, y: 0, rotation: 0, value: r, color: '#000', pinVoltages: {}, branchCurrent: 0, power: 0 },
          { id: 'G1', type: 'GND', label: 'GND', x: 4, y: 4, rotation: 0, value: 0, color: '#000', pinVoltages: {}, branchCurrent: 0, power: 0 },
        ];
        const wires: Wire[] = [
          { id: 'w1', fromCompId: 'V1', fromPinId: 'POS', toCompId: 'R1', toPinId: 'A', voltage: 0, current: 0 },
          { id: 'w2', fromCompId: 'R1', fromPinId: 'B', toCompId: 'G1', toPinId: 'GND', voltage: 0, current: 0 },
          { id: 'w3', fromCompId: 'V1', fromPinId: 'NEG', toCompId: 'G1', toPinId: 'GND', voltage: 0, current: 0 },
        ];
        try {
          stepCircuitPhysics(comps, wires, INITIAL_CUSTOM_CHIPS, 0.01, 0.002, makeStress({ physicsMode: mode, burnoutEnabled: mode === 'realistic', ambientTempC: temp }));
          const r1 = comps[1];
          const finite = Number.isFinite(r1.branchCurrent) && Number.isFinite(r1.power);
          check('ohm_non_finite', finite, `V=${v}, R=${r}, mode=${mode}, T=${temp} -> I=${r1.branchCurrent}, P=${r1.power}`);
          if (r > 0 && Number.isFinite(r) && Number.isFinite(v)) {
            const expectedI = v / r;
            const err = Math.abs(r1.branchCurrent - expectedI) / Math.max(1e-6, Math.abs(expectedI));
            if (mode === 'sandbox') {
              check('ohm_accuracy_sandbox', err < 0.05, `V=${v}, R=${r} -> got I=${r1.branchCurrent}, expected=${expectedI}`);
            }
          }
          if (r <= 0 || !Number.isFinite(r)) {
            check('ohm_invalid_R_accepted', r1.branchCurrent === 0 || !Number.isFinite(r1.branchCurrent), `Invalid R=${r} produced I=${r1.branchCurrent}`);
          }
        } catch (e: any) {
          check('ohm_throw', false, `V=${v}, R=${r} threw: ${e?.message}`);
        }
      }
    }
  }
}

// 2. Presets x Stress Sweeps (2,400+ cases)
const surges = [0.5, 1.0, 1.5, 2.5, 5.0];
const temps = [-40, 0, 25, 75, 125, 180];
const emis = [0, 0.5, 2.0, 10.0];
for (const preset of PRESETS) {
  for (const surge of surges) {
    for (const temp of temps) {
      for (const emi of emis) {
        const comps = clone(preset.components);
        const wires = clone(preset.wires);
        try {
          for (let s = 0; s < 3; s++) {
            stepCircuitPhysics(comps, wires, INITIAL_CUSTOM_CHIPS, 0.01 * s, 0.002, makeStress({ voltageSurge: surge, ambientTempC: temp, emiNoiseV: emi }));
          }
          const anyNaN = comps.some((c) => !Number.isFinite(c.branchCurrent) || !Number.isFinite(c.power) || Object.values(c.pinVoltages).some((pv) => !Number.isFinite(pv)));
          check('preset_nan_or_inf', !anyNaN, `preset=${preset.id} surge=${surge} T=${temp} emi=${emi}`);
          const anyNegZero = comps.some((c) => Object.values(c.pinVoltages).some((pv) => Object.is(pv, -0) || (pv < 0 && pv > -1e-4)));
          check('preset_neg_zero_artifact', !anyNegZero, `preset=${preset.id} surge=${surge} T=${temp} emi=${emi}`);
          if (surge === 1.0 && temp === 25 && emi === 0) {
            const blown = comps.filter((c) => c.blown).map((c) => `${c.id}:${c.failureReason}`);
            check('preset_nominal_burnout', blown.length === 0, `preset=${preset.id} blew at nominal: ${blown.join(', ')}`);
          }
        } catch (e: any) {
          check('preset_throw', false, `preset=${preset.id} threw: ${e?.message}`);
        }
      }
    }
  }
}

// 3. Arduino C Compiler Adversarial Fuzzing (1,200 cases)
const badAvrSnippets = [
  'void loop() { digitalWrite(13, HIGH) }',
  'void loop() { asdfghjkl; }',
  'void loop() { 12345 = "hello"; }',
  'void loop() { int x = ; }',
  'void loop() { digitalWrite(999, 999); }',
  'void loop() { while(1) {} }',
  'void loop() { if (true { } }',
  'void loop() { char *s = "unterminated; }',
  'void loop() { /* unclosed comment }',
  'void setup() {} void loop() { foo(bar(baz)); }',
];
for (let i = 0; i < 120; i++) {
  for (const snippet of badAvrSnippets) {
    const code = snippet + `\n// seed ${i}`;
    const err = validateSourceSyntax(code, 'avr');
    const compiled = compileArduinoCode(code);
    const shouldReject = snippet.includes('asdfghjkl') || snippet.includes('12345 =') || snippet.includes('int x = ;') || snippet.includes('999, 999') || snippet.includes('foo(bar(baz))') || !snippet.includes(';');
    if (shouldReject) {
      check('compiler_accepts_invalid_avr', Boolean(err) || Boolean(compiled.error), `Accepted bad AVR: ${snippet}`);
    } else {
      check('compiler_rejects_avr', Boolean(err) || Boolean(compiled.error), `Missed error: ${snippet}`);
    }
  }
}

// 4. Verilog LUT4 Synthesizer Fuzzing (600 cases)
const badVerilogSnippets = [
  'module top(); assign Y0 = I0 ^ I1 endmodule',
  'module top(); assign Y0 = ; endmodule',
  'module top(); assign Y0 = I0 & & I1; endmodule',
  'module top(); garbage token; endmodule',
  'module top(); assign Y0 = (I0 ^ I1; endmodule',
  'assign Y0 = I0;',
];
for (let i = 0; i < 100; i++) {
  for (const snippet of badVerilogSnippets) {
    const res = synthesizeVerilogToLut4(snippet + `\n// ${i}`);
    check('verilog_accepts_invalid', !res.ok, `Accepted bad Verilog: ${snippet}`);
  }
}

// 5. Save/Load JSON Edge Cases (600 cases)
const badJsons = [
  '',
  'null',
  '{}',
  '[]',
  '{"components":"bad","wires":[]}',
  '{"components":[{"id":"1"}],"wires":[]}',
  '{"components":[],"wires":[{"fromCompId":"NOPE"}]}',
  '{"components":[{"id":"1","type":"R","value":-999}],"wires":[]}',
  '{"components":[{"id":"<script>alert(1)</script>","type":"R","value":100}],"wires":[]}',
  '{invalid json',
];
for (let i = 0; i < 60; i++) {
  for (const j of badJsons) {
    const parsed = importCircuitJson(j);
    if (j === '' || j === '{invalid json' || j === 'null' || j === '[]' || j === '{}') {
      check('json_accepts_corrupt', parsed === null, `Accepted corrupt JSON: ${j}`);
    } else {
      check('json_weak_validation', parsed === null, `Accepted dubious JSON: ${j}`);
    }
  }
}

console.log(`=== STRESS TEST REPORT ===`);
console.log(`Total checks: ${total}`);
console.log(`Passed:       ${passed}`);
console.log(`Failed:       ${failed}`);
console.log(`Failure rate: ${((failed / total) * 100).toFixed(2)}%`);
console.log(`\n=== FAILURE BUCKETS ===`);
for (const [bucket, info] of Object.entries(failureBuckets).sort((a, b) => b[1].count - a[1].count)) {
  console.log(`- ${bucket}: ${info.count} failures | e.g. ${info.sample}`);
}
if (failed > 0) process.exitCode = 1;
