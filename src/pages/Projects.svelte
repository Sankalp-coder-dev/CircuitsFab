<script lang="ts">
  import { createEventDispatcher, tick } from "svelte";
  import { exampleList, newId, picture, saveProjects, type Progress, type Project } from "../lib/projects.ts";
  import { LESSONS } from "../lib/course/index.ts";
  import { act } from "../lib/course/engine.ts";
  export let projects: Project[];
  export let progress: Progress;
  export let saving = false;
  const go = createEventDispatcher<{ open: Project; changed: Project[]; tutorials: void; import: void; save: void }>();
  let q = "";
  let making = false;
  let name = "";
  let from: "empty" | "example" = "empty";
  let pick = 0;
  const ready = exampleList();
  let nameEl: HTMLInputElement;
  let menu: string | null = null;
  let renaming: string | null = null;
  let gone: Project | null = null;
  $: count = LESSONS.filter((l) => progress.done.includes(l.id)).length;
  // the Tutorials box shows the night light lesson, part way through
  const cover = (() => { const l = LESSONS.find((x) => x.id === "nightlight") ?? LESSONS[0]; let b = act({ components: [], wires: [] }, l.start); for (const s of l.steps.slice(0, 3)) if (s.do) b = act(b, s.do); return picture({ id: "cover", updated: 0, customChips: [], ...b }); })();
  $: shown = projects.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.updated - a.updated);
  async function openMaker() {
    making = true; name = ""; from = "empty"; pick = 0;
    await tick(); nameEl?.focus();
  }
  function create() {
    const ex = from === "example" ? exampleList()[pick] : undefined;
    making = false;
    go("open", { id: newId(), name: name.trim() || (ex?.name ?? "Untitled circuit"), components: ex?.components ?? [], wires: ex?.wires ?? [], customChips: [], updated: Date.now() });
  }
  function commit(list: Project[]) { saveProjects(list); go("changed", list); }
  const remove = (p: Project) => { gone = p; menu = null; commit(projects.filter((x) => x.id !== p.id)); };
  const copy = (p: Project) => { menu = null; commit([...projects, { ...structuredClone(p), id: newId(), name: `${p.name} copy`, updated: Date.now() }]); };
  const rename = (p: Project, v: string) => { renaming = null; if (v.trim()) commit(projects.map((x) => (x.id === p.id ? { ...x, name: v.trim() } : x))); };
  const ago = (t: number) => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? "Just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
</script>

<svelte:window on:click={() => (menu = null)} on:keydown={(e) => e.key === "Escape" && (making = false)} />
<main>
  <header>
    <h1>Your circuits</h1>
    <div class="tools">
      <input id="project-search" type="search" placeholder="Search" aria-label="Search your circuits" bind:value={q} />
      <button class="quiet" on:click={() => go("import")}>Import</button>
      <button class="new" on:click={() => openMaker()}>Create</button>
    </div>
  </header>
  {#if !saving}<p class="undo" role="status">Nothing you do here is being saved. <button on:click={() => go("save")}>Accept cookies and save my work</button></p>{/if}
  {#if gone}<p class="undo" role="status">Deleted “{gone.name}”. <button on:click={() => { if (gone) commit([...projects, gone]); gone = null; }}>Undo</button></p>{/if}
  <div class="grid">
    <article class="tile tuts">
      <button class="pic" aria-label="Open the tutorials" on:click={() => go("tutorials")}>{@html cover}</button>
      <span class="tag tut">Tutorial</span>
      <div class="foot"><b>Tutorials</b><small>{count} of {LESSONS.length} done</small><div class="bar"><span style={`width:${(100 * count) / LESSONS.length}%`}></span></div></div>
    </article>
    <button class="tile add" on:click={openMaker}><span class="pic"><svg viewBox="0 0 60 60"><path d="M30 12V48M12 30H48" stroke="currentColor" stroke-width="6" stroke-linecap="round" /></svg></span><b>New circuit</b></button>
    {#each shown as p (p.id)}
      <article class="tile">
        <button class="pic" aria-label={`Open ${p.name}`} on:click={() => go("open", p)}>
          {#if p.components.length}{@html picture(p)}{:else}<i>Empty board</i>{/if}
        </button>
        <span class="tag">Project</span>
        <div class="foot">
          {#if renaming === p.id}
            <!-- svelte-ignore a11y-autofocus -->
            <input id={`rename-${p.id}`} autofocus value={p.name} aria-label="Name" on:blur={(e) => rename(p, e.currentTarget.value)} on:keydown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
          {:else}
            <b title={p.name}>{p.name}</b>
          {/if}
          <button class="dots" aria-label={`Options for ${p.name}`} on:click|stopPropagation={() => (menu = menu === p.id ? null : p.id)}>⋯</button>
          <small>{ago(p.updated)}</small>
        </div>
        {#if menu === p.id}<div class="menu"><button on:click={() => { renaming = p.id; menu = null; }}>Rename</button><button on:click={() => copy(p)}>Duplicate</button><button class="bad" on:click={() => remove(p)}>Delete</button></div>{/if}
      </article>
    {/each}
  </div>
  {#if !shown.length && q}<p class="none">Nothing called “{q}”.</p>{/if}
</main>

{#if making}
  <div class="shade" role="presentation" on:click|self={() => (making = false)}>
    <form on:submit|preventDefault={create} aria-labelledby="mk">
      <h2 id="mk">Create a circuit</h2>
      <label for="new-name">Name</label>
      <input id="new-name" on:keydown={(e) => { if (e.key === "Enter") { e.preventDefault(); create(); } }} bind:this={nameEl} bind:value={name} maxlength="60" placeholder={from === "example" ? ready[pick].name : "Plant watering alarm"} />
        <div class="start" role="group" aria-label="Start from">
          <button type="button" class:on={from === "empty"} on:click={() => (from = "empty")}>Empty board</button>
          <button type="button" class:on={from === "example"} on:click={() => (from = "example")}>Example</button>
        </div>
        {#if from === "example"}
          <div class="picks">{#each ready as e, i}<button type="button" class:on={pick === i} aria-pressed={pick === i} on:click={() => (pick = i)}><span>{@html picture({ id: `ready-${i}`, updated: 0, customChips: [], components: e.components, wires: e.wires })}</span>{e.name}</button>{/each}</div>
        {/if}
      <div class="end"><button type="button" class="quiet" on:click={() => (making = false)}>Cancel</button><button class="new" type="button" on:click={create}>Create</button></div>
    </form>
  </div>
{/if}

<style>
  .start { display: grid; grid-template-columns: 1fr 1fr; background: #eef0f3; border-radius: 10px; padding: 4px; }
  .start button { border: 0; background: none; min-height: 42px; font-size: 15px; border-radius: 8px; }
  .start .on { background: #fff; box-shadow: 0 1px 3px rgba(23, 25, 28, 0.22); }
  .picks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; max-height: 300px; overflow-y: auto; padding: 2px; }
  .picks button { display: grid; gap: 6px; padding: 8px; font-size: 13px; font-weight: 500; line-height: 1.25; align-content: start; border: 2px solid #dde0e5; }
  .picks .on { border-color: #2563eb; background: #eef4ff; }
  .picks span { display: block; height: 74px; }
  .picks :global(svg) { width: 100%; height: 100%; }
  main { height: calc(100vh - 50px); overflow-y: auto; padding: 28px clamp(16px, 4vw, 48px) 64px; background: #fff; }
  header, .grid, .undo, .none { max-width: 1240px; margin-inline: auto; }
  header { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; justify-content: space-between; margin-bottom: 24px; }
  h1 { font-size: 34px; letter-spacing: -0.02em; line-height: 1.1; }
  .tools { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .tools input { min-height: 44px; padding: 0 14px; font-size: 16px; font-weight: 400; cursor: text; width: 190px; border-color: #9ca3af; }
  .new, .quiet { min-height: 44px; padding: 0 20px; font-size: 16px; }
  .new { background: #2563eb; border-color: #2563eb; color: #fff; }
  .new:hover { background: #1d4fd0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 26px 22px; }
  .tile { position: relative; display: block; text-align: left; }
  .pic { display: grid; place-items: center; width: 100%; aspect-ratio: 1; padding: 16px; background-color: #f6f7f9; background-image: radial-gradient(#d5d9df 1.2px, transparent 1.3px); background-size: 15px 15px; border: 1px solid #dde0e5; border-radius: 12px; }
  .pic:hover, .pic:focus-visible { border-color: #2563eb; }
  .pic :global(svg) { width: 100%; height: 100%; min-height: 0; }
  .pic i { font-style: normal; font-weight: 400; color: #4b5563; }
  .add { align-self: start; border: 0; background: none; padding: 0; font-size: 16px; }
  .add .pic { background: #fff; color: #2563eb; border: 2px dashed #9db7f3; }
  .add .pic svg { width: 24%; height: 24%; }
  .add b { display: block; margin-top: 10px; }
  .tag { position: absolute; top: 10px; left: 10px; background: #17191c; color: #fff; font-size: 13px; font-weight: 600; padding: 3px 9px; border-radius: 6px; pointer-events: none; }
  .tuts .foot { grid-template-columns: minmax(0, 1fr) auto; }
  .tuts .bar { grid-column: 1 / -1; }
  .tuts .pic { background: #ffc929; border-color: #ffc929; }
  .tag.tut { background: #2563eb; }
  .foot { display: grid; grid-template-columns: minmax(0, 1fr) 36px; align-items: center; margin-top: 8px; }
  .foot b { font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .foot small { font-size: 14px; color: #4b5563; }
  .foot input { font-size: 16px; padding: 4px 6px; width: 100%; cursor: text; }
  .dots { border: 0; background: none; font-size: 20px; height: 36px; }
  .bar { height: 7px; border-radius: 4px; background: #dbe2ee; margin-top: 4px; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #2563eb; }
  .menu { position: absolute; right: 0; bottom: 52px; background: #fff; border: 1px solid #9ca3af; border-radius: 10px; padding: 6px; display: grid; z-index: 5; min-width: 140px; }
  .menu button { border: 0; text-align: left; padding: 10px 12px; font-size: 15px; }
  .menu .bad { color: #b91c1c; }
  .undo { background: #17191c; color: #fff; padding: 10px 16px; border-radius: 10px; margin-bottom: 18px; }
  .undo button { background: none; border: 0; color: #ffc929; text-decoration: underline; font-size: 16px; }
  .none { padding: 30px 0; font-size: 17px; }
  .shade { position: fixed; inset: 0; background: rgba(23, 25, 28, 0.6); display: grid; place-items: center; padding: 16px; z-index: 60; }
  form { background: #fff; border-radius: 16px; padding: 26px; width: min(560px, 100%); max-height: 92vh; overflow-y: auto; display: grid; gap: 8px; }
  form h2 { font-size: 26px; margin-bottom: 8px; }
  form > label { font-size: 15px; font-weight: 600; }
  form > input { min-height: 48px; font-size: 17px; padding: 0 14px; font-weight: 400; width: 100%; border-color: #6b7280; }
  form > input { cursor: text; }
  form input:focus-visible { border-color: #2563eb; box-shadow: 0 0 0 3px #bfd3ff; }
  .end { display: flex; justify-content: flex-end; gap: 10px; margin-top: 12px; }
  @media (max-width: 520px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 14px; } .tools input { width: 100%; } }
</style>
