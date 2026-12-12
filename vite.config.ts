import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// A production build is served from the GitHub Pages project site,
// https://nishantmajhi.github.io/Icon-Forge/, so its assets live under that
// path. The dev server stays at the root.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/Icon-Forge/' : '/',
  plugins: [svelte()],
}));
