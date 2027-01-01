<script lang="ts">
  import { createEventDispatcher, onMount } from "svelte";
  const go = createEventDispatcher<{ answer: boolean }>();
  let box: HTMLDialogElement;
  onMount(() => box.showModal());
</script>

<dialog bind:this={box} aria-labelledby="ck" on:cancel|preventDefault={() => go("answer", false)}>
  <h2 id="ck">Keep your progress?</h2>
  <p>CircuitFab can use cookies and this browser’s storage to remember your circuits and the lessons you finish. Next time, you continue where you stopped.</p>
  <p>They are used only for that. No ads and no tracking.</p>
  <div><button on:click={() => go("answer", false)}>No thanks</button><button class="yes" on:click={() => go("answer", true)}>Accept cookies</button></div>
</dialog>

<style>
  dialog { margin: auto; border: 0; border-radius: 16px; padding: 28px; width: min(460px, calc(100vw - 32px)); color: #17191c; background: #fff; }
  dialog::backdrop { background: rgba(23, 25, 28, 0.6); }
  h2 { font-size: 26px; letter-spacing: -0.015em; margin-bottom: 10px; }
  p { font-size: 16px; line-height: 1.55; margin-bottom: 10px; }
  div { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 18px; }
  button { min-height: 50px; font-size: 16px; }
  .yes { background: #2563eb; border-color: #2563eb; color: #fff; }
  .yes:hover { background: #1d4fd0; }
</style>
