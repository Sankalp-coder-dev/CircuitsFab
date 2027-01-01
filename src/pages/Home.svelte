<script lang="ts">
  import { createEventDispatcher, onMount } from "svelte";
  import { stepCircuitPhysics } from "../lib/physics.ts";
  import { act } from "../lib/course/engine.ts";
  import { COURSE, LESSONS } from "../lib/course/index.ts";
  import { diagnose, ohms, type Finding } from "../lib/doctor.ts";
  import { getResistorColorBands } from "../lib/renderer3d.ts";
  import { CATALOG } from "../lib/catalog.ts";
  import { partSvg } from "../lib/thumb.ts";
  import { extentOf } from "../lib/moreParts.ts";
  import rows from "../lib/accuracy.json";
  export let back = false; // they have been here before and let us remember it
  const go = createEventDispatcher<{ projects: void; learn: void; accuracy: void; lesson: string }>();

  let b = act({ components: [], wires: [] }, ["add V1 VDC 0,0 5", "add R1 R 9,0 330", "add LED1 LED 18,0", "wire V1.POS R1.A", "wire R1.B LED1.A", "wire LED1.K V1.NEG"]);
  let slider = 62;
  let flow = 0;
  let amps = 0;
  let blown = false;
  let story: Finding | undefined;
  const toOhm = (s: number) => Math.round(Math.pow(10, 1.6 + (s / 100) * 1.75));
  $: r = toOhm(slider);
  $: bands = getResistorColorBands(r);
  function setR() {
    b.components[1].value = toOhm(slider);
  }
  function renew(safe = false) {
    if (safe) { slider = 48; setR(); }
    b = act(b, ["fix LED1"]);
    blown = false;
    story = undefined;
  }
  onMount(() => {
    setR();
    let t = 0, id = 0;
    const tick = () => {
      if (!blown && !document.hidden) {
        for (let i = 0; i < 4; i++) { t += 0.002; stepCircuitPhysics(b.components, b.wires, [], t, 0.002); }
        amps = b.components[2].branchCurrent;
        if (b.components[2].blown && !blown) { blown = true; const f = diagnose(b.components, b.wires)[0]; story = f && { ...f, title: "The LED burned out", text: f.text.replace(/^(.*?\. )R1 is/, "$1The resistor is") }; }
        flow = (flow - Math.min(3.2, amps * 120) + 1000) % 1000;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  });
  $: glow = Math.min(1, amps / 0.025);
  const wall = ["ARDUINO", "MOTOR", "RGB", "NUM8", "RELAY", "TRAFFIC", "SOLAR", "LAMP", "XFMR", "SPEAKER", "ALU4", "LDR", "PIR", "HBRIDGE", "SCR", "BRIDGE", "VMETER", "OPTO", "REG5", "CD4017", "DIP4", "MIC", "TILT", "SEG7"];
  const pic = (t: string) => {
    const c = CATALOG.find((q) => q.type === t)!;
    const e = t === "ARDUINO" ? { l: -108, r: 102, t: -80, b: 80 } : extentOf(c.pins);
    return `<svg viewBox="${e.l - 6} ${e.t - 6} ${e.r - e.l + 12} ${e.b - e.t + 32}" aria-hidden="true">${partSvg(t, null)}</svg>`;
  };
  const off = (x: { mine: number; ref: number }) => (Math.abs(x.mine - x.ref) / Math.abs(x.ref)) * 100;
  $: close = rows.filter((x) => off(x) < 0.5).length;
</script>

<div class="home">
  <section class="hero">
    <div class="inner">
      <div class="copy">
        <h1>Learn electronics by building circuits</h1>
        <p>A circuit lab and a complete course, in your browser. Try it here: lower the resistor until the LED burns out and read what went wrong.</p>
        <div class="cta">
          <button class="go" on:click={() => go("projects")}>{back ? "Continue" : "Start"}</button>
          <button class="alt" on:click={() => go("learn")}>Tutorials</button>
        </div>
      </div>

      <div class="bench">
        <svg viewBox="0 0 640 372" role="img" aria-label="A battery, resistor and LED on a breadboard, running live">
          <defs>
            <pattern id="holes" width="16" height="16" patternUnits="userSpaceOnUse"><rect x="5.5" y="5.5" width="5" height="5" rx="1" fill="#C3C7CE" /></pattern>
          </defs>
          <rect x="150" y="34" width="478" height="322" rx="12" fill="#C99A12" opacity=".45" />
          <rect x="144" y="22" width="478" height="322" rx="12" fill="#FDFDFB" />
          <rect x="144" y="176" width="478" height="14" fill="#E4E6EA" />
          <g fill="url(#holes)"><rect x="160" y="38" width="448" height="32" /><rect x="160" y="86" width="448" height="80" /><rect x="160" y="198" width="448" height="80" /><rect x="160" y="294" width="448" height="32" /></g>
          <path d="M156 34H612M156 290H612" stroke="#E11D2E" stroke-width="2.5" /><path d="M156 74H612M156 330H612" stroke="#2563EB" stroke-width="2.5" />
          <!-- 5V supply -->
          <rect x="14" y="116" width="96" height="164" rx="10" fill="#C99A12" opacity=".45" />
          <rect x="8" y="104" width="96" height="164" rx="10" fill="#22262B" /><rect x="8" y="104" width="96" height="40" rx="10" fill="#E11D2E" /><rect x="8" y="130" width="96" height="16" fill="#E11D2E" />
          <text x="56" y="214" text-anchor="middle" font-size="34" font-weight="700" fill="#fff">5V</text>
          <!-- wires -->
          <g fill="none" stroke-width="9" stroke-linecap="round">
            <path d="M78 104C78 40 130 54 200 54" stroke="#E11D2E" /><path d="M232 54C232 92 232 96 232 126" stroke="#F97316" /><path d="M408 126C430 92 452 92 468 126" stroke="#16A34A" />
            <path d="M500 150C520 230 500 300 440 314" stroke="#22262B" /><path d="M408 314C240 360 78 360 78 268" stroke="#22262B" />
          </g>
          <g fill="none" stroke="#FFF3B0" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 19" stroke-dashoffset={flow} opacity={amps > 0.0004 ? 1 : 0}>
            <path d="M78 104C78 40 130 54 200 54" /><path d="M232 54C232 92 232 96 232 126" /><path d="M408 126C430 92 452 92 468 126" /><path d="M500 150C520 230 500 300 440 314" /><path d="M408 314C240 360 78 360 78 268" />
          </g>
          <!-- resistor -->
          <path d="M232 128H408" stroke="#9AA1AB" stroke-width="5" />
          <path d="M262 128c0-20 12-25 26-21c18 4 46 4 64 0c14-4 26 1 26 21s-12 25-26 21c-18-4-46-4-64 0c-14 4-26-1-26-21z" fill="#E7C98F" /><path d="M262 128c0 20 12 25 26 21c18-4 46-4 64 0c14 4 26-1 26-21z" fill="#CFA963" opacity=".55" />
          {#each bands as col, i}<rect x={279 + i * 22 + (i === 3 ? 8 : 0)} y="109" width="9" height="38" fill={col} />{/each}
          <!-- LED -->
          <path d="M468 126V112M500 150V112" stroke="#9AA1AB" stroke-width="5" />
          {#if !blown}<circle cx="484" cy="74" r={46 + 46 * glow} fill="#FF3B3B" opacity={0.34 * glow} /><circle cx="484" cy="74" r={34 + 24 * glow} fill="#FF5C4D" opacity={0.4 * glow} />{/if}
          <path d="M454 104V70a30 30 0 0 1 60 0V104Z" fill={blown ? "#3B3434" : `rgb(${190 + 65 * glow},${40 + 50 * glow},${46 + 30 * glow})`} /><path d="M448 102H520V114H448Z" fill={blown ? "#2A2525" : "#B4232C"} />
          {#if blown}<path d="M470 60l16 18l-10 10l20 16" stroke="#8B8080" stroke-width="3" fill="none" /><g class="smoke" fill="#6B7280"><circle cx="478" cy="34" r="9" /><circle cx="494" cy="18" r="12" /><circle cx="474" cy="2" r="14" /></g>{:else}<path d="M466 92V72a18 18 0 0 1 9-16" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round" opacity=".55" />{/if}
        </svg>
        <div class="dial">
          <label for="home-r">Resistor <b>{ohms(r)}</b></label>
          <input id="home-r" type="range" min="0" max="100" step="1" bind:value={slider} on:input={setR} disabled={blown} />
          <output>{blown ? "No current" : `${(amps * 1000).toFixed(1)} mA through the LED`}</output>
        </div>
        {#if story}
          <div class="verdict" role="status"><b>{story.title}</b><p>{story.text}</p><button on:click={() => renew(true)}>Replace the LED</button></div>
        {/if}
      </div>
    </div>
  </section>

  <section class="path">
    <div class="inner">
      <h2>Never touched a wire? Start at lesson one.</h2>
      <p class="lede">{LESSONS.length} lessons and challenges. You build in every one, and the simulator checks your work.</p>
      <ol>
        {#each COURSE as u, i}
          <li><button on:click={() => go("lesson", u.lessons[0].id)}><span>{i + 1}</span><b>{u.title}</b><em>{u.lessons.length} {u.lessons.length === 1 ? "lesson" : "lessons"}</em></button></li>
        {/each}
      </ol>
      <button class="alt dark" on:click={() => go("learn")}>Open the tutorials</button>
    </div>
  </section>

  <section class="parts">
    <div class="inner">
      <h2>{CATALOG.length} parts that behave like the real thing</h2>
      <p class="lede">Motors surge when they start. Batteries sag. Relays click over. Regulators get hot.</p>
      <div class="wall">{#each wall as t}<figure><div>{@html pic(t)}</div><figcaption>{CATALOG.find((c) => c.type === t)?.label}</figcaption></figure>{/each}</div>
    </div>
  </section>

  <section class="proof">
    <div class="inner">
      <div><h2>Checked against ngspice</h2><p class="lede">ngspice is a circuit simulator engineers have used for decades. We ran the same {rows.length} circuits in both. {close} of them came out within half a percent.</p><button class="alt" on:click={() => go("accuracy")}>See every result, including the misses</button></div>
      <ul>{#each rows.slice(2, 7) as x}<li><span>{x.name}</span><b>{x.mine.toFixed(3)}{x.unit}</b><em>ngspice {x.ref.toFixed(3)}{x.unit}</em></li>{/each}</ul>
    </div>
  </section>

  <footer><div class="inner"><b>CircuitFab</b><span>Free to use. Built on the open source <a href="https://github.com/Sankalp-coder-dev/CircuitsFab" target="_blank" rel="noreferrer">CircuitFab by Sankalp</a>, MIT license</span><button class="go" on:click={() => go("projects")}>{back ? "Continue" : "Start"}</button></div></footer>
</div>

<style>
  .home { height: calc(100vh - 50px); overflow-y: auto; background: #fff; color: #17191c; }
  .inner { max-width: 1200px; margin: 0 auto; padding: 0 clamp(16px, 4vw, 48px); }
  h1 { font-size: clamp(32px, 4.3vw, 52px); line-height: 1.06; font-weight: 700; letter-spacing: -0.025em; text-wrap: balance; }
  h2 { font-size: clamp(26px, 3vw, 38px); line-height: 1.1; font-weight: 700; letter-spacing: -0.02em; text-wrap: balance; }
  .lede { font-size: 17px; line-height: 1.55; max-width: 60ch; margin-top: 12px; }
  .hero { background: #ffc929; padding: clamp(28px, 5vw, 64px) 0; }
  .hero .inner { display: grid; grid-template-columns: minmax(0, 0.82fr) minmax(0, 1.18fr); gap: clamp(24px, 4vw, 56px); align-items: center; }
  .copy p { font-size: 18px; line-height: 1.5; margin: 18px 0 26px; max-width: 42ch; }
  .cta { display: flex; flex-wrap: wrap; gap: 10px; }
  .go, .alt { min-height: 52px; padding: 0 26px; font-size: 17px; font-weight: 600; border-radius: 10px; }
  .go { background: #17191c; color: #fff; border: 2px solid #17191c; padding: 0 36px; }
  .go:hover { background: #2563eb; border-color: #2563eb; }
  .alt { background: transparent; border: 2px solid #17191c; color: #17191c; }
  .alt:hover { background: #17191c; color: #fff; }
  .bench { position: relative; }
  .bench svg { display: block; width: 100%; height: auto; overflow: visible; }
  .dial { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 16px; align-items: center; margin-top: 16px; background: #fff; border-radius: 10px; padding: 12px 18px; font-size: 16px; }
  .dial b { display: inline-block; min-width: 62px; }
  .dial input { min-width: 0; height: 8px; }
  .dial output { font-weight: 600; font-variant-numeric: tabular-nums; min-width: 190px; text-align: right; }
  .verdict { position: absolute; left: 20%; right: 2%; top: 42%; background: #17191c; color: #fff; border-radius: 12px; padding: 18px 20px; animation: pop 0.25s ease-out; }
  .verdict b { font-size: 19px; }
  .verdict p { font-size: 16px; line-height: 1.5; margin: 6px 0 14px; }
  .verdict button { background: #ffc929; border: 0; min-height: 44px; padding: 0 20px; font-weight: 600; font-size: 16px; color: #17191c; }
  @keyframes pop { from { transform: translateY(8px); opacity: 0; } }
  .smoke { animation: rise 2.4s ease-out infinite; }
  @keyframes rise { from { transform: translateY(16px); opacity: 0.75; } to { transform: translateY(-26px); opacity: 0; } }
  .path { padding: clamp(40px, 6vw, 80px) 0; }
  .path ol { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 0 28px; margin: 28px 0; }
  .path li button { width: 100%; min-height: 64px; display: grid; grid-template-columns: 34px minmax(0, 1fr); text-align: left; align-items: center; background: none; border: 0; border-top: 2px solid #17191c; border-radius: 0; padding: 12px 0; }
  .path li button:hover { background: #fff3c4; }
  .path li span { grid-row: span 2; font-size: 22px; font-weight: 700; color: #2563eb; }
  .path li b { font-size: 16px; }
  .path li em { font-style: normal; font-weight: 400; font-size: 14px; color: #4b5563; }
  .parts { background: #2563eb; color: #fff; padding: clamp(40px, 6vw, 80px) 0; }
  .wall { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 12px; margin-top: 28px; }
  .wall div { background: #fff; border-radius: 10px; aspect-ratio: 1; display: grid; place-items: center; padding: 12px; }
  .wall :global(svg) { width: 100%; height: 100%; max-height: 92px; }
  .wall figcaption { font-size: 14px; margin-top: 6px; text-align: center; }
  .proof { padding: clamp(40px, 6vw, 80px) 0; }
  .proof .inner { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: clamp(24px, 5vw, 64px); align-items: start; }
  .proof .alt { margin-top: 22px; }
  .proof ul { list-style: none; }
  .proof li { display: grid; grid-template-columns: minmax(0, 1fr) auto 130px; gap: 16px; align-items: baseline; padding: 13px 0; border-top: 1px solid #c9ced6; font-size: 16px; }
  .proof li b { font-size: 20px; font-variant-numeric: tabular-nums; }
  .proof li em { font-style: normal; font-size: 14px; color: #4b5563; text-align: right; font-variant-numeric: tabular-nums; }
  footer { background: #17191c; color: #fff; padding: 26px 0; }
  footer .inner { display: flex; flex-wrap: wrap; gap: 14px 28px; align-items: center; font-size: 15px; }
  footer a { color: #ffc929; }
  footer .go { margin-left: auto; background: #ffc929; border-color: #ffc929; color: #17191c; min-height: 46px; }
  @media (max-width: 900px) {
    .hero .inner, .proof .inner { grid-template-columns: minmax(0, 1fr); }
    .verdict { left: 4%; }
  }
  @media (max-width: 560px) {
    .dial { grid-template-columns: 1fr; gap: 8px; }
    .dial output { text-align: left; }
    .proof li { grid-template-columns: minmax(0, 1fr) auto; }
    .verdict { position: static; margin-top: 12px; }
  }
  @media (prefers-reduced-motion: reduce) { .smoke, .verdict { animation: none; } }
</style>
