<script lang="ts">
  import Stage from './lib/Stage.svelte';
  import PresetPanel from './lib/PresetPanel.svelte';
  import OutputGrid from './lib/OutputGrid.svelte';
  import ColorSwatches from './lib/ColorSwatches.svelte';
  import Icon from './lib/Icon.svelte';
  import { PRESETS } from './presets';
  import { loadImage, sourceToCanvas, resizeToCanvas, canvasToPngBlob } from './lib/resize';
  import { checkResolutionWarning, checkSourceLimits, isPngFile, largestRequestedSize } from './lib/sourceChecks';
  import { extractPalette } from './lib/colorExtract';
  import { generatePreviews, exportZip, revokePreviews, type PreviewItem } from './lib/pipeline';
  import { containersFor, formatBytes, zipNameFor } from './lib/display';
  import { THEME_KEY, nextTheme, parseTheme, type ThemePref } from './lib/theme';

  let file = $state<File | null>(null);
  let image = $state<HTMLImageElement | null>(null);
  let previewUrl = $state<string | null>(null);
  let dims = $state<{ width: number; height: number } | null>(null);
  let selected = $state(new Set<string>(['browser-extension', 'vscode-extension']));
  let items = $state<PreviewItem[]>([]);
  let colors = $state<string[]>([]);
  let loading = $state(false);
  let exporting = $state(false);
  let justExported = $state(false);
  /*
   * Two different things share the one status note, and they are kept apart
   * because they are about different images. `refusal` is about the file just
   * attempted (too large to resize); the resolution warning is about the image
   * that is loaded and will be exported. A rejected replacement used to clear
   * both, so a 16px source lost its "will be upscaled" warning the moment the
   * user tried, and failed, to replace it -- while it was still the image the
   * download would use.
   */
  let refusal = $state<string | null>(null);
  let fileError = $state(false);
  let dragDepth = $state(0);
  let showFiles = $state(false);

  let stage = $state<ReturnType<typeof Stage>>();

  const selectedPresets = $derived(PRESETS.filter((p) => selected.has(p.id)));
  const canExport = $derived(!!image && items.length > 0 && !exporting && !loading);
  const zipName = $derived(zipNameFor(file?.name));
  const containers = $derived(containersFor(selectedPresets));
  const isSquare = $derived(!!dims && dims.width === dims.height);
  const resolutionWarning = $derived(
    dims ? checkResolutionWarning(dims, largestRequestedSize(selectedPresets)) : null,
  );
  const warning = $derived(refusal ?? resolutionWarning);

  /* ---------- theme ---------- */
  function readTheme(): ThemePref {
    try {
      return parseTheme(localStorage.getItem(THEME_KEY));
    } catch {
      return 'system';
    }
  }

  let theme = $state<ThemePref>(readTheme());

  $effect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* not persisted; still applied for this visit */
    }
  });

  function cycleTheme() {
    theme = nextTheme(theme);
  }

  /*
   * The previews currently on screen, held outside `$state` on purpose.
   *
   * Every preview is an object URL, and an object URL keeps its blob alive until
   * something revokes it. Replacing `items` is therefore not enough -- the
   * previous run's blobs stay in memory, and previews are regenerated on every
   * change of selection, so toggling platforms leaks a PNG per distinct size
   * each time.
   *
   * It is a plain variable rather than `$state` because the effect below needs
   * to read it, and a tracked read inside that effect would make the effect
   * depend on something it also writes.
   */
  let onScreen: PreviewItem[] = [];

  function showPreviews(next: PreviewItem[]) {
    revokePreviews(onScreen);
    onScreen = next;
    items = next;
  }

  /** Every way a file arrives -- picker, drop anywhere, paste -- comes through here. */
  function handleIncoming(f: File) {
    if (!isPngFile(f)) {
      fileError = true;
      return;
    }
    handleFile(f);
  }

  async function handleFile(f: File) {
    fileError = false;
    refusal = null;

    /*
     * The picker filters on the browser's reported MIME type, which on
     * Windows comes from the file extension -- so anything renamed to `.png`
     * gets through it and fails here instead. The original did not catch that:
     * `loadImage` rejected, the rejection went unhandled, and the page was left
     * showing a broken thumbnail for a file it had already accepted, with no way
     * back but a reload.
     */
    let img: HTMLImageElement;
    try {
      img = await loadImage(f);
    } catch {
      fileError = true;
      return;
    }

    const dimensions = { width: img.naturalWidth, height: img.naturalHeight };

    // Refuse anything large enough to take the tab down with it, before a
    // single canvas is allocated.
    const tooLarge = checkSourceLimits(dimensions);
    if (tooLarge) {
      refusal = tooLarge;
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(f);
    file = f;
    image = img;
    dims = dimensions;
  }

  function handleClear() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    showPreviews([]);
    file = null;
    image = null;
    previewUrl = null;
    dims = null;
    colors = [];
    refusal = null;
    showFiles = false;
  }

  function toggle(id: string) {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    selected = next;
    refusal = null;
  }

  function selectAll(on: boolean) {
    selected = on ? new Set(PRESETS.map((p) => p.id)) : new Set();
    refusal = null;
  }

  // regenerate previews whenever the source image or preset selection changes
  let regenToken = 0;
  $effect(() => {
    const currentImage = image;
    const currentPresets = selectedPresets;
    const token = ++regenToken;

    if (!currentImage || currentPresets.length === 0) {
      showPreviews([]);
      loading = false;
      return;
    }
    loading = true;

    generatePreviews(currentImage, currentPresets).then((result) => {
      if (token === regenToken) {
        showPreviews(result);
        loading = false;
      } else {
        // A newer run has already landed, so this one's URLs are orphaned.
        revokePreviews(result);
      }
    });

    resizeToCanvas(sourceToCanvas(currentImage), 128).then((canvas) => {
      if (token === regenToken) colors = extractPalette(canvas, 5);
    });
  });

  /*
   * The stage shows a fixed run of sizes whatever platforms are selected, so it
   * is rendered separately, once per source image, with the same resampler as
   * the export -- what is on the stage is what lands in the zip. Same
   * object-URL bookkeeping as above.
   */
  const LADDER_SIZES = [16, 32, 48, 64, 128, 256];
  let ladder = $state<Record<number, string>>({});
  let ladderOnScreen: string[] = [];
  let ladderToken = 0;

  function showLadder(next: Record<number, string>) {
    for (const url of ladderOnScreen) URL.revokeObjectURL(url);
    ladderOnScreen = Object.values(next);
    ladder = next;
  }

  $effect(() => {
    const currentImage = image;
    const token = ++ladderToken;
    if (!currentImage) {
      showLadder({});
      return;
    }
    (async () => {
      const from = sourceToCanvas(currentImage);
      const out: Record<number, string> = {};
      for (const size of LADDER_SIZES) {
        out[size] = URL.createObjectURL(await canvasToPngBlob(await resizeToCanvas(from, size)));
      }
      if (token === ladderToken) showLadder(out);
      else for (const url of Object.values(out)) URL.revokeObjectURL(url);
    })();
  });

  let exportedTimer: ReturnType<typeof setTimeout> | undefined;

  async function handleExport() {
    if (!image || !canExport) return;
    exporting = true;
    justExported = false;
    try {
      await exportZip(image, selectedPresets, colors, zipName);
      justExported = true;
      clearTimeout(exportedTimer);
      exportedTimer = setTimeout(() => (justExported = false), 2600);
    } finally {
      exporting = false;
    }
  }

  /* ---------- page-wide input: drop anywhere, paste, shortcuts ---------- */
  function carriesFiles(e: DragEvent) {
    return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
  }

  function onDragEnter(e: DragEvent) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    dragDepth++;
  }

  function onDragLeave(e: DragEvent) {
    if (!carriesFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
  }

  function onDragOver(e: DragEvent) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }

  function onDrop(e: DragEvent) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    const f = e.dataTransfer?.files?.[0];
    if (f) handleIncoming(f);
  }

  function onPaste(e: ClipboardEvent) {
    const f = e.clipboardData?.files?.[0];
    if (!f) return;
    e.preventDefault();
    handleIncoming(f);
  }

  function onKeydown(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 's') {
      e.preventDefault();
      handleExport();
    } else if (key === 'o') {
      e.preventDefault();
      stage?.open();
    }
  }
</script>

<svelte:window
  ondragenter={onDragEnter}
  ondragleave={onDragLeave}
  ondragover={onDragOver}
  ondrop={onDrop}
  onpaste={onPaste}
  onkeydown={onKeydown}
/>

{#snippet exportAction()}
  <div class="export">
    <button
      class="cta"
      class:is-busy={exporting}
      class:is-done={justExported}
      disabled={!canExport}
      onclick={handleExport}
      title="Download (Ctrl/⌘ S)"
    >
      <span class="cta__label">
        {#if exporting}
          <span class="spin"><Icon name="loader" size={17} strokeWidth={2.4} /></span> Packing
        {:else if justExported}
          <Icon name="check" size={17} strokeWidth={2.6} /> Saved
        {:else}
          <span>Download{image && items.length ? ` ${items.length} icons` : ''}</span>
        {/if}
      </span>
      {#if canExport && !justExported}
        <span class="cta__arrow"><Icon name="arrow-down" size={17} strokeWidth={2.2} /></span>
      {/if}
    </button>
    <p class="export__sub">
      {#if !image}
        Add a PNG to begin
      {:else if selected.size === 0}
        Choose at least one platform
      {:else if loading}
        Rendering…
      {:else}
        {zipName}{#if containers.length}&ensp;·&ensp;{containers.join(', ')}{/if}
      {/if}
    </p>
  </div>
{/snippet}

<div class="app">
  <header class="top">
    <h1 class="brand" aria-label="Icon Forge: one image, every icon">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="var(--orange)" />
        <rect x="4.5" y="16.5" width="4" height="4" rx="1" fill="#fff" />
        <rect x="10.5" y="14.5" width="6" height="6" rx="1.5" fill="#fff" />
        <rect x="18.5" y="11.5" width="9" height="9" rx="2" fill="#fff" />
      </svg>
      <span class="brand__line" aria-hidden="true">One image. <em>Every icon.</em></span>
    </h1>
    <button class="theme" onclick={cycleTheme} aria-label="Theme: {theme}" title="Theme: {theme}">
      <Icon name={theme === 'light' ? 'sun' : theme === 'dark' ? 'moon' : 'contrast'} size={17} strokeWidth={1.8} />
    </button>
  </header>

  <main class="layout">
    <div class="stage-col">
      <Stage bind:this={stage} {ladder} hasImage={!!image} dragging={dragDepth > 0} onPick={handleIncoming} action={exportAction} />
    </div>

    <div class="panel">
      {#if image && file && dims}
        <div class="source">
          <h2 class="source__name" title={file.name}>{file.name}</h2>
          <p class="source__meta">
            {dims.width} &times; {dims.height}<span class="sep"></span>{formatBytes(file.size)}
            {#if !isSquare}<span class="sep"></span><span class="warn">not square, will stretch</span>{/if}
          </p>
          <div class="source__row">
            <ColorSwatches {colors} />
            <div class="source__actions">
              <button onclick={() => stage?.open()}>Replace</button>
              <button onclick={handleClear}>Remove</button>
            </div>
          </div>
        </div>
      {/if}

      {#if fileError}
        <p class="note" role="alert">
          That file isn't a PNG. Convert it and try again.
          <button onclick={() => (fileError = false)}>Dismiss</button>
        </p>
      {/if}
      {#if warning}
        <p class="note" role="status">{warning}</p>
      {/if}

      <PresetPanel {selected} onToggle={toggle} onSelectAll={selectAll} />

    </div>
  </main>

  {#if image && items.length > 0}
    <section class="files">
      <button class="files__toggle" aria-expanded={showFiles} onclick={() => (showFiles = !showFiles)}>
        {showFiles ? 'Hide files' : `See all ${items.length} files`}
        <span class="files__chev" class:is-open={showFiles}><Icon name="arrow-down" size={14} strokeWidth={2} /></span>
      </button>
      {#if showFiles}
        <div class="files__body">
          <OutputGrid {items} {loading} />
        </div>
      {/if}
    </section>
  {/if}
</div>

<style>
  .app {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  /* ---------- header ---------- */
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 76px;
    padding: 0 clamp(20px, 3.4vw, 48px);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0;
    font-family: var(--font-display);
    font-size: 22px;
    font-weight: 750;
    letter-spacing: -0.04em;
    line-height: 1;
  }

  .brand svg {
    flex-shrink: 0;
    width: 28px;
    height: 28px;
  }

  .brand em {
    font-style: normal;
    color: var(--accent);
  }

  .theme {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--ink-3);
    transition:
      color 0.2s,
      background-color 0.2s;
  }

  .theme:hover {
    color: var(--ink);
    background: var(--bg-soft);
  }

  /* ---------- layout ---------- */
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: clamp(40px, 5vw, 80px);
    width: 100%;
    max-width: 1440px;
    margin: 0 auto;
    padding: 0 clamp(20px, 3.4vw, 48px) 48px;
  }

  .stage-col {
    position: sticky;
    top: 16px;
    /* exactly the space under the header, so the page never scrolls just to fit the stage */
    height: calc(100dvh - 76px - 48px);
    min-height: 380px;
    max-height: 900px;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 30px;
    padding-top: 18px;
  }

  .export {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  /* ---------- source ---------- */
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }

  .source {
    display: flex;
    flex-direction: column;
    gap: 12px;
    animation: rise 0.7s var(--ease-out) both;
  }

  .source__name {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(24px, 4vh, 30px);
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.04em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .source__meta {
    margin: -6px 0 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--ink-3);
  }

  .sep {
    width: 3px;
    height: 3px;
    margin: 0 10px;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.6;
  }

  .warn {
    color: var(--accent-text);
  }

  .source__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 20px;
  }

  .source__actions {
    display: flex;
    gap: 18px;
    margin-left: auto;
  }

  .source__actions button,
  .note button {
    border: 0;
    background: none;
    padding: 0;
    font-size: 13px;
    color: var(--ink-3);
    text-decoration: underline;
    text-decoration-color: var(--ink-4);
    text-underline-offset: 4px;
    transition: color 0.2s, text-decoration-color 0.2s;
  }

  .source__actions button:hover,
  .note button:hover {
    color: var(--ink);
    text-decoration-color: var(--accent);
  }

  .note {
    margin: -24px 0 0;
    padding-left: 14px;
    border-left: 2px solid var(--accent);
    font-size: 13px;
    line-height: 1.5;
    color: var(--ink-2);
    animation: rise 0.5s var(--ease-out) both;
  }

  .note button {
    margin-left: 6px;
  }

  /* ---------- the one action ---------- */
  .cta {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 60px;
    padding: 0 13px 0 26px;
    border: 0;
    border-radius: 999px;
    background: var(--accent);
    color: var(--on-accent);
    font-family: var(--font-display);
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.015em;
    overflow: hidden;
    transition:
      background-color 0.4s var(--ease-out),
      color 0.4s var(--ease-out),
      transform 0.3s var(--ease-spring),
      box-shadow 0.4s var(--ease-out);
  }

  .cta:not(:disabled):hover {
    transform: translateY(-2px);
    box-shadow: 0 16px 32px -14px rgba(255, 62, 0, 0.7);
  }

  .cta:not(:disabled):active {
    transform: translateY(0) scale(0.985);
  }

  .cta:disabled {
    background: var(--accent-soft);
    color: var(--st-ink, var(--ink-3));
  }

  .cta.is-busy:disabled {
    background: var(--accent);
    color: var(--on-accent);
  }

  .cta.is-done {
    background: var(--ink);
    color: var(--bg);
  }

  .cta__label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .cta__arrow {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.18);
    transition: transform 0.4s var(--ease-spring);
  }

  .cta:hover .cta__arrow {
    transform: translateY(3px);
  }

  .spin {
    display: grid;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .export__sub {
    margin: 0;
    padding: 0 26px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--st-ink, var(--ink-3));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* ---------- files ---------- */
  .files {
    width: 100%;
    max-width: 1440px;
    margin: 0 auto;
    padding: 24px clamp(20px, 3.4vw, 48px) 80px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .files__toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 10px 18px;
    border: 0;
    border-radius: 999px;
    background: none;
    font-size: 13.5px;
    color: var(--ink-2);
    transition: background-color 0.2s, color 0.2s;
  }

  .files__toggle:hover {
    background: var(--bg-soft);
    color: var(--ink);
  }

  .files__chev {
    display: grid;
    transition: transform 0.4s var(--ease-spring);
  }

  .files__chev.is-open {
    transform: rotate(180deg);
  }

  .files__body {
    width: 100%;
    margin-top: 32px;
    animation: rise 0.5s var(--ease-out) both;
  }

  /* ---------- responsive ---------- */
  @media (max-width: 960px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }

    .stage-col {
      position: static;
      height: auto;
      min-height: 0;
      aspect-ratio: 4 / 3;
      max-height: 520px;
    }

    .panel {
      padding-top: 28px;
    }
  }

  @media (max-width: 560px) {
    .top {
      height: 64px;
    }

    .stage-col {
      aspect-ratio: auto;
      height: 460px;
    }

    .brand {
      font-size: 18px;
    }

    .source__name {
      font-size: 24px;
    }

    .stage-col :global(.stage) {
      border-radius: 24px;
      min-height: 0;
    }
  }
</style>
