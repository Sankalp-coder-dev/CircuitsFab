<script lang="ts">
  import rows from "../lib/accuracy.json";
  const off = (x: { mine: number; ref: number }) => (Math.abs(x.mine - x.ref) / Math.abs(x.ref)) * 100;
  const list = [...rows].sort((a, b) => off(a) - off(b));
  const close = rows.filter((x) => off(x) < 0.5).length;
</script>

<main>
  <div class="in">
    <h1>{close} of {rows.length} test circuits land within half a percent of ngspice</h1>
    <p>ngspice is the open source version of SPICE, the program chip designers have trusted since the 1970s. We drew the same circuits in both, gave the LEDs and transistors the same properties, and compared one number from each.</p>
    <div class="scroll"><table>
      <thead><tr><th>Circuit</th><th>Measured</th><th class="r">CircuitFab</th><th class="r">ngspice</th><th>Difference</th></tr></thead>
      <tbody>{#each list as x}<tr><td>{x.name}</td><td>{x.what}</td><td class="r">{x.mine.toFixed(3)} {x.unit}</td><td class="r">{x.ref.toFixed(3)} {x.unit}</td><td><div class="d"><span class:big={off(x) > 1} style={`width:${Math.min(100, off(x) * 5)}%`}></span><b>{off(x) < 0.01 ? "under 0.01" : off(x).toFixed(2)}%</b></div></td></tr>{/each}</tbody>
    </table></div>
    <h2>Where it is less exact, and why</h2>
    <p><b>Ringing circuits</b> read a little low. The simulator moves forward in 0.6 millisecond steps using a method that never blows up but slightly damps fast swings.</p>
    <p><b>A transistor that is fully on</b> is off by about ten thousandths of a volt. On a number as small as 0.05V that looks like a big percentage, but you could not see it on a normal meter.</p>
    <p><b>Motors, bulbs, sensors and relays</b> are not in this table. They use typical values, not a particular product’s datasheet. The next test is a real breadboard and a real meter.</p>
  </div>
</main>

<style>
  main { height: calc(100vh - 50px); overflow-y: auto; background: #fff; }
  .in { max-width: 1060px; margin: 0 auto; padding: clamp(28px, 5vw, 60px) clamp(16px, 4vw, 48px); }
  h1 { font-size: clamp(30px, 4vw, 46px); line-height: 1.08; letter-spacing: -0.02em; text-wrap: balance; max-width: 20ch; }
  h2 { font-size: 26px; margin-top: 40px; }
  p { font-size: 17px; line-height: 1.6; max-width: 68ch; margin-top: 14px; }
  .scroll { overflow-x: auto; margin-top: 28px; }
  table { width: 100%; border-collapse: collapse; font-size: 16px; min-width: 720px; }
  th { text-align: left; font-size: 14px; padding: 8px 12px 8px 0; border-bottom: 2px solid #17191c; }
  td { padding: 12px 12px 12px 0; border-bottom: 1px solid #c9ced6; }
  .r { text-align: right; font-variant-numeric: tabular-nums; padding-right: 20px; white-space: nowrap; }
  .d { display: flex; align-items: center; gap: 8px; width: 190px; }
  .d span { display: block; height: 14px; min-width: 3px; background: #2563eb; flex-shrink: 1; }
  .d span.big { background: #e11d2e; }
  .d b { font-size: 15px; white-space: nowrap; }
</style>
