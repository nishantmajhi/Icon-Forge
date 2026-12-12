/*
 * The theme choice: follow the system, or force light or dark.
 *
 * index.html applies a saved choice before first paint with its own copy of
 * the key and the two accepted values; keep them in step with these.
 */

export type ThemePref = 'system' | 'light' | 'dark';

export const THEME_KEY = 'icon-forge-theme';

/** What a stored value means. Anything but `light` or `dark` means follow the system. */
export function parseTheme(stored: string | null | undefined): ThemePref {
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

/** The order the theme button steps through: system, light, dark, and round again. */
export function nextTheme(current: ThemePref): ThemePref {
  return current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system';
}
