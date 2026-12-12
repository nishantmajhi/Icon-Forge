<script lang="ts">
  interface Props {
    colors: string[];
  }

  let { colors }: Props = $props();
  let copied = $state<string | null>(null);
  let hovered = $state<string | null>(null);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  async function copy(hex: string) {
    try {
      await navigator.clipboard.writeText(hex);
    } catch {
      return;
    }
    copied = hex;
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      if (copied === hex) copied = null;
    }, 1400);
  }

  const label = $derived(copied ? `Copied ${copied}` : (hovered ?? ''));
</script>

{#if colors.length > 0}
  <div class="palette">
    <div class="dots">
      {#each colors as hex, i (hex + i)}
        <button
          class="dot"
          style="--c: {hex}; --i: {i}"
          onclick={() => copy(hex)}
          onmouseenter={() => (hovered = hex)}
          onmouseleave={() => (hovered = null)}
          onfocus={() => (hovered = hex)}
          onblur={() => (hovered = null)}
          aria-label="Copy {hex}"
        ></button>
      {/each}
    </div>
    <span class="label" class:is-copied={!!copied} aria-live="polite">{label}</span>
  </div>
{/if}

<style>
  .palette {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 20px;
  }

  .dots {
    display: flex;
  }

  .dot {
    width: 18px;
    height: 18px;
    margin-right: -4px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--c);
    box-shadow: 0 0 0 2px var(--bg);
    animation: in 0.5s var(--ease-spring) both;
    animation-delay: calc(var(--i) * 60ms + 0.2s);
    transition: transform 0.3s var(--ease-spring), margin 0.3s var(--ease-spring);
  }

  .dots:hover .dot {
    margin-right: 3px;
  }

  .dot:hover {
    transform: scale(1.2);
  }

  @keyframes in {
    from {
      transform: scale(0);
    }
  }

  .label {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-3);
  }

  .label.is-copied {
    color: var(--accent-text);
  }
</style>
