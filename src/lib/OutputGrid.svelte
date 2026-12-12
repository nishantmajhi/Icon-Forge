<script lang="ts">
  import type { PreviewItem } from './pipeline';
  import { PRESETS } from '../presets';

  interface Props {
    items: PreviewItem[];
    loading: boolean;
  }

  let { items, loading }: Props = $props();

  const groups = $derived.by(() => {
    const byPreset = new Map<string, PreviewItem[]>();
    for (const item of items) {
      const arr = byPreset.get(item.presetId) ?? [];
      arr.push(item);
      byPreset.set(item.presetId, arr);
    }
    return [...byPreset.entries()].map(([id, previews]) => ({
      id,
      folder: PRESETS.find((p) => p.id === id)?.folder ?? id,
      previews,
    }));
  });

  /** Files up to this size are shown at their real size; larger ones are scaled to it. */
  const MAX = 64;
</script>

<div class="groups" class:is-stale={loading}>
  {#each groups as g (g.id)}
    <section class="group">
      <p class="group__head">{g.folder}/</p>
      <div class="grid">
        {#each g.previews as item, i (item.filename)}
          {@const shown = Math.min(item.size, MAX)}
          <figure class="file" style="--i: {Math.min(i, 12)}" title={`${g.folder}/${item.filename}`}>
            <div class="file__img">
              <img src={item.blobUrl} width={shown} height={shown} alt="" loading="lazy" draggable="false" />
            </div>
            <figcaption>
              <span class="file__size">{item.size}</span>
              <span class="file__name">{item.filename.split('/').pop()}</span>
            </figcaption>
          </figure>
        {/each}
      </div>
    </section>
  {/each}
</div>

<style>
  .groups {
    display: flex;
    flex-direction: column;
    gap: 40px;
    transition: opacity 0.3s;
  }

  .groups.is-stale {
    opacity: 0.4;
  }

  .group__head {
    margin: 0 0 14px;
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--ink-3);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 20px 12px;
  }

  .file {
    margin: 0;
    animation: in 0.6s var(--ease-out) both;
    animation-delay: calc(var(--i) * 30ms);
  }

  @keyframes in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  .file__img {
    aspect-ratio: 1;
    display: grid;
    place-items: center;
    border-radius: 18px;
    background: var(--bg-soft);
    margin-bottom: 9px;
  }

  .file__img img {
    display: block;
  }

  figcaption {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 10.5px;
  }

  .file__size {
    color: var(--ink);
    font-weight: 600;
  }

  .file__name {
    color: var(--ink-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
