<script lang="ts">
  import { createEventDispatcher, onMount } from "svelte";
  import type { CircuitComponent, CustomChipDefinition, Wire } from "../lib/types.ts";
  import type { Board3D } from "../lib/scene3d.ts";
  export let components: CircuitComponent[];
  export let wires: Wire[];
  export let chips: CustomChipDefinition[];
  export let selected: string | null = null;
  export let flow = true;
  const go = createEventDispatcher<{ pick: string | null }>();
  let canvas: HTMLCanvasElement;
  let view: Board3D | null = null;
  let note = "Loading the 3D view";
  export const reset = () => view?.reset();
  export const top = () => view?.top();
  let down = { x: 0, y: 0 };
  onMount(() => {
    let id = 0, dead = false;
    import("../lib/scene3d.ts").then((m) => {
      if (dead) return;
      try { view = new m.Board3D(canvas); } catch { note = "This browser could not start 3D graphics. Turn on hardware acceleration and try again."; return; }
      note = "";
      const loop = () => { view?.frame(components, wires, chips, selected, flow); id = requestAnimationFrame(loop); };
      loop();
    }).catch(() => (note = "The 3D view could not load. Check your connection and reopen it."));
    return () => { dead = true; cancelAnimationFrame(id); view?.dispose(); view = null; };
  });
</script>

<div class="v3">
  <canvas bind:this={canvas} aria-label="3D view of the board" on:pointerdown={(e) => (down = { x: e.clientX, y: e.clientY })} on:pointerup={(e) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) go("pick", view?.pick(e.clientX, e.clientY) ?? null); }}></canvas>
  {#if note}<p>{note}</p>{/if}
</div>

<style>
  .v3 { position: absolute; inset: 0; background: #2b3036; color: #fff; }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; outline: none; }
  canvas:active { cursor: grabbing; }
  p { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; padding: 24px; font-size: 16px; }
</style>
