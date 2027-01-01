<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import { UNITS, unitOf } from "../lib/course/index.ts";
  export let current: string;
  export let done: string[];
  const go = createEventDispatcher<{ pick: string; overview: void }>();
  let open = unitOf(current)?.id ?? "";
  let was = current;
  $: if (current !== was) { was = current; open = unitOf(current)?.id ?? open; }
  const left = (u: (typeof UNITS)[number], d: string[]) => u.lessons.filter((l) => !d.includes(l.id)).length;
  const show = (el: HTMLElement, on: boolean) => { if (on) el.scrollIntoView({ block: "nearest" }); };
</script>

<nav aria-label="Lessons">
  <button class="overview-btn" on:click={() => go("overview")}>
    All 13 Units &amp; Debugging Challenges →
  </button>
  {#each UNITS as u, i}
    <section>
      <button class="unit" aria-expanded={open === u.id} on:click={() => (open = open === u.id ? "" : u.id)}>
        <span class="n">{i + 1}</span><b>{u.title}</b>
        <small class:all={!left(u, done)}>{left(u, done) ? `${u.lessons.length - left(u, done)}/${u.lessons.length}` : "Done"}</small>
      </button>
      {#if open === u.id}
        <ol>
          {#each u.lessons as l, j}
            <li><button class="lesson" class:on={l.id === current} aria-current={l.id === current ? "true" : undefined} use:show={l.id === current} on:click={() => go("pick", l.id)}>
              <span class="n">{i + 1}.{j + 1}</span><span class="t">{l.title}</span>
              <svg viewBox="0 0 24 24" role="img" aria-label={done.includes(l.id) ? "Done" : "Not done yet"} class:ok={done.includes(l.id)}><circle cx="12" cy="12" r="10" />{#if done.includes(l.id)}<path d="M7 12.5l3.3 3.3L17 9" />{/if}</svg>
            </button></li>
          {/each}
        </ol>
      {/if}
    </section>
  {/each}
</nav>

<style>
  nav { flex: 1; min-height: 0; overflow-y: auto; background: #fff; }
  .overview-btn { padding: 11px 14px; font-size: 13px; font-weight: 600; color: #2563eb; border-bottom: 1px solid #c9ced6; background: #f8fafc; }
  .overview-btn:hover { background: #eef4ff; }
  section { border-bottom: 1px solid #c9ced6; }
  button { width: 100%; border: 0; border-radius: 0; background: none; text-align: left; display: grid; align-items: center; gap: 8px; }
  .unit { grid-template-columns: 24px minmax(0, 1fr) auto; min-height: 52px; padding: 8px 14px; }
  .unit:hover, .lesson:hover { background: #f1f3f6; }
  .unit b { font-size: 16px; line-height: 1.25; }
  .unit .n { font-size: 18px; font-weight: 700; color: #2563eb; }
  small { font-size: 14px; font-weight: 500; color: #4b5563; }
  small.all { color: #15803d; font-weight: 600; }
  ol { list-style: none; padding-bottom: 8px; }
  .lesson { grid-template-columns: 36px minmax(0, 1fr) 22px; min-height: 44px; padding: 6px 14px; font-weight: 400; }
  .lesson .n, .t { font-size: 15px; line-height: 1.3; }
  .lesson .n { font-weight: 600; font-variant-numeric: tabular-nums; }
  .lesson.on { background: #2563eb; color: #fff; }
  svg { width: 22px; height: 22px; fill: none; stroke: #9ca3af; stroke-width: 2; }
  svg.ok circle { fill: #16a34a; stroke: #16a34a; }
  svg.ok path { stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
  .on svg:not(.ok) { stroke: #fff; }
</style>
