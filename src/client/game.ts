import { Renderer, lookAt, multiply, perspective, transform, rotX, rotY, rotZ, identity, type Mat4, type RGB } from './gl.ts';
import { buildCarModel, buildMarkers, buildSafetyCar, buildScene, type CarModel, type Scene } from './models.ts';
import { LocalSession, type Frame, type RenderCar, type Session } from './session.ts';
import { drawTelemetry } from './charts.ts';
import { h, button } from './dom.ts';
import type { Controls } from './input.ts';
import type { Audio } from './audio.ts';
import type { Settings } from './store.ts';
import { TEAMS } from '../sim/teams.ts';
import { COMPOUNDS, type Compound } from '../sim/car.ts';
import { add, clamp, lerp, qRot, wrap, type Quat, type V3 } from '../sim/math.ts';
import { formatTime } from '../sim/race.ts';
import { newSample } from '../sim/tracks.ts';
import { ES_CAPACITY } from '../sim/vehicle.ts';

const CAMERAS = ['chase', 't-cam', 'cockpit', 'nose', 'tv', 'helicopter'] as const;
const DEPLOY = ['OFF', 'SAVE', 'BALANCED', 'ATTACK'];
const qMul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];

export interface GameOptions { onQuit: (finished: boolean) => void; onRestart?: () => void; }

export class Game {
  private r: Renderer; private session: Session; private controls: Controls; private audio: Audio; private settings: Settings; private opts: GameOptions;
  private scene: Scene; private models = new Map<string, CarModel>(); private markers; private safety;
  private root: HTMLElement; private el: Record<string, HTMLElement> = {}; private map: HTMLCanvasElement;
  private raf = 0; private last = 0; private camera = 0; private camYaw: number | null = null; private spin: number[] = [];
  private messages: { text: string; until: number; kind: string }[] = []; private hudTimer = 0; private paused = false; private debug = false;
  private overlay: HTMLElement | null = null; private tyreChoice: Compound = 'M'; private boxed = false; private lightsSeen = 0; private finishedAt = 0; private resultsShown = false;
  private replay: { index: number; playing: boolean; rate: number; focus: number } | null = null; private fps = 60;
  stopped = false;

  constructor(r: Renderer, session: Session, controls: Controls, audio: Audio, settings: Settings, host: HTMLElement, opts: GameOptions) {
    this.r = r; this.session = session; this.controls = controls; this.audio = audio; this.settings = settings; this.opts = opts;
    this.scene = buildScene(r, session.track, TEAMS);
    this.markers = buildMarkers(r);
    this.safety = buildSafetyCar(r);
    this.map = h('canvas', { class: 'minimap', width: 220, height: 220, 'aria-label': 'Track map' });
    const box = (name: string, cls = name) => (this.el[name] = h('div', { class: cls }));
    this.root = h('div', { class: 'hud', style: `--hud:${settings.hudScale}` },
      box('timing', 'panel timing'), box('tower', 'panel tower'), box('dash', 'panel dash'), box('car', 'panel carstate'),
      this.map, box('banner'), box('lights'), box('radio'), box('debug'), this.touchControls(),
      button('II', () => this.togglePause(), 'pausebtn'));
    host.replaceChildren(this.root);
    document.body.classList.add('driving');
    controls.reset();
    audio.start();
    this.raf = requestAnimationFrame(this.loop);
  }

  private touchControls() {
    const coarse = matchMedia('(pointer: coarse)').matches;
    const pad = (label: string, key: 'left' | 'right' | 'throttle' | 'brake' | 'boost', cls: string) => {
      const b = h('button', { class: `touch ${cls}`, type: 'button', 'aria-label': key }, label);
      const set = (v: boolean) => (e: Event) => { e.preventDefault(); this.controls.touch[key] = v; };
      b.addEventListener('pointerdown', set(true));
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, set(false));
      return b;
    };
    const tap = (label: string, fn: () => void, cls: string) => h('button', { class: `touch ${cls}`, type: 'button', onclick: fn }, label);
    return h('div', { class: coarse ? 'touchlayer' : 'touchlayer hidden' }, pad('◀', 'left', 'tl'), pad('▶', 'right', 'tr'), pad('BRAKE', 'brake', 'tb'), pad('GO', 'throttle', 'tg'), pad('BOOST', 'boost', 'tx'),
      tap('BOX', () => this.controls.actions.push('pit'), 'tp'), tap('CAM', () => this.controls.actions.push('camera'), 'tc'),
      tap('REV', () => this.controls.requestShift(this.session.frame().cars[this.session.me]?.gear === -1 ? 1 : -1), 'tv'),
      tap('RECOVER', () => this.controls.actions.push('reset'), 'tq'));
  }

  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    document.body.classList.remove('driving');
    this.audio.silence();
    for (const m of [this.scene.road, this.scene.paint, this.scene.ground, this.scene.objects, this.scene.line, this.safety, ...Object.values(this.markers)]) this.r.free(m);
    for (const m of this.models.values()) for (const x of [m.body, m.frontWing, m.rearFlap, m.steering, ...Object.values(m.wheels)]) this.r.free(x);
    this.root.remove();
  }
  say(text: string, kind = 'info', seconds = 5) {
    this.messages.push({ text, kind, until: performance.now() + seconds * 1000 });
    if (this.messages.length > 4) this.messages.shift();
    this.hudTimer = 0;
  }

  private loop = (now: number) => {
    if (this.stopped) return;
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    this.fps = lerp(this.fps, dt ? 1 / dt : 60, 0.05);
    const input = this.controls.read(dt, !this.settings.assists.autoGears);
    for (const a of this.controls.actions.splice(0)) this.action(a);
    if (this.stopped) return;
    const online = !(this.session instanceof LocalSession);
    if (!this.replay && (!this.paused || online)) this.session.update(dt, this.paused ? { ...input, throttle: 0, brake: 0.5, steer: 0 } : input, () => this.controls.consumeShift());
    this.handleEvents();
    const frame = this.replay ? this.replayFrame(dt) : this.session.frame();
    if (frame.cars.length) {
      this.draw(frame, dt);
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) { this.hudTimer = 0.07; this.updateHud(frame); }
      this.sound(frame);
    }
    this.checkFinish(frame);
    this.raf = requestAnimationFrame(this.loop);
  };

  private action(a: string) {
    const s = this.session;
    if (a === 'camera') { this.camera = (this.camera + 1) % CAMERAS.length; this.camYaw = null; this.say(`Camera: ${CAMERAS[this.camera]}`, 'info', 1.5); }
    else if (a === 'debug') this.debug = !this.debug;
    else if (a === 'pause') this.togglePause();
    else if (a === 'tyre') {
      const all: Compound[] = ['S', 'M', 'H', 'I', 'W'];
      this.tyreChoice = all[(all.indexOf(this.tyreChoice) + 1) % all.length];
      if (this.boxed) s.pit(this.tyreChoice);
      this.say(`Next tyres: ${COMPOUNDS[this.tyreChoice].name}`, 'info', 2);
    } else if (a === 'pit') {
      this.boxed = !this.boxed;
      s.pit(this.boxed ? this.tyreChoice : null);
      this.say(this.boxed ? `Box this lap for ${COMPOUNDS[this.tyreChoice].name.toLowerCase()}s` : 'Stop cancelled', 'radio', 3);
    } else if (a === 'reset' && s instanceof LocalSession) s.reset();
  }

  private handleEvents() {
    for (const e of this.session.events.splice(0)) {
      const mine = e.car === this.session.me;
      if (e.type === 'lap' && e.text === 'lap') continue;
      if (e.type === 'radio') { if (mine) { this.say(`ENGINEER: ${e.text}`, 'radio', 6); this.audio.radio(e.text); } }
      else if (e.type === 'pit') { if (mine) { this.say(e.text, 'info'); if (/s stop/.test(e.text)) this.boxed = false; } }
      else if (e.type === 'contact') { if (mine) this.audio.crash(14); }
      else if (e.type === 'start') { this.audio.go(); this.say('GO', 'flag', 1.5); }
      else this.say(e.text, e.type === 'penalty' || e.type === 'retire' ? 'warn' : 'flag');
    }
  }

  private model(c: RenderCar): CarModel {
    const key = c.driver.id;
    let m = this.models.get(key);
    if (!m) this.models.set(key, (m = buildCarModel(this.r, c.team, c.team.drivers.findIndex((d) => d.id === c.driver.id))));
    return m;
  }

  private view(frame: Frame, focus: RenderCar, dt: number): { eye: V3; target: V3; fov: number; up: V3 } {
    const mode = CAMERAS[this.camera], q = focus.q, p = focus.pos;
    const local = (v: V3) => add(p, qRot(q, v));
    const up: V3 = [0, 1, 0], carUp = qRot(q, [0, 1, 0]);
    const f = qRot(q, [0, 0, 1]), yaw = Math.atan2(f[0], f[2]);
    const speedFov = this.settings.reducedShake ? 0 : clamp(focus.speed / 90, 0, 1) * 0.12;
    if (mode === 't-cam') return { eye: local([0, 0.86, -0.75]), target: local([0, 0.3, 9]), fov: 1.15 + speedFov, up: carUp };
    if (mode === 'cockpit') return { eye: local([0, 0.69, -0.08]), target: local([0, 0.34, 7]), fov: 1.2 + speedFov, up: carUp };
    if (mode === 'nose') return { eye: local([0, 0.16, 2.25]), target: local([0, 0.12, 12]), fov: 1.15 + speedFov, up: carUp };
    if (mode === 'helicopter') return { eye: [p[0] - Math.sin(yaw) * 22, p[1] + 38, p[2] - Math.cos(yaw) * 22], target: p, fov: 0.85, up };
    if (mode === 'tv') {
      const track = this.session.track, s = track.sample(p[0], p[2], -1, newSample()).s;
      const post = Math.floor((s + 90) / 170) * 170, side = (post / 170) % 2 ? 1 : -1;
      const eye = track.point(post, side * (track.def.width / 2 + (track.def.id === 'harbour' ? 2.5 : 11)));
      eye[1] += 5;
      const dist = Math.hypot(eye[0] - p[0], eye[2] - p[2]);
      return { eye, target: p, fov: clamp(14 / Math.max(10, dist), 0.16, 0.9), up };
    }
    // Chase camera lags the car's heading slightly.
    if (this.camYaw === null) this.camYaw = yaw;
    this.camYaw += Math.atan2(Math.sin(yaw - this.camYaw), Math.cos(yaw - this.camYaw)) * Math.min(1, dt * 7);
    const y = this.camYaw;
    return { eye: [p[0] - Math.sin(y) * 7.2, p[1] + 2.2, p[2] - Math.cos(y) * 7.2], target: [p[0] + Math.sin(y) * 4, p[1] + 0.5, p[2] + Math.cos(y) * 4], fov: 0.98 + speedFov, up };
  }

  private draw(frame: Frame, dt: number) {
    const r = this.r, gl = r.gl;
    const focusIndex = this.replay ? this.replay.focus : this.session.me, focus = frame.cars[focusIndex];
    const view = this.view(frame, focus, dt);
    const dusk = this.session.track.def.id === 'desert';
    const clear: RGB = dusk ? [0.16, 0.14, 0.26] : [0.55, 0.7, 0.9], overcast: RGB = [0.46, 0.49, 0.53];
    const k = clamp(frame.rain * 1.6 + frame.water * 0.5, 0, 1);
    const sky = clear.map((v, i) => lerp(v, overcast[i] * (dusk ? 0.45 : 1), k)) as RGB;
    r.scale = this.settings.quality;
    const aspect = r.canvas.clientWidth / Math.max(1, r.canvas.clientHeight);
    const vp: Mat4 = multiply(perspective(2 * Math.atan(Math.tan(view.fov / 2) / Math.max(1, aspect / 1.6)), aspect, 0.12, 4000), lookAt(view.eye, view.target, view.up));
    r.begin(vp, view.eye, sky, 1500 - frame.rain * 900, (dusk ? 0.85 : 1) - frame.rain * 0.22);
    const I = identity();
    r.draw(this.scene.ground, I);
    r.draw(this.scene.road, I, { offset: 1, gloss: frame.water * 1.2 });
    r.draw(this.scene.paint, I, { offset: 2, gloss: frame.water * 0.6 });
    r.draw(this.scene.objects, I);
    if (this.settings.racingLine && !this.replay) r.draw(this.scene.line, I, { offset: 3, unlit: 1, alpha: 0.65 });
    this.scene.startLights.forEach((p, i) => r.draw(frame.phase === 'lights' && i < frame.lights ? this.markers.lamp : this.markers.lampOff, transform(p, rotY(this.session.track.heading(0))), { unlit: 1 }));

    frame.cars.forEach((c, i) => {
      if (!c.active) return;
      const dx = c.pos[0] - view.eye[0], dz = c.pos[2] - view.eye[2];
      if (dx * dx + dz * dz > 700 * 700) return;
      this.spin[i] = ((this.spin[i] ?? 0) + (c.speed / 0.36) * dt * (c.gear < 0 ? -1 : 1)) % (Math.PI * 2);
      const m = this.model(c), world = transform(c.pos, c.q);
      const f = qRot(c.q, [0, 0, 1]);
      r.draw(this.markers.shadow, transform([c.pos[0], c.pos[1] - 0.285, c.pos[2]], rotY(Math.atan2(f[0], f[2]))), { alpha: 0.38, unlit: 1, offset: 4 });
      r.draw(m.body, world, { gloss: 0.55 + frame.water * 0.4 });
      if (c.damage < 0.6) r.draw(m.frontWing, multiply(world, transform([0, -c.damage * 0.06, 0], rotZ(c.damage * 0.12))), { gloss: 0.4 });
      r.draw(m.rearFlap, multiply(world, transform([0, 0.66, -2.1], rotX(c.straight ? 0.04 : -0.5))), { gloss: 0.5 });
      for (let w = 0; w < 4; w++) {
        const front = w < 2, side = w % 2 === 0 ? 1 : -1;
        const q = front ? qMul(rotY(c.steer), rotX(this.spin[i])) : rotX(this.spin[i]);
        r.draw(m.wheels[(front ? 'f' : 'r') + c.compound], multiply(world, transform([side * (front ? 0.82 : 0.8), 0.06, front ? 1.836 : -1.564], q)), { gloss: 0.1 });
      }
      if (i === focusIndex && CAMERAS[this.camera] === 'cockpit') r.draw(m.steering, multiply(world, transform([0, 0.33, 0.5], rotZ(c.steer * 4))), { gloss: 0.3 });
    });
    if (this.session instanceof LocalSession && !this.replay) {
      const ghost = this.session.ghostCar();
      if (ghost) { const m = this.model(focus); r.draw(m.body, transform(ghost.pos, ghost.q), { alpha: 0.32 }); }
    }
    if (frame.control === 'sc' && !this.replay) {
      const leader = frame.cars.find((c) => c.position === 1)!, track = this.session.track;
      const s = track.sample(leader.pos[0], leader.pos[2], -1, newSample()).s + 40;
      const p = track.point(s, track.nodeAt(s).line); p[1] += 0.35;
      r.draw(this.safety, transform(p, rotY(track.heading(s))), { gloss: 0.5 });
    }
    // Spray and rain.
    if (frame.water > 0.1) {
      const spray: number[] = [];
      for (const c of frame.cars) {
        if (!c.active || c.speed < 18 || Math.hypot(c.pos[0] - view.eye[0], c.pos[2] - view.eye[2]) > 150) continue;
        const back = qRot(c.q, [0, 0, -1]);
        for (let n = 0; n < frame.water * 45; n++) {
          const d = 2 + Math.random() * 9, x = c.pos[0] + back[0] * d + (Math.random() - 0.5) * 2.2, y = c.pos[1] - 0.2 + Math.random() * d * 0.17, z = c.pos[2] + back[2] * d + (Math.random() - 0.5) * 2.2;
          spray.push(x, y, z, x + back[0] * 0.5, y, z + back[2] * 0.5);
        }
      }
      r.segments(spray, [0.8, 0.84, 0.9], 0.35);
    }
    if (frame.rain > 0.03) {
      const drops: number[] = [], e = view.eye, t = performance.now() / 1000;
      for (let n = 0; n < frame.rain * 1400; n++) {
        const x = e[0] + (((n * 37.17) % 40) - 20), z = e[2] + (((n * 91.73) % 40) - 20), y = e[1] + 10 - wrap(t * 22 + n * 0.77, 16);
        drops.push(x, y, z, x + 0.03, y - 0.55, z);
      }
      r.segments(drops, [0.75, 0.8, 0.9], 0.35);
    }
    gl.flush();
  }

  private updateHud(frame: Frame) {
    const s = this.session, hud = s.hud(), v = s.vehicle, now = performance.now();
    const me = frame.cars[s.me];
    const timed = hud.laps === 0;
    const delta = s.delta(hud.dist, hud.lapTime);
    this.el.timing.innerHTML = `<div class="pos"><b>P${hud.position}</b><small>/${hud.field}</small></div>
      <div class="lapno">${hud.segment ? `${hud.segment} · ${formatTime(Math.max(0, hud.remaining))}` : timed ? `LAP ${hud.lap}` : `LAP ${hud.lap}/${hud.laps}`}</div>
      <div class="clock">${formatTime(hud.lapTime)}</div>
      <div class="row"><span>Last</span><b>${formatTime(hud.last)}</b></div>
      <div class="row"><span>Best</span><b>${formatTime(hud.best)}</b></div>
      <div class="row"><span>Delta</span><b class="${delta === null ? '' : delta < 0 ? 'good' : 'bad'}">${delta === null ? '–' : (delta > 0 ? '+' : '') + delta.toFixed(2)}</b></div>
      ${hud.penalty ? `<div class="row bad"><span>Penalty</span><b>+${hud.penalty}s</b></div>` : ''}`;
    this.el.tower.innerHTML = s.tower().map((t) => `<div class="${t.me ? 'me' : ''} ${t.out ? 'out' : ''}"><span>${t.position}</span><i style="background:${t.colour}"></i><b>${t.abbr}</b><em style="color:${COMPOUNDS[t.compound].colour}">${t.compound}</em><small>${t.gap}</small></div>`).join('');
    const leds = Array.from({ length: 12 }, (_, i) => `<i class="${v.rpm > 8000 + i * 320 ? (i > 8 ? 'blue' : i > 4 ? 'red' : 'green') : ''}"></i>`).join('');
    this.el.dash.innerHTML = `<div class="leds">${leds}</div>
      <div class="main"><div class="speed"><b>${Math.round(v.speed * 3.6)}</b><small>km/h</small></div><div class="gear">${v.gear < 0 ? 'R' : v.gear}</div>
      <div class="modes"><span class="${v.straightOpen ? 'on' : ''}">${v.straightOpen ? 'STRAIGHT' : 'CORNER'}</span><span>${DEPLOY[this.controls.deploy]}</span><span class="${hud.overtake ? 'on' : 'dim'}">OVERTAKE</span></div></div>
      <div class="bar ers"><i style="width:${(v.battery / ES_CAPACITY) * 100}%"></i><span>ENERGY ${Math.round((v.battery / ES_CAPACITY) * 100)}%</span></div>
      <div class="pedals"><div class="bar thr"><i style="width:${v.throttleOut * 100}%"></i></div><div class="bar brk"><i style="width:${v.brakeOut * 100}%"></i></div></div>`;
    const c = COMPOUNDS[v.compound];
    const heat = (t: number) => (t < c.optimum - 22 ? '#4a90d9' : t > c.optimum + 20 ? '#E53935' : '#3DBA5B');
    this.el.car.innerHTML = `<div class="head" style="color:${c.colour}">${c.name.toUpperCase()}</div>
      <div class="tyres">${v.wheels.map((w) => `<div style="border-color:${heat(w.surfTemp)}"><b>${w.punctured ? 'FLAT' : Math.round(w.surfTemp) + '°'}</b><small>${Math.round((1 - w.wear) * 100)}%</small></div>`).join('')}</div>
      <div class="row"><span>Brakes</span><b>${Math.round(Math.max(...v.wheels.map((w) => w.brakeTemp)))}°</b></div>
      <div class="row"><span>Fuel</span><b>${v.fuel.toFixed(1)} kg</b></div>
      <div class="row"><span>Wing</span><b class="${v.damage.frontWing > 0.2 ? 'bad' : ''}">${Math.round((1 - v.damage.frontWing) * 100)}%</b></div>
      <div class="row"><span>Floor</span><b class="${v.damage.floor > 0.2 ? 'bad' : ''}">${Math.round((1 - v.damage.floor) * 100)}%</b></div>
      ${this.boxed || hud.pitting ? `<div class="boxnow">${hud.pitting ? 'PIT LANE' : 'BOX · ' + COMPOUNDS[this.tyreChoice].name}</div>` : ''}`;
    const flags: Record<string, string> = { yellow: 'YELLOW FLAG', vsc: 'VIRTUAL SAFETY CAR', sc: 'SAFETY CAR', red: 'RED FLAG' };
    let banner = flags[frame.control] ? `<div class="flag ${frame.control}">${flags[frame.control]}</div>` : '';
    const f = qRot(me.q, [0, 0, 1]), cs = s.vehicle.centre;
    if (f[0] * cs.tx + f[2] * cs.tz < -0.4 && me.speed > 3) banner += '<div class="flag red">WRONG WAY</div>';
    if (this.replay) banner = '<div class="flag">REPLAY</div>';
    this.el.banner.innerHTML = banner;
    this.el.lights.innerHTML = frame.phase === 'lights' ? Array.from({ length: 5 }, (_, i) => `<i class="${i < frame.lights ? 'on' : ''}"></i>`).join('') : '';
    this.messages = this.messages.filter((m) => m.until > now);
    this.el.radio.replaceChildren(...this.messages.map((m) => h('div', { class: m.kind }, m.text)));
    this.el.debug.textContent = this.debug ? [`fps ${this.fps.toFixed(0)}`, `s ${cs.s.toFixed(1)} m  offset ${cs.d.toFixed(2)} m  ${cs.surface}`, `g lat ${v.gLat.toFixed(2)}  long ${v.gLong.toFixed(2)}`, `downforce ${(v.downforce / 1000).toFixed(1)} kN  mass ${v.mass.toFixed(0)} kg`,
      ...v.wheels.map((w, i) => `${['FL', 'FR', 'RL', 'RR'][i]} Fz ${w.load.toFixed(0)} N  slip ${w.kappa.toFixed(3)}  angle ${((w.alpha * 180) / Math.PI).toFixed(1)}°  core ${w.coreTemp.toFixed(0)}°`)].join('\n') : '';
    this.drawMap(frame);
  }

  private drawMap(frame: Frame) {
    const g = this.map.getContext('2d')!, nodes = this.session.track.nodes;
    const xs = nodes.map((n) => n.x), zs = nodes.map((n) => n.z);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const k = 200 / Math.max(x1 - x0, z1 - z0);
    // x is mirrored so the map matches what the driver sees.
    const at = (x: number, z: number): [number, number] => [110 + ((x0 + x1) / 2 - x) * k, 110 + ((z0 + z1) / 2 - z) * k];
    g.clearRect(0, 0, 220, 220);
    g.strokeStyle = '#F1F1EF'; g.lineWidth = 3; g.beginPath();
    nodes.forEach((n, i) => (i ? g.lineTo(...at(n.x, n.z)) : g.moveTo(...at(n.x, n.z))));
    g.closePath(); g.stroke();
    const start = at(nodes[0].x, nodes[0].z); g.fillStyle = '#E53935'; g.fillRect(start[0] - 4, start[1] - 4, 8, 8);
    for (const c of [...frame.cars].sort((a, b) => Number(a.me) - Number(b.me))) {
      if (!c.active) continue;
      g.beginPath(); g.arc(...at(c.pos[0], c.pos[2]), c.me ? 6 : 3.6, 0, 7); g.fillStyle = c.team.primary; g.fill();
      g.lineWidth = c.me ? 2 : 1; g.strokeStyle = c.me ? '#E53935' : '#101114'; g.stroke();
    }
  }

  private sound(frame: Frame) {
    const s = this.session, focus = frame.cars[this.replay ? this.replay.focus : s.me], v = s.vehicle;
    const others = frame.cars.filter((c) => c !== focus && c.active).map((c) => ({ rpm: c.rpm, distance: Math.hypot(c.pos[0] - focus.pos[0], c.pos[2] - focus.pos[2]) })).sort((a, b) => a.distance - b.distance).slice(0, 4);
    const quiet = this.paused;
    this.audio.update({ rpm: quiet ? 4000 : focus.rpm, throttle: quiet ? 0 : this.replay ? 0.7 : v.throttleOut, speed: quiet ? 0 : focus.speed, slip: this.replay || quiet ? 0 : v.slipping,
      kerb: !this.replay && v.wheels.some((w) => w.surface === 'kerb'), gravel: !this.replay && v.wheels.some((w) => w.surface === 'gravel' || w.surface === 'grass'), ers: this.replay ? 0 : v.ersPowerNow / 350000, rain: frame.rain, others: quiet ? [] : others });
    if (frame.phase === 'lights' && frame.lights > this.lightsSeen) this.audio.light();
    this.lightsSeen = frame.lights;
    if (!this.replay && v.impact > 3) this.audio.crash(v.impact);
  }

  private panel(...children: (Node | string)[]) {
    this.overlay?.remove();
    this.overlay = h('div', { class: 'overlay' }, h('div', { class: 'sheet' }, ...children));
    this.root.append(this.overlay);
    (this.overlay.querySelector('button') as HTMLButtonElement | null)?.focus();
  }
  private close() { this.overlay?.remove(); this.overlay = null; this.paused = false; }
  togglePause() {
    if (this.replay) return this.endReplay();
    if (this.resultsShown) return;
    if (this.paused) return this.close();
    this.paused = true;
    const local = this.session instanceof LocalSession ? this.session : null;
    this.panel(h('h2', {}, local ? 'Paused' : 'Menu (the race continues)'),
      button('Resume', () => this.close(), 'primary'),
      button('Telemetry', () => this.telemetry(() => { this.paused = false; this.togglePause(); })),
      ...(local && local.replay.length > 20 ? [button('Replay', () => this.startReplay())] : []),
      ...(local && !local.race.isRace ? [button('End session', () => { local.race.updateOrder(); this.close(); this.results(); })] : []),
      ...(local && local.race.isRace && local.race.phase === 'running' ? [button('Simulate to the flag', () => { local.race.finishNow(); this.close(); this.results(); })] : []),
      ...(this.opts.onRestart ? [button('Restart', () => this.opts.onRestart!())] : []),
      button('Quit to menu', () => this.opts.onQuit(false)),
      h('p', { class: 'hint' }, 'Arrows drive · B box · V tyre choice · M energy mode · Space boost · F straight mode · C camera · R recover · F3 data · Q at a standstill: reverse, E: forward again'));
  }
  private telemetry(back: () => void) {
    const canvas = h('canvas', { class: 'chart' });
    drawTelemetry(canvas, this.session.track.length, this.session.bestTrace, this.session.lastTrace);
    this.panel(h('h2', {}, 'Telemetry'), h('p', { class: 'hint' }, this.session.lastTrace.length ? 'Grey: your best valid lap. Colour: your last lap. Distance runs left to right.' : 'Complete a full lap to see data.'), canvas, button('Back', back, 'primary'));
  }

  private checkFinish(frame: Frame) {
    const local = this.session instanceof LocalSession ? this.session : null;
    if (!local || this.resultsShown || this.replay) return;
    const done = local.car.finished || local.car.retired || local.car.eliminated;
    if (frame.phase === 'finished') this.results();
    else if (done) {
      if (!this.finishedAt) { this.finishedAt = performance.now(); this.say(local.car.finished ? 'Chequered flag' : local.car.eliminated ? 'Knocked out' : 'You are out of the race', 'flag', 4); }
      else if (performance.now() - this.finishedAt > 5000) {
        if (local.race.isRace) local.race.finishNow();
        else if (local.car.eliminated) {
          // Run the remaining segments a slice at a time so the page stays responsive.
          for (let i = 0; i < 900 && local.race.phase !== 'finished'; i++) local.race.step();
          local.race.drainEvents();
          this.el.banner.innerHTML = '<div class="flag">COMPLETING QUALIFYING…</div>';
          if (local.race.phase !== 'finished') return;
        }
        this.results();
      }
    }
  }
  private results() {
    const local = this.session as LocalSession, race = local.race;
    this.resultsShown = true; this.paused = true;
    const rows = race.results();
    this.panel(h('h2', {}, race.isRace ? 'Classification' : race.cfg.session === 'qualifying' ? 'Qualifying results' : 'Session times'),
      h('table', {}, h('tbody', {}, rows.map((x) => h('tr', { class: x.human ? 'me' : '' }, h('td', {}, String(x.position)), h('td', {}, h('i', { style: `background:${x.team.primary}` }), x.driver.name), h('td', { class: 'wide' }, x.team.name),
        h('td', {}, x.status === 'DNF' ? 'DNF' : race.isRace ? (x.position === 1 ? formatTime(x.time) : `+${Math.max(0, x.gap).toFixed(3)}`) : formatTime(x.best)),
        h('td', {}, x.penalty ? `+${x.penalty}s` : ''))))),
      h('div', { class: 'actions' }, button('Continue', () => this.opts.onQuit(true), 'primary'),
        ...(local.replay.length > 20 ? [button('Replay', () => this.startReplay())] : []),
        button('Telemetry', () => this.telemetry(() => this.results()))));
  }

  private startReplay() {
    const local = this.session as LocalSession;
    this.close(); this.resultsShown = true;
    this.replay = { index: Math.max(0, local.replay.length - 20 * 30), playing: true, rate: 1, focus: local.me };
    const slider = h('input', { type: 'range', min: 0, max: local.replay.length - 1, 'aria-label': 'Replay position', oninput: () => (this.replay!.index = +slider.value) });
    const bar = h('div', { class: 'replaybar' }, button('Play / pause', () => (this.replay!.playing = !this.replay!.playing)), slider,
      button('Speed', () => (this.replay!.rate = this.replay!.rate === 1 ? 4 : this.replay!.rate === 4 ? 0.25 : 1)),
      button('Next car', () => (this.replay!.focus = (this.replay!.focus + 1) % local.race.cars.length)),
      button('Camera', () => this.action('camera')), button('Close', () => this.endReplay(), 'primary'));
    bar.id = 'replaybar';
    this.camera = 4;
    this.root.append(bar);
  }
  private endReplay() {
    this.replay = null; this.camera = 0; this.camYaw = null;
    this.root.querySelector('#replaybar')?.remove();
    const local = this.session as LocalSession;
    if (local.race.phase === 'finished' || local.car.finished) this.results();
    else { this.resultsShown = false; this.togglePause(); }
  }
  private replayFrame(dt: number): Frame {
    const local = this.session as LocalSession, rp = this.replay!, S = LocalSession.STRIDE, base = local.frame();
    if (rp.playing) rp.index = Math.min(local.replay.length - 1, rp.index + dt * 20 * rp.rate);
    const slider = this.root.querySelector<HTMLInputElement>('#replaybar input');
    if (slider && rp.playing) slider.value = String(Math.floor(rp.index));
    const i0 = Math.floor(rp.index), i1 = Math.min(local.replay.length - 1, i0 + 1), t = rp.index - i0, a = local.replay[i0], b = local.replay[i1];
    base.cars = base.cars.map((c, i) => {
      const o = i * S, get = (k: number) => lerp(a[o + k], b[o + k], t);
      const q = [get(3), get(4), get(5), get(6)] as Quat, l = Math.hypot(...q) || 1;
      return { ...c, pos: [get(0), get(1), get(2)], q: q.map((x) => x / l) as Quat, speed: get(7), steer: get(8), gear: a[o + 9], rpm: get(10), active: a[o + 11] > 0.5 };
    });
    base.phase = 'running'; base.control = 'green';
    return base;
  }
}
