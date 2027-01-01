<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import type { Block, Lesson } from "../lib/course/engine.ts";
  import { lessonById, nextLesson, numberOf, TEACH } from "../lib/course/index.ts";
  export let lesson: Lesson;
  export let step: number;
  export let done: boolean;
  export let finished: string[];
  export let hint = false;
  const go = createEventDispatcher<{ doit: void; next: void; reset: void; close: void; keep: void; lesson: string; passed: void }>();
  let tab: "read" | "build" | "quiz" = lesson.quiz.length && !step ? "read" : "build";
  const TABS: ["read" | "build" | "quiz", string][] = [["read", "Read"], ["build", "Build"], ["quiz", "Quiz"]];
  let picks: Record<number, number> = {};
  let was = lesson.id;
  $: if (lesson.id !== was) { was = lesson.id; tab = lesson.quiz.length && !step ? "read" : "build"; picks = {}; }
  $: teach = TEACH[lesson.id];
  $: needs = (teach?.needs ?? []).filter((n) => !finished.includes(n)).map((n) => lessonById(n)!);
  $: after = nextLesson(lesson.id);
  $: cur = lesson.steps[step];
  $: prev = step > 0 ? lesson.steps[step - 1] : undefined;
  $: answered = Object.keys(picks).length;
  $: right = lesson.quiz.filter((q, i) => picks[i] === q.right).length;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const kind = (b: Block) => (typeof b === "string" ? "p" : "h" in b ? "h" : "f" in b ? "f" : "tip");
  const any = (b: Block) => b as { h: string; f: string; say?: string; tip: string };
</script>

<aside aria-label="Lesson">
  <header>
    <div><small>Lesson {numberOf(lesson.id)}</small><h2>{lesson.title}</h2></div>
    <button class="x" aria-label="Close lesson" on:click={() => go("close")}>✕</button>
  </header>
  {#if lesson.quiz.length}
    <nav>{#each TABS as [k, l]}<button class:on={tab === k} on:click={() => (tab = k)}>{l}</button>{/each}</nav>
  {/if}
  <div class="body">
    {#if tab === "read"}
      {#if teach}<p class="open">{teach.open}</p>{/if}
      {#if needs.length}<p class="needs">This builds on {#each needs as n, i}{i ? " and " : ""}<button on:click={() => go("lesson", n.id)}>{numberOf(n.id)} {n.title}</button>{/each}. Do that first if anything here feels like a jump.</p>{/if}
      {#each lesson.read as b}
        {#if kind(b) === "p"}<p>{@html md(String(b))}</p>{:else if kind(b) === "h"}<h3>{any(b).h}</h3>{:else if kind(b) === "f"}<div class="f"><b>{any(b).f}</b>{#if any(b).say}<span>{any(b).say}</span>{/if}</div>{:else}<div class="tip">{@html md(any(b).tip)}</div>{/if}
      {/each}
      {#if lesson.real}<h3>In real life</h3><p>{@html md(lesson.real)}</p>{/if}
      {#if lesson.oops}<h3>Common mistake</h3><p>{@html md(lesson.oops)}</p>{/if}
      <button class="main" on:click={() => (tab = "build")}>Build it</button>
    {:else if tab === "build"}
      {#if lesson.steps.length > 1}<ol class="dots">{#each lesson.steps as _, i}<li class:ok={done || i < step} class:cur={!done && i === step}></li>{/each}</ol>{/if}
      {#if (done ? lesson.steps[lesson.steps.length - 1] : prev)?.why}<div class="why"><b>{done ? "Solved" : prev?.check ? "That worked" : "Here is why"}</b><p>{@html md((done ? lesson.steps[lesson.steps.length - 1] : prev)?.why ?? "")}</p></div>{/if}
      {#if !done && cur}
        <p class="say">{@html md(cur.say)}</p>
        {#if hint && cur.hint}<div class="tip">{@html md(cur.hint)}</div>{/if}
        {#if cur.check}<p class="watch">{cur.check.includes("freq") ? "Timing your signal. Everything here runs in slow motion, so this can take up to half a minute." : "Watching your board. This moves on by itself when it works."}</p>{/if}
        <div class="row">
          {#if cur.check}
            {#if cur.hint && !hint}<button on:click={() => (hint = true)}>Show me where</button>{/if}
            {#if cur.do}<button on:click={() => go("doit")}>{lesson.quiz.length ? "Do it for me" : "Show a solution"}</button>{/if}
          {:else}<button class="main" on:click={() => go("next")}>Next</button>{/if}
        </div>
      {:else}
        <div class="know"><h3>Lesson {numberOf(lesson.id)} done</h3>{#if teach}<p>What you know now:</p><ul>{#each teach.know as k}<li>{k}</li>{/each}</ul>{/if}</div>
        {#if lesson.quiz.length}<button class="main" on:click={() => (tab = "quiz")}>Check yourself with the quiz</button>{:else if after}<button class="main" on:click={() => go("lesson", after.id)}>Next: {numberOf(after.id)} {after.title}</button>{/if}
      {/if}
      <div class="re"><button on:click={() => go("reset")}>Start this board over</button><button on:click={() => go("keep")}>Copy this board to your circuits</button></div>
    {:else}
      {#each lesson.quiz as q, i}
        <fieldset><legend>{q.q}</legend>
          {#each q.a as a, j}<button class="opt" class:good={picks[i] !== undefined && j === q.right} class:bad={picks[i] === j && j !== q.right} disabled={picks[i] !== undefined} on:click={() => { const next = { ...picks, [i]: j }; picks = next; if (lesson.quiz.every((item, idx) => next[idx] === item.right)) go("passed"); }}>{a}</button>{/each}
          {#if picks[i] !== undefined}<p class="ex"><b>{picks[i] === q.right ? "Right." : "Not quite."}</b> {q.why}</p>{/if}
        </fieldset>
      {/each}
      {#if answered === lesson.quiz.length}
        <div class="why">
          <b>{right} of {lesson.quiz.length} right</b>
          <p>{right === lesson.quiz.length ? (done ? "Lesson complete." : "Finish the build to complete this lesson.") : "Review the explanations above and try the quiz again."}</p>
        </div>
        {#if right < lesson.quiz.length}
          <button class="main" on:click={() => (picks = {})}>Try quiz again</button>
        {:else if after}
          <button class="main" on:click={() => go("lesson", after.id)}>Next: {numberOf(after.id)} {after.title}</button>
        {/if}
      {/if}
    {/if}
  </div>
</aside>

<style>
  aside { width: 372px; flex: none; height: 100%; display: flex; flex-direction: column; background: #fff; border-left: 2px solid #17191c; z-index: 30; }
  header { display: flex; justify-content: space-between; gap: 10px; padding: 16px 18px 10px; }
  small { font-size: 14px; color: #374151; }
  h2 { font-size: 23px; line-height: 1.15; letter-spacing: -0.01em; }
  .x { border: 0; width: 40px; height: 40px; flex: none; }
  nav { display: grid; grid-template-columns: repeat(3, 1fr); border-bottom: 2px solid #17191c; padding: 0 18px; }
  nav button { border: 0; border-radius: 8px 8px 0 0; background: none; min-height: 42px; font-size: 15px; }
  nav .on { background: #17191c; color: #fff; }
  .body { flex: 1; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; gap: 14px; }
  p { font-size: 16px; line-height: 1.58; }
  p, .say, .tip, .f { user-select: text; }
  h3 { font-size: 18px; margin-top: 6px; }
  .f { background: #2563eb; color: #fff; padding: 14px 16px; border-radius: 10px; }
  .f b { font-size: 21px; display: block; }
  .f span { font-size: 15px; line-height: 1.45; display: block; margin-top: 4px; }
  .tip { background: #fff3c4; padding: 12px 14px; border-radius: 10px; font-size: 15px; line-height: 1.5; }
  .why { background: #e3f6e8; padding: 12px 14px; border-radius: 10px; }
  .why b { color: #14622f; }
  .why p { font-size: 15px; margin-top: 2px; }
  .say { font-size: 18px; line-height: 1.5; }
  .watch { font-size: 14px; color: #4b5563; }
  .row { display: flex; gap: 10px; flex-wrap: wrap; }
  .row button { min-height: 46px; padding: 0 18px; font-size: 15px; }
  .main { background: #2563eb; color: #fff; border-color: #2563eb; min-height: 50px; padding: 8px 20px; font-size: 16px; }
  .main:hover { background: #1d4fd0; }
  .re { display: flex; flex-wrap: wrap; gap: 0 18px; margin-top: auto; }
  .re button, .needs button { border: 0; background: none; padding: 0; text-decoration: underline; font-size: 14px; font-weight: 400; min-height: 40px; }
  .needs { font-size: 15px; color: #374151; }
  .needs button { font-size: 15px; min-height: 0; color: #1d4fd0; display: inline; }
  .open { font-size: 18px; line-height: 1.5; font-weight: 500; }
  .know ul { padding-left: 20px; display: grid; gap: 6px; margin-top: 4px; }
  .know li { font-size: 16px; line-height: 1.5; }
  .dots { list-style: none; display: flex; gap: 6px; }
  .dots li { flex: 1; height: 8px; border-radius: 4px; background: #dbe2ee; }
  .dots .ok { background: #16a34a; }
  .dots .cur { background: #ffc929; }
  fieldset { border: 0; display: grid; gap: 8px; margin-bottom: 12px; }
  legend { font-size: 17px; font-weight: 600; line-height: 1.4; margin-bottom: 8px; }
  .opt { text-align: left; padding: 11px 14px; font-size: 15px; font-weight: 400; line-height: 1.4; border-color: #9ca3af; }
  .opt:disabled { color: #17191c; cursor: default; }
  .good { background: #d3f2dc; border-color: #16a34a; }
  .bad { background: #fddcd8; border-color: #e11d2e; }
  .ex { font-size: 15px; }
  @media (max-width: 860px) { aside { position: absolute; left: 0; right: 0; bottom: 0; width: auto; height: 46%; border-left: 0; border-top: 2px solid #17191c; } }
</style>
