import { clamp, Rng } from './math.ts';
export type WeatherMode = 'dry' | 'changeable' | 'wet' | 'forecast';
export class Weather {
  water = 0; rain = 0; time = 0; rubber = 0; airTemp: number;
  /** [start, end, intensity] showers in session seconds. */
  showers: [number, number, number][] = [];
  constructor(mode: WeatherMode, seed: number, duration: number, rainChance: number, airTemp: number) {
    const rng = new Rng(seed ^ 0x5eed);
    this.airTemp = airTemp;
    let m = mode;
    if (m === 'forecast') m = rng.next() < rainChance ? (rng.next() < 0.3 ? 'wet' : 'changeable') : 'dry';
    if (m === 'wet') { this.showers = [[-1, 1e9, rng.range(0.45, 0.85)]]; this.water = this.showers[0][2] * 0.8; this.airTemp -= 7; }
    if (m === 'changeable') {
      const start = rng.range(0.15, 0.5) * duration, length = rng.range(0.2, 0.4) * duration;
      this.showers = [[start, start + length, rng.range(0.35, 0.9)]];
      this.airTemp -= 4;
    }
  }
  rainAt(t: number) {
    let r = 0;
    for (const [a, b, i] of this.showers) if (t >= a - 30 && t <= b + 30) r = Math.max(r, i * clamp(Math.min((t - a + 30) / 60, (b + 30 - t) / 60), 0, 1));
    return r;
  }
  step(dt: number, carsRunning: number) {
    this.time += dt;
    this.rain = this.rainAt(this.time);
    if (this.rain > this.water) this.water += (this.rain - this.water) * dt * 0.012 * (0.3 + this.rain);
    else this.water = Math.max(this.rain * 0.8, this.water - dt * 0.0016 * (1 + carsRunning / 22));
    this.rubber = this.water > 0.15 ? Math.max(0, this.rubber - dt * 0.002) : Math.min(1, this.rubber + dt * carsRunning * 0.00006);
  }
  get grip() { return 0.985 + this.rubber * 0.025; }
  /** Short forecast for the race engineer. */
  forecast(seconds = 240): 'rain coming' | 'rain easing' | 'steady' {
    const later = this.rainAt(this.time + seconds);
    return later > this.rain + 0.15 ? 'rain coming' : later < this.rain - 0.15 ? 'rain easing' : 'steady';
  }
}
