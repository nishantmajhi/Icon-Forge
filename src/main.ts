import { mount } from 'svelte';
// Fonts are bundled, not fetched from a CDN: the app makes no network request
// beyond its own files, and that stays true with the type it uses.
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import './app.css';
import App from './App.svelte';

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
