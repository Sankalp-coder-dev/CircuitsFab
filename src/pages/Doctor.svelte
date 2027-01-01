<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import type { Finding } from "../lib/doctor.ts";
  export let findings: Finding[];
  const go = createEventDispatcher<{ fix: Finding; show: string }>();
  let open = false;
  $: bad = findings.filter((f) => f.level !== "tip").length;
  let seen = 0;
  $: { if (bad > seen) open = true; seen = bad; }
</script>

<div class="doc" class:bad={findings.some((f) => f.level === "bad")}>
  <button class="head" aria-expanded={open} on:click={() => (open = !open)}>
    <b>Circuit check</b><span>{findings.length ? `${findings.length} ${findings.length === 1 ? "thing" : "things"} to look at` : "All good"}</span>
  </button>
  {#if open && findings.length}
    <ul>{#each findings.slice(0, 3) as f (f.title)}<li class={f.level}><b>{f.title}</b><p>{f.text}</p><div>{#if f.fix}<button on:click={() => go("fix", f)}>{f.fix.label}</button>{/if}{#if f.compId}<button class="q" on:click={() => go("show", f.compId ?? "")}>Show me</button>{/if}</div></li>{/each}</ul>
  {/if}
</div>

<style>
  .doc { position: absolute; right: 14px; top: 62px; width: min(370px, calc(100% - 28px)); background: #fff; border: 2px solid #17191c; border-radius: 12px; z-index: 17; overflow: hidden; }
  .head { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 12px; border: 0; border-radius: 0; min-height: 42px; padding: 0 14px; background: #fff; font-size: 15px; }
  .head span { font-weight: 400; }
  .bad .head { background: #e11d2e; color: #fff; }
  ul { list-style: none; max-height: 290px; overflow-y: auto; }
  li { padding: 12px 14px; border-top: 1px solid #c9ced6; }
  li b { font-size: 16px; }
  li p { font-size: 15px; line-height: 1.5; margin: 3px 0 8px; user-select: text; }
  li div { display: flex; flex-wrap: wrap; gap: 8px; }
  li button { min-height: 38px; padding: 4px 13px; font-size: 14px; background: #17191c; color: #fff; border-color: #17191c; text-align: left; }
  li .q { background: #fff; color: #17191c; }
</style>
