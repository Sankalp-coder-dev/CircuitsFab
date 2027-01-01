<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import { COURSE, CHALLENGES } from "../lib/course/index.ts";
  import type { Lesson } from "../lib/course/engine.ts";
  import { act } from "../lib/course/engine.ts";
  import { TUTORIALS, type GuidedTutorial } from "../lib/presets.ts";
  import { loadProgress, picture } from "../lib/projects.ts";
  const go = createEventDispatcher<{ lesson: string; tour: GuidedTutorial }>();
  const prog = loadProgress();
  const all = COURSE.flatMap((u) => u.lessons);
  const done = (id: string) => prog.done.includes(id);
  const next = all.find((l) => !done(l.id)) ?? all[0];
  const count = all.filter((l) => done(l.id)).length;
  const mins = all.reduce((a, l) => a + l.mins, 0);
  // show the finished circuit as the picture
  const pic = (l: Lesson) => {
    let b = { components: [], wires: [] } as ReturnType<typeof act>;
    try { b = act(b, l.start); for (const s of l.steps) if (s.do) b = act(b, s.do); } catch { /* show what we have */ }
    return picture({ id: `lesson-${l.id}`, updated: 0, customChips: [], ...b });
  };
  let open = COURSE.find((u) => u.lessons.some((l) => l.id === next?.id))?.id ?? COURSE[0]?.id;
</script>

<main>
  <div class="top">
    <div class="in">
      <div>
        <h1>Electronics, from the first wire to a working computer</h1>
        <p>{all.length} lessons, about {Math.round(mins / 60)} hours. Read a little, build it, and the simulator tells you if you got it.</p>
      </div>
      <div class="resume">
        <div class="bar"><span style={`width:${(100 * count) / Math.max(1, all.length)}%`}></span></div>
        <p>{count} of {all.length} done</p>
        {#if next}<button class="go" on:click={() => go("lesson", next.id)}>{count ? "Continue" : "Start"}: {next.title}</button>{/if}
      </div>
    </div>
  </div>
  <div class="in body">
    {#each COURSE as u, i}
      <section class:open={open === u.id}>
        <button class="unit" aria-expanded={open === u.id} on:click={() => (open = open === u.id ? "" : u.id)}>
          <span class="n">{i + 1}</span>
          <span class="t"><b>{u.title}</b><em>{u.blurb}</em></span>
          <span class="l">{u.level}</span>
          <span class="c">{u.lessons.filter((l) => done(l.id)).length}/{u.lessons.length}</span>
        </button>
        {#if open === u.id}
          <div class="cards">
            {#each u.lessons as l}
              <button class="card" on:click={() => go("lesson", l.id)}><span class="pic">{@html pic(l)}</span><b>{l.title}</b><em>{l.goal}</em><small class:ok={done(l.id)}>{done(l.id) ? "Done" : `${l.mins} min`}</small></button>
            {/each}
          </div>
        {/if}
      </section>
    {/each}
    {#if CHALLENGES}
      <h2>{CHALLENGES.title}</h2>
      <p class="lede">{CHALLENGES.blurb}</p>
      <div class="cards">{#each CHALLENGES.lessons as l}<button class="card" on:click={() => go("lesson", l.id)}><span class="pic hot">{@html picture({ id: `ch-${l.id}`, updated: 0, customChips: [], ...act({ components: [], wires: [] }, l.start) })}</span><b>{l.title}</b><em>{l.goal}</em><small class:ok={done(l.id)}>{done(l.id) ? "Solved" : "Not solved yet"}</small></button>{/each}</div>
    {/if}
    <h2>Quick tours</h2>
    <p class="lede">The original short walkthroughs, if you just want to click through one.</p>
    <div class="tours">{#each TUTORIALS as t}<button on:click={() => go("tour", t)}>{t.label}</button>{/each}</div>
  </div>
</main>

<style>
  main { height: calc(100vh - 50px); overflow-y: auto; background: #fff; }
  .in { max-width: 1200px; margin: 0 auto; padding: 0 clamp(16px, 4vw, 48px); }
  .top { background: #2563eb; color: #fff; padding: clamp(26px, 4vw, 48px) 0; }
  .top .in { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 36px; align-items: end; }
  h1 { font-size: clamp(30px, 3.6vw, 44px); line-height: 1.08; letter-spacing: -0.02em; text-wrap: balance; }
  .top p { font-size: 17px; line-height: 1.5; margin-top: 12px; }
  .resume p { margin: 6px 0 12px; font-size: 15px; }
  .bar { height: 12px; background: #1741a6; border-radius: 6px; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #ffc929; }
  .go { background: #ffc929; color: #17191c; border: 0; min-height: 50px; padding: 8px 22px; font-size: 16px; width: 100%; }
  .go:hover { background: #ffda6b; }
  .body { padding-top: 18px; padding-bottom: 70px; }
  section { border-bottom: 2px solid #17191c; }
  .unit { width: 100%; border: 0; border-radius: 0; background: none; display: grid; grid-template-columns: 46px minmax(0, 1fr) 110px 48px; gap: 12px; align-items: center; text-align: left; padding: 18px 4px; }
  .unit:hover { background: #f6f7f9; }
  .n { font-size: 30px; font-weight: 700; color: #2563eb; }
  .t b { display: block; font-size: 20px; }
  em { font-style: normal; font-weight: 400; font-size: 15px; line-height: 1.45; color: #374151; }
  .l, .c { font-size: 15px; font-weight: 400; text-align: right; }
  .c { font-weight: 600; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 24px 20px; padding: 8px 4px 30px; }
  .card { border: 0; background: none; padding: 0; text-align: left; display: grid; gap: 4px; align-content: start; }
  .card:hover { background: none; }
  .pic { display: grid; place-items: center; height: 150px; padding: 12px; border-radius: 12px; background: #f6f7f9; border: 1px solid #dde0e5; }
  .pic.hot { background: #fff4f2; }
  .card:hover .pic, .card:focus-visible .pic { border-color: #2563eb; }
  .pic :global(svg) { width: 100%; height: 100%; min-height: 0; }
  .card b { font-size: 17px; margin-top: 6px; }
  .card small { font-size: 14px; color: #4b5563; font-weight: 600; }
  .card small.ok { color: #15803d; }
  h2 { font-size: 30px; margin-top: 48px; }
  .lede { font-size: 16px; margin: 6px 0 18px; }
  .tours { display: flex; flex-wrap: wrap; gap: 10px; }
  .tours button { min-height: 44px; padding: 0 18px; font-size: 15px; }
  @media (max-width: 760px) { .top .in { grid-template-columns: minmax(0, 1fr); } .unit { grid-template-columns: 36px minmax(0, 1fr) 42px; } .l { display: none; } }
</style>
