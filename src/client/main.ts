import { App } from './ui.ts';

const canvas = document.getElementById('view') as HTMLCanvasElement, root = document.getElementById('ui')!;
try {
  const app = new App(canvas, root);
  if (new URLSearchParams(location.search).has('room')) app.show('multiplayer');
  (window as unknown as { apex: App }).apex = app;
} catch (error) {
  root.textContent = error instanceof Error ? error.message : String(error);
  root.className = 'fatal';
}
