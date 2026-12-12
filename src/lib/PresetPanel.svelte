<script lang="ts">
  import { PRESETS, PRESETS_BY_CATEGORY, CATEGORY_LABELS, type Preset } from '../presets';
  import Icon from './Icon.svelte';

  interface Props {
    selected: Set<string>;
    onToggle: (id: string) => void;
    onSelectAll: (on: boolean) => void;
  }

  let { selected, onToggle, onSelectAll }: Props = $props();

  /** Labels trimmed for a chip; the full name stays in the tooltip. */
  function short(p: Preset) {
    return p.label.replace(/\s*\(.*\)$/, '');
  }
</script>

<div class="pp">
  <div class="head">
    <h2>Platforms</h2>
    <span class="bulk">
      <button onclick={() => onSelectAll(true)} disabled={selected.size === PRESETS.length}>All</button>
      <span aria-hidden="true">/</span>
      <button onclick={() => onSelectAll(false)} disabled={selected.size === 0}>None</button>
    </span>
  </div>

  {#each Object.entries(PRESETS_BY_CATEGORY) as [category, presets] (category)}
    <div class="group">
      <p class="group__label">{CATEGORY_LABELS[category as Preset['category']]}</p>
      <div class="chips">
        {#each presets as p (p.id)}
          {@const on = selected.has(p.id)}
          <button class="chip" class:is-on={on} aria-pressed={on} title={p.label} onclick={() => onToggle(p.id)}>
            <span class="chip__check" aria-hidden="true"><Icon name="check" size={12} strokeWidth={3} /></span>
            {short(p)}
            <span class="chip__n">{p.outputs.length}</span>
          </button>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .pp {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }

  h2 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 15px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .bulk {
    display: flex;
    gap: 6px;
    font-size: 13px;
    color: var(--ink-4);
  }

  .bulk button {
    border: 0;
    background: none;
    padding: 0;
    color: var(--ink-3);
    transition: color 0.2s;
  }

  .bulk button:hover:not(:disabled) {
    color: var(--accent-text);
  }

  .bulk button:disabled {
    color: var(--ink-4);
  }

  .group__label {
    margin: 0 0 7px;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-3);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    height: 32px;
    padding: 0 12px 0 13px;
    border-radius: 999px;
    border: 1px solid var(--hair);
    background: transparent;
    font-size: 13.5px;
    color: var(--ink-2);
    white-space: nowrap;
    transition:
      color 0.25s var(--ease-out),
      background-color 0.25s var(--ease-out),
      border-color 0.25s var(--ease-out),
      transform 0.2s var(--ease-out);
  }

  .chip:hover {
    color: var(--ink);
    border-color: var(--ink-4);
  }

  .chip:active {
    transform: scale(0.97);
  }

  .chip__check {
    display: inline-grid;
    place-items: center;
    width: 0;
    overflow: hidden;
    opacity: 0;
    color: var(--accent);
    transition:
      width 0.35s var(--ease-spring),
      margin 0.35s var(--ease-spring),
      opacity 0.2s;
  }

  .chip__n {
    margin-left: 8px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-3);
    transition: color 0.25s;
  }

  .chip.is-on {
    color: var(--ink);
    background: var(--accent-soft);
    border-color: transparent;
  }

  .chip.is-on .chip__check {
    width: 12px;
    margin-right: 7px;
    opacity: 1;
  }

  .chip.is-on .chip__n {
    color: var(--accent-text);
  }
</style>
