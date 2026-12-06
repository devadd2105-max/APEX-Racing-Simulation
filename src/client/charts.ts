import type { LapSample } from './session.ts';

/** Speed, pedals and gear against lap distance: best lap (grey) and last lap (colour). */
export function drawTelemetry(canvas: HTMLCanvasElement, length: number, best: LapSample[], last: LapSample[]) {
  const g = canvas.getContext('2d')!, w = (canvas.width = 900), h = (canvas.height = 420);
  g.fillStyle = '#101114'; g.fillRect(0, 0, w, h);
  g.font = '12px ui-monospace, monospace';
  const panels: [string, (s: LapSample) => number, number, number, number, string][] = [
    ['SPEED km/h', (s) => s.speed, 360, 10, 160, '#27F4D2'], ['THROTTLE', (s) => s.throttle, 1, 185, 70, '#3DBA5B'],
    ['BRAKE', (s) => s.brake, 1, 265, 70, '#E53935'], ['GEAR', (s) => s.gear, 8, 345, 65, '#F2C84B']];
  for (const [name, get, max, y, height, colour] of panels) {
    g.strokeStyle = '#24272D'; g.strokeRect(40, y, w - 50, height);
    g.fillStyle = '#92969E'; g.fillText(name, 46, y + 14); g.fillText(String(max), 6, y + 10);
    for (const [trace, stroke] of [[best, '#6b6f78'], [last, colour]] as const) {
      g.beginPath(); g.strokeStyle = stroke; g.lineWidth = 1.5;
      trace.forEach((s, i) => { const px = 40 + (s.d / length) * (w - 50), py = y + height - (Math.max(0, get(s)) / max) * (height - 4); i ? g.lineTo(px, py) : g.moveTo(px, py); });
      g.stroke();
    }
  }
}
