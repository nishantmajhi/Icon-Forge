/*
 * Small decisions the page makes about what to show, kept out of App.svelte
 * so they can be checked without a browser.
 */

import type { Preset } from '../presets';

/** A file size as the source line shows it: whole bytes and KB, one decimal of MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The download's name: the source's name without `.png`, or `icons` with no source. */
export function zipNameFor(sourceName: string | null | undefined): string {
  return `${sourceName?.replace(/\.png$/i, '') || 'icons'}.zip`;
}

/** The container files (.ico, .icns) these presets add to the zip, each named once. */
export function containersFor(presets: Preset[]): string[] {
  const names = presets.flatMap((p) => p.outputs.flatMap((o) => [o.icoGroup, o.icnsGroup]));
  return [...new Set(names)].filter((n): n is string => !!n);
}
