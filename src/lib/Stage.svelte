<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Rendered previews keyed by pixel size. */
    ladder: Record<number, string>;
    hasImage: boolean;
    /** A file is being dragged somewhere over the page. */
    dragging: boolean;
    onPick: (file: File) => void;
    /** The primary action, pinned to the stage's bottom-right corner so it never scrolls away. */
    action?: Snippet;
  }

  let { ladder, hasImage, dragging, onPick, action }: Props = $props();

  const SIZES = [16, 32, 48, 64, 128, 256];

  type Surface = 'light' | 'dark' | 'checker';
  let surface = $state<Surface | null>(null);
  let inputEl: HTMLInputElement;

  /** Open the system file picker. */
  export function open() {
    inputEl?.click();
  }

  const surfaces: { id: Surface; label: string }[] = [
    { id: 'light', label: 'Preview on light' },
    { id: 'dark', label: 'Preview on dark' },
    { id: 'checker', label: 'Preview transparency' },
  ];
</script>

<input
  bind:this={inputEl}
  type="file"
  accept="image/png"
  hidden
  onchange={(e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (f) onPick(f);
    input.value = '';
  }}
/>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="stage surface-{surface ?? 'auto'}"
  class:is-empty={!hasImage}
  class:is-drag={dragging}
  role={hasImage ? 'img' : 'button'}
  aria-label={hasImage ? 'Your icon at 16 to 256 pixels' : 'Drop a PNG, or press Enter to browse'}
  tabindex={hasImage ? -1 : 0}
  onclick={() => {
    if (!hasImage) open();
  }}
  onkeydown={(e) => {
    if (!hasImage && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      open();
    }
  }}
>
  <div class="center">
    <div class="ladder">
      {#each SIZES as s, i (s)}
        <figure class="rung rung--{s}" style="--i: {i}; --s: {s}px">
          <div class="slot">
            {#if hasImage && ladder[s]}
              {#key ladder[s]}
                <img src={ladder[s]} width={s} height={s} alt="" draggable="false" />
              {/key}
            {:else}
              <span class="ghost"></span>
            {/if}
          </div>
          <figcaption>{s}</figcaption>
        </figure>
      {/each}
    </div>

    {#if !hasImage}
      <p class="cta">
        <span class="cta__title">{dragging ? 'Release' : 'Drop a PNG'}</span>
        <span class="cta__sub">{dragging ? 'to forge every size' : 'or click to browse'}</span>
      </p>
    {/if}
  </div>

  {#if hasImage && dragging}
    <div class="veil"><span>Release to replace</span></div>
  {/if}

  <!-- Clicks and keys in here must not reach the stage, which opens the picker when empty. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="foot" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
    <div class="surfaces" role="radiogroup" aria-label="Preview background" class:is-hidden={!hasImage}>
      {#each surfaces as s}
        <button
          class="sw sw--{s.id}"
          role="radio"
          aria-checked={surface === s.id}
          aria-label={s.label}
          title={s.label}
          tabindex={hasImage ? 0 : -1}
          onclick={() => (surface = surface === s.id ? null : s.id)}
        ></button>
      {/each}
    </div>
    {#if action && hasImage}
      <div class="foot__action">{@render action()}</div>
    {/if}
  </div>
</div>

<style>
  .stage {
    --st-bg: var(--bg-soft);
    --st-ink: var(--ink-3);
    --st-line: var(--hair);
    --st-ghost: var(--ink-4);

    position: relative;
    height: 100%;
    border-radius: 32px;
    background: var(--st-bg);
    container-type: inline-size;
    overflow: hidden;
    outline: none;
    transition:
      background-color 0.6s var(--ease-out),
      box-shadow 0.4s var(--ease-out);
  }

  .surface-light {
    --st-bg: #ffffff;
    --st-ink: rgba(33, 10, 2, 0.4);
    --st-line: rgba(33, 10, 2, 0.08);
    box-shadow: inset 0 0 0 1px rgba(33, 10, 2, 0.08);
  }

  .surface-dark {
    --st-bg: #120502;
    --st-ink: rgba(255, 255, 255, 0.4);
    --st-line: rgba(255, 255, 255, 0.08);
  }

  .surface-checker {
    --st-ink: rgba(33, 10, 2, 0.45);
    --st-line: rgba(33, 10, 2, 0.1);
    background-color: #fff;
    background-image:
      linear-gradient(45deg, #fff0ea 25%, transparent 25%),
      linear-gradient(-45deg, #fff0ea 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #fff0ea 75%),
      linear-gradient(-45deg, transparent 75%, #fff0ea 75%);
    background-size: 20px 20px;
    background-position: 0 0, 0 10px, 10px -10px, -10px 0;
  }

  .is-empty {
    cursor: pointer;
  }

  .is-empty:focus-visible {
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .is-drag {
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px 40px 132px;
  }

  /* ---------- the ladder: one image, every size, sitting on one baseline ---------- */
  .ladder {
    display: flex;
    align-items: flex-end;
    gap: clamp(18px, 3.4cqi, 44px);
    padding: 0 8px;
    background: linear-gradient(var(--st-line), var(--st-line)) 0 calc(100% - 30px) / 100% 1px no-repeat;
  }

  .rung {
    margin: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .slot {
    width: var(--s);
    height: var(--s);
    margin-bottom: 14px;
  }

  .slot img {
    display: block;
    width: 100%;
    height: 100%;
    animation: arrive 0.9s var(--ease-out) both;
    animation-delay: calc(var(--i) * 70ms);
  }

  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateY(14px);
      filter: blur(8px);
    }
  }

  figcaption {
    font-family: var(--font-mono);
    font-size: 10.5px;
    line-height: 16px;
    color: var(--st-ink);
    transition: color 0.4s;
  }

  .ghost {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 23%;
    border: 1.5px dashed var(--st-ghost);
    transition:
      background-color 0.35s var(--ease-out),
      border-color 0.35s var(--ease-out),
      transform 0.5s var(--ease-spring);
    transition-delay: calc(var(--i) * 45ms);
  }

  .is-empty .ghost {
    animation: breathe 3.6s ease-in-out infinite;
    animation-delay: calc(var(--i) * 0.22s);
  }

  @keyframes breathe {
    50% {
      border-color: var(--line-strong);
    }
  }

  .is-empty:hover .ghost {
    border-color: var(--line-strong);
  }

  .is-drag .ghost {
    animation: none;
    border-style: solid;
    border-color: var(--accent);
    background: var(--accent);
    transform: translateY(-6px);
  }

  .is-drag figcaption {
    color: var(--accent-text);
  }

  .cta {
    margin: 56px 0 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
  }

  .cta__title {
    font-family: var(--font-display);
    font-size: 30px;
    font-weight: 700;
    letter-spacing: -0.035em;
    line-height: 1;
    color: var(--ink);
  }

  .cta__sub {
    font-size: 14px;
    color: var(--ink-3);
  }

  .veil {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: end center;
    padding-bottom: 40px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    animation: fade 0.25s var(--ease-out) both;
  }

  .veil span {
    padding: 10px 18px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--on-accent);
    font-size: 13px;
    font-weight: 600;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  /* ---------- footer: background swatches left, the action right ---------- */
  .foot {
    position: absolute;
    left: 28px;
    right: 22px;
    bottom: 22px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 20px;
  }

  .foot__action {
    width: min(360px, 100%);
    animation: action-in 0.6s var(--ease-out) 0.2s both;
  }

  @keyframes action-in {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }

  /* with no image there is no action, so the ladder and prompt centre in the full stage */
  .is-empty .center {
    padding-bottom: 40px;
  }

  .surfaces {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 60px;
    transition: opacity 0.4s var(--ease-out);
  }

  .surfaces.is-hidden {
    opacity: 0;
    pointer-events: none;
  }

  .sw {
    width: 16px;
    height: 16px;
    padding: 0;
    border-radius: 50%;
    border: 0;
    box-shadow: 0 0 0 1px var(--st-line), 0 0 0 1px var(--st-line);
    transition: box-shadow 0.25s var(--ease-out), transform 0.25s var(--ease-spring);
  }

  .sw:hover {
    transform: scale(1.15);
  }

  .sw--light {
    background: #fff;
    box-shadow: 0 0 0 1px rgba(33, 10, 2, 0.18);
  }

  .sw--dark {
    background: #120502;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.18);
  }

  .sw--checker {
    background: conic-gradient(#ffe2d6 25%, #fff 0 50%, #ffe2d6 0 75%, #fff 0) 0 0 / 8px 8px;
    box-shadow: 0 0 0 1px rgba(33, 10, 2, 0.18);
  }

  .sw[aria-checked='true'] {
    box-shadow:
      0 0 0 2px var(--st-bg),
      0 0 0 3.5px var(--accent);
  }

  /* the largest sizes leave when there is no room for them */
  @container (max-width: 700px) {
    .rung--256 {
      display: none;
    }
  }

  @container (max-width: 520px) {
    .foot {
      left: 16px;
      right: 16px;
      bottom: 16px;
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
    }
    .surfaces {
      height: auto;
      padding-left: 6px;
    }
    .surfaces.is-hidden {
      display: none;
    }
    .foot__action {
      width: 100%;
    }
    .center {
      padding: 24px 24px 150px;
    }
    .is-empty .center {
      padding-bottom: 24px;
    }
  }

  @container (max-width: 400px) {
    .rung--48 {
      display: none;
    }
  }
</style>
