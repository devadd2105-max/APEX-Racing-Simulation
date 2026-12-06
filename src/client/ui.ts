import { h, button, select } from './dom.ts';
import { Renderer, lookAt, multiply, perspective, transform, rotY, rotX, identity, Builder } from './gl.ts';
import { buildCarModel, type CarModel } from './models.ts';
import { Game } from './game.ts';
import { LocalSession, NetSession } from './session.ts';
import { Controls } from './input.ts';
import { Audio } from './audio.ts';
import { load, save, setupFor, PRESETS, defaultSettings, type Preset, type SaveData, parseSave } from './store.ts';
import { TEAMS, allEntrants, teamById } from '../sim/teams.ts';
import { TRACKS, Track, getTrack, registerTrack, type TrackDef } from '../sim/tracks.ts';
import { SETUP_LIMITS, buildCar, defaultSetup, type Setup } from '../sim/car.ts';
import { defaultEntries, formatTime, type EntryConfig, type RaceConfig, type SessionType } from '../sim/race.ts';
import type { WeatherMode } from '../sim/weather.ts';
import type { Difficulty } from '../sim/ai.ts';
import * as career from '../career/career.ts';
import type { LobbyPlayer, RoomSettings, ServerMessage } from '../net/protocol.ts';

type Screen = 'home' | 'race' | 'career' | 'multiplayer' | 'garage' | 'settings' | 'editor';
const WEATHER: [string, string][] = [['dry', 'Dry'], ['forecast', 'Follow forecast'], ['changeable', 'Changeable'], ['wet', 'Wet']];
const DIFFICULTIES: [string, string][] = [['rookie', 'Rookie'], ['amateur', 'Amateur'], ['pro', 'Professional'], ['elite', 'Elite']];
const money = (v: number) => `$${v.toFixed(1)}M`;

export class App {
  private data: SaveData = load();
  private renderer: Renderer; private controls: Controls; private audio = new Audio();
  private root: HTMLElement; private game: Game | null = null; private screen: Screen = 'home'; private raf = 0;
  private showroom = new Map<string, CarModel>(); private floor;
  private pick = { track: 'harbour', session: 'race' as SessionType | 'weekend', laps: 5, weather: 'forecast' as WeatherMode, driver: 'VEN', field: 22, damage: true, failures: true };
  private garage = { team: 'MNZ', track: 'harbour' };
  private net: { ws: WebSocket; code: string; token: string; you: string; players: LobbyPlayer[]; settings: RoomSettings; session: NetSession | null; error: string } | null = null;
  private notice = '';

  constructor(canvas: HTMLCanvasElement, root: HTMLElement) {
    this.root = root;
    this.renderer = new Renderer(canvas);
    this.controls = new Controls(this.data.settings);
    this.audio.volume = this.data.settings.volume; this.audio.voice = this.data.settings.voice;
    const b = new Builder();
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2, c = ((i + 1) / 40) * Math.PI * 2;
      b.tri([0, -0.31, 0], [Math.sin(a) * 4, -0.31, Math.cos(a) * 4], [Math.sin(c) * 4, -0.31, Math.cos(c) * 4], i % 2 ? [0.12, 0.125, 0.14] : [0.14, 0.145, 0.16]);
    }
    this.floor = this.renderer.mesh(b);
    if (this.data.custom) { try { registerTrack(this.data.custom); } catch { this.data.custom = null; } }
    if (this.data.career) this.garage.team = this.data.career.teamId;
    this.show('home');
    this.spin(0);
  }
  private persist() { save(this.data); }

  /** Turntable behind the menus. */
  private spin = (now: number) => {
    this.raf = requestAnimationFrame(this.spin);
    if (this.game) return;
    const r = this.renderer, team = teamById(this.garage.team);
    let m = this.showroom.get(team.id);
    if (!m) this.showroom.set(team.id, (m = buildCarModel(r, team, 0)));
    const aspect = r.canvas.clientWidth / Math.max(1, r.canvas.clientHeight), a = now / 7000;
    const wide = aspect > 1.1;
    const eye: [number, number, number] = [Math.sin(a) * 7.6, 2.4, Math.cos(a) * 7.6];
    // Look to the left of the car so that it sits on the right, clear of the menu panel.
    const shift = wide ? 2.0 : 0;
    const vp = multiply(perspective(wide ? 0.66 : 1.0, aspect, 0.1, 200), lookAt(eye, [-Math.cos(a) * shift, wide ? 0 : -0.9, Math.sin(a) * shift], [0, 1, 0]));
    r.scale = this.data.settings.quality;
    r.begin(vp, eye, [0.063, 0.067, 0.078], 120, 1.05);
    r.draw(this.floor, identity());
    r.draw(m.body, identity(), { gloss: 0.7 });
    r.draw(m.frontWing, identity(), { gloss: 0.5 });
    r.draw(m.rearFlap, transform([0, 0.66, -2.1], rotX(-0.5)), { gloss: 0.5 });
    for (let w = 0; w < 4; w++) r.draw(m.wheels[(w < 2 ? 'f' : 'r') + 'S'], transform([w % 2 ? -0.82 : 0.82, 0.06, w < 2 ? 1.836 : -1.564], rotY(0)));
  };

  show(screen: Screen) {
    this.screen = screen;
    const nav = (['home', 'race', 'career', 'multiplayer', 'garage', 'settings'] as Screen[]).map((s) => button(s, () => this.show(s), s === screen ? 'on' : ''));
    const body = h('main', { class: `screen ${screen}` });
    this.root.replaceChildren(h('header', {}, h('div', { class: 'brand' }, 'APEX', h('span', {}, 'GRAND PRIX')), h('nav', {}, nav)), body);
    if (this.notice) { body.append(h('div', { class: 'notice', role: 'status' }, this.notice)); this.notice = ''; }
    ({ home: this.home, race: this.raceSetup, career: this.careerScreen, multiplayer: this.multiplayer, garage: this.garageScreen, settings: this.settingsScreen, editor: this.editor }[screen]).call(this, body);
  }

  private card(title: string, ...children: (Node | string | false)[]) { return h('section', { class: 'card' }, h('h2', {}, title), ...children); }
  private drivers(): [string, string][] { return allEntrants().map((e) => [e.driver.id, `${e.driver.name} · ${e.team.name}`]); }

  private home(body: HTMLElement) {
    const c = this.data.career;
    body.append(this.card('Welcome',
      h('p', {}, '11 constructors, 22 drivers, 10 original circuits. Pick a way to race.'),
      h('div', { class: 'stack' },
        button('Quick race', () => { Object.assign(this.pick, { session: 'race', laps: 3, track: 'velocita' }); this.startEvent(); }, 'primary'),
        button('Time trial', () => { this.pick.session = 'timetrial'; this.show('race'); }),
        button('Race weekend', () => { this.pick.session = 'weekend'; this.show('race'); }),
        button(c ? 'Continue career' : 'Start a career', () => this.show('career')),
        button('Race online or with friends', () => this.show('multiplayer')),
        button('Circuit editor', () => this.show('editor'))),
      h('p', { class: 'hint' }, 'Keyboard: arrows to drive, C camera, B box, Esc pause. Gamepads and touch screens work too.')));
  }

  private raceSetup(body: HTMLElement) {
    const p = this.pick;
    const track = TRACKS.find((t) => t.id === p.track) ?? TRACKS[0];
    p.track = track.id;
    const lengthKm = (getTrack(track.id).length / 1000).toFixed(2);
    body.append(this.card('Event',
      select([['race', 'Grand Prix'], ['sprint', 'Sprint'], ['weekend', 'Weekend: qualifying then race'], ['qualifying', 'Qualifying (Q1–Q3)'], ['practice', 'Practice'], ['timetrial', 'Time trial']], p.session, (v) => { p.session = v as SessionType; this.show('race'); }, 'Session'),
      select(TRACKS.map((t) => [t.id, t.name]), p.track, (v) => { p.track = v; this.show('race'); }, 'Circuit'),
      h('p', { class: 'hint' }, `${track.country} · ${lengthKm} km · ${track.character}. Rain chance ${Math.round(track.rainChance * 100)}%.`),
      select(this.drivers(), p.driver, (v) => { p.driver = v; this.garage.team = allEntrants().find((e) => e.driver.id === v)!.team.id; }, 'Driver'),
      select([['3', '3 laps'], ['5', '5 laps'], ['10', '10 laps'], ['20', '20 laps'], [String(track.laps), `Full distance (${track.laps})`]], String(p.laps), (v) => (p.laps = +v), 'Race length'),
      select(WEATHER, p.weather, (v) => (p.weather = v as WeatherMode), 'Weather'),
      select(DIFFICULTIES, this.data.settings.difficulty, (v) => { this.data.settings.difficulty = v as Difficulty; this.persist(); }, 'Opponent strength'),
      select([['22', 'Full grid (22)'], ['12', '12 cars'], ['6', '6 cars'], ['2', 'Head to head']], String(p.field), (v) => (p.field = +v), 'Field size'),
      select([['1', 'On'], ['0', 'Off']], p.damage ? '1' : '0', (v) => (p.damage = v === '1'), 'Damage'),
      select([['1', 'On'], ['0', 'Off']], p.failures ? '1' : '0', (v) => (p.failures = v === '1'), 'Mechanical failures'),
      h('div', { class: 'actions' }, button('Go to the grid', () => this.startEvent(), 'primary'), button('Adjust setup', () => { this.garage = { team: allEntrants().find((e) => e.driver.id === p.driver)!.team.id, track: p.track }; this.show('garage'); }))));
    const record = this.data.records[p.track];
    if (record) body.append(this.card('Your lap record', h('p', { class: 'big' }, formatTime(record))));
  }

  private config(session: SessionType, entries: EntryConfig[]): RaceConfig {
    const p = this.pick;
    return { trackId: p.track, session, laps: session === 'sprint' ? Math.max(2, Math.ceil(p.laps / 2)) : p.laps, seed: (Math.random() * 2 ** 31) | 0, difficulty: this.data.settings.difficulty, weather: p.weather,
      damage: p.damage && session !== 'timetrial', penalties: true, failures: p.failures && session !== 'timetrial', entries };
  }
  private withPlayer(entries: EntryConfig[]) {
    return entries.map((e) => (e.human ? { ...e, setup: setupFor(this.data, this.pick.track), assists: this.data.settings.assists } : e));
  }
  private startEvent() {
    const p = this.pick;
    const entries = this.withPlayer(defaultEntries(p.session === 'timetrial' ? 1 : p.field, p.driver));
    if (p.session === 'weekend') this.weekend(entries, 'race', () => this.show('race'));
    else this.drive(this.config(p.session, entries), () => this.show('race'));
  }
  /** Qualifying decides the grid for the race that follows. */
  private weekend(entries: EntryConfig[], raceType: SessionType, done: (s: LocalSession | null) => void) {
    this.drive(this.config('qualifying', entries), (quali) => {
      if (!quali) return done(null);
      const order = quali.race.results().map((r) => entries[r.index]);
      this.drive(this.config(raceType, order), done);
    });
  }

  private drive(cfg: RaceConfig, done: (s: LocalSession | null) => void) {
    const session = new LocalSession(cfg, this.data.settings);
    {
      this.game?.stop();
      this.root.replaceChildren();
      this.game = new Game(this.renderer, session, this.controls, this.audio, this.data.settings, this.root, {
        onRestart: () => { this.keepRecord(session, cfg.trackId); this.game?.stop(); this.game = null; this.drive(cfg, done); },
        onQuit: (finished) => {
          this.keepRecord(session, cfg.trackId);
          this.game?.stop(); this.game = null;
          done(finished ? session : null);
        },
      });
      if (cfg.session === 'timetrial') this.game.say('Set a clean lap to create your ghost car.', 'radio', 6);
      else if (cfg.session === 'qualifying') this.game.say('Three timed segments. Your first line crossing starts the clock.', 'radio', 6);
    }
  }

  private keepRecord(session: LocalSession, track: string) {
    const best = session.car.bestLap;
    if (Number.isFinite(best) && (!this.data.records[track] || best < this.data.records[track])) this.data.records[track] = best;
    this.persist();
  }

  private careerScreen(body: HTMLElement) {
    const c = this.data.career;
    if (!c) {
      const form = { mode: 'full' as career.CareerMode, team: 'WYM', driver: '' };
      const driverBox = h('div');
      const drawDrivers = () => {
        const t = teamById(form.team);
        form.driver = t.drivers[0].id;
        driverBox.replaceChildren(select(t.drivers.map((d) => [d.id, d.name]), form.driver, (v) => (form.driver = v), 'Seat'));
      };
      drawDrivers();
      body.append(this.card('New career',
        select([['championship', 'Championship: just race the season'], ['driver', 'Driver career: earn better drives'], ['team', 'Team principal: manage, results are simulated'], ['full', 'Full career: drive and manage']], form.mode, (v) => (form.mode = v as career.CareerMode), 'Career type'),
        select(TEAMS.map((t) => [t.id, `${t.name}: ${t.character}`]), form.team, (v) => { form.team = v; this.garage.team = v; drawDrivers(); }, 'Team'),
        driverBox,
        h('div', { class: 'actions' }, button('Sign the contract', () => { this.data.career = career.newCareer(form.mode, form.team, form.driver, (Math.random() * 1e9) | 0); this.persist(); this.show('career'); }, 'primary'))));
      return;
    }
    const team = teamById(c.teamId), manage = career.managesTeam(c), me = career.careerDriver(c);
    const act = (fn: () => string | null) => () => { const err = fn(); if (err) this.notice = err; this.persist(); this.show('career'); };
    const drivers = career.driverStandings(c), teams = career.teamStandings(c);
    const table = (rows: [string, string, number, boolean][]) => h('table', {}, h('tbody', {}, rows.map(([name, colour, pts, mine], i) => h('tr', { class: mine ? 'me' : '' }, h('td', {}, String(i + 1)), h('td', {}, h('i', { style: `background:${colour}` }), name), h('td', {}, String(pts))))));

    const next = h('div');
    if (c.seasonOver) {
      next.append(h('p', {}, `Season ${c.season} complete. Champion: ${c.history.at(-1)!.champion}. You finished P${c.history.at(-1)!.yourPosition}.`),
        ...c.offers.filter((o) => o.teamId !== c.teamId).map((o) => button(`Sign for ${teamById(o.teamId).name} (${money(o.salary)})`, () => { career.startNextSeason(c, o.teamId); this.persist(); this.show('career'); })),
        button(`Start ${c.season + 1} with ${team.name}`, () => { career.startNextSeason(c); this.persist(); this.show('career'); }, 'primary'));
    } else {
      const trackId = c.calendar[c.round], track = getTrack(trackId).def, sprint = career.isSprintRound(c) && !c.sprintDone;
      const rows = (s: LocalSession): career.ResultRow[] => s.race.results().map((r) => ({ driver: r.driver.id, team: r.team.id, position: r.position, status: r.status === 'DNF' ? 'DNF' : 'OK', best: r.best }));
      const entries = () => {
        Object.assign(this.pick, { track: trackId, weather: 'forecast', driver: c.driverId });
        return this.withPlayer(career.careerEntries(c));
      };
      const finish = (s: LocalSession | null) => {
        if (s) {
          if (sprint) { career.awardPoints(c, rows(s), true); c.sprintDone = true; this.notice = 'Sprint points awarded.'; }
          else career.applyRound(c, rows(s));
          this.persist();
        } else this.notice = 'Session abandoned: nothing was recorded.';
        this.show('career');
      };
      next.append(h('p', { class: 'big' }, `Round ${c.round + 1}/${c.calendar.length}: ${track.name}`), h('p', { class: 'hint' }, `${track.character}.${sprint ? ' Sprint weekend: the sprint runs first.' : ''}`));
      if (c.mode !== 'team') {
        next.append(select([['3', '3 laps'], ['5', '5 laps'], ['10', '10 laps'], [String(track.laps), `Full (${track.laps})`]], String(this.pick.laps), (v) => (this.pick.laps = +v), 'Race length'),
          h('div', { class: 'actions' },
            button(sprint ? 'Qualify and drive the sprint' : 'Qualify and race', () => this.weekend(entries(), sprint ? 'sprint' : 'race', finish), 'primary'),
            button(sprint ? 'Drive sprint, back of grid' : 'Race from the back', () => { const e = entries(); this.drive(this.config(sprint ? 'sprint' : 'race', e), finish); })));
      }
      next.append(h('div', { class: 'actions' }, button('Simulate this weekend', () => {
        if (career.isSprintRound(c) && !c.sprintDone) career.awardPoints(c, career.simulateResult({ ...c, seed: c.seed + 7 }), true);
        career.applyRound(c, career.simulateResult(c)); this.persist(); this.show('career');
      }, c.mode === 'team' ? 'primary' : '')));
    }

    body.append(this.card(`${c.season} · ${team.name}`,
      h('p', {}, manage ? `${c.mode === 'team' ? 'Team principal' : 'Driver and team principal'} · ${me.name}` : me.name),
      h('div', { class: 'stats' }, ...(manage
        ? [h('div', {}, h('small', {}, 'Money'), h('b', {}, money(c.money))), h('div', {}, h('small', {}, 'Cost cap used'), h('b', {}, `${money(c.capSpend)} / ${money(career.COST_CAP)}`))]
        : [h('div', {}, h('small', {}, 'Earnings'), h('b', {}, money(c.money)))]),
        h('div', {}, h('small', {}, 'Reputation'), h('b', {}, String(Math.round(c.reputation))))),
      next));

    if (manage && !c.seasonOver) {
      const parts = Object.entries(career.PARTS) as [career.PartId, (typeof career.PARTS)[career.PartId]][];
      const choice = { part: parts[0][0], size: 'minor' as career.ProjectSize };
      body.append(this.card('Research and development',
        select(parts.map(([id, p]) => [id, `${p.name}: ${p.blurb}`]), choice.part, (v) => (choice.part = v as career.PartId), 'Part'),
        select(Object.entries(career.PROJECT_SIZES).map(([k, s]) => [k, `${k}: ${money(s.cost)}, ${s.rounds} round(s), ${Math.round(s.risk * 100)}% base risk`]), choice.size, (v) => (choice.size = v as career.ProjectSize), 'Scale'),
        button('Order project', act(() => career.startProject(c, choice.part, choice.size))),
        c.projects.length ? h('ul', {}, c.projects.map((p) => h('li', {}, `${career.PARTS[p.part].name} (${p.size}): ${p.roundsLeft} round(s) left, ${Math.round(career.successChance(c, p) * 100)}% chance of success`))) : h('p', { class: 'hint' }, 'No projects running.'),
        h('p', { class: 'hint' }, (() => { const car = buildCar(team, defaultSetup(), c.upgrades[c.teamId]), base = buildCar(team); const pct = (a: number, b: number) => `${a >= b ? '+' : ''}${((a / b - 1) * 100).toFixed(1)}%`; return `Car versus season start: downforce ${pct(car.cla, base.cla)}, drag ${pct(car.cda, base.cda)}, power ${pct(car.icePower, base.icePower)}, grip ${pct(car.mu, base.mu)}, weight ${(car.mass - base.mass).toFixed(1)} kg.`; })())),
        this.card('Facilities and staff',
          h('div', { class: 'stack' }, ...(Object.keys(career.FACILITY_NAMES) as career.Facility[]).map((f) => button(`${career.FACILITY_NAMES[f]} · level ${c.facilities[f]}/5${c.facilities[f] < 5 ? ` · upgrade ${money(career.facilityCost(c.facilities[f]))}` : ''}`, act(() => career.upgradeFacility(c, f)))),
            ...(Object.keys(career.STAFF_NAMES) as career.StaffRole[]).map((r) => button(`${career.STAFF_NAMES[r]} · rating ${c.staff[r]}/5${c.staff[r] < 5 ? ` · hire better ${money(career.staffCost(c.staff[r]))}` : ''}`, act(() => career.hireStaff(c, r))))),
          h('p', { class: 'hint' }, 'Technical director: project success. Aero chief: upgrade size. Strategist: cleaner pit stops. Race engineer: tyre life. Better staff cost more to run.')));
    }
    body.append(this.card('Drivers', table(drivers.map((d) => [d.driver.name, d.team.primary, d.points, d.driver.id === c.driverId]))),
      this.card('Constructors', table(teams.map((t) => [t.team.name, t.team.primary, t.points, t.team.id === c.teamId]))),
      this.card('News', h('ul', {}, c.news.slice(0, 8).map((n) => h('li', {}, n)))),
      this.card('Manage save', button('Abandon this career', () => { if (confirm('Delete this career? This cannot be undone.')) { this.data.career = null; this.persist(); this.show('career'); } })));
  }

  private garageScreen(body: HTMLElement) {
    const g = this.garage, team = teamById(g.team), setup: Setup = setupFor(this.data, g.track);
    const bar = (name: string, v: number) => h('div', { class: 'perf' }, h('span', {}, name), h('i', {}, h('b', { style: `width:${Math.max(5, Math.min(100, v))}%;background:${team.primary === '#FFFFFF' ? team.secondary : team.primary}` })));
    const p = team.perf;
    body.append(this.card('Constructor',
      select(TEAMS.map((t) => [t.id, t.name]), g.team, (v) => { g.team = v; this.show('garage'); }, 'Team'),
      h('p', {}, team.character),
      h('p', { class: 'hint' }, `Approach: ${team.strategy}. Develops: ${team.development}. Budget ${money(team.budget)}.`),
      bar('Power', 50 + (p.power - 1) * 1800), bar('Downforce', 50 + (p.aero - 1) * 1400), bar('Low drag', 50 - (p.drag - 1) * 1400), bar('Mechanical grip', 50 + (p.mechanical - 1) * 2200), bar('Tyre care', 50 + (p.tyreCare - 1) * 1600), bar('Reliability', (p.reliability - 0.9) * 1100), bar('Pit crew', (p.pitCrew - 0.82) * 600),
      ...team.drivers.map((d) => h('div', { class: 'driver' }, h('b', {}, `#${d.number} ${d.name}`), h('small', {}, Object.entries(d.ratings).map(([k, v]) => `${k} ${v}`).join(' · '))))));
    body.append(this.card('Setup',
      select(TRACKS.map((t) => [t.id, t.name]), g.track, (v) => { g.track = v; this.show('garage'); }, 'Circuit'),
      ...(Object.keys(SETUP_LIMITS) as (keyof Setup)[]).map((k) => {
        const [min, max, step, label] = SETUP_LIMITS[k], out = h('output', {}, String(setup[k]));
        const slider = h('input', { type: 'range', min, max, step, value: setup[k], 'aria-label': label, oninput: () => { setup[k] = +slider.value; out.textContent = slider.value; this.data.setups[g.track] = setup; this.persist(); } });
        slider.value = String(setup[k]);
        return h('label', { class: 'slider' }, h('span', {}, label), slider, out);
      }),
      button('Reset to baseline', () => { delete this.data.setups[g.track]; this.persist(); this.show('garage'); }),
      h('p', { class: 'hint' }, 'More wing: more grip, less top speed. Stiffer front bar: more understeer. Low ride height gains downforce until the floor stalls.')));
  }

  private settingsScreen(body: HTMLElement) {
    const s = this.data.settings;
    const toggle = (label: string, value: boolean, set: (v: boolean) => void) => select([['1', 'On'], ['0', 'Off']], value ? '1' : '0', (v) => { set(v === '1'); this.persist(); }, label);
    const range = (label: string, value: number, min: number, max: number, set: (v: number) => void) => { const i = h('input', { type: 'range', min, max, step: 0.05, 'aria-label': label, oninput: () => { set(+i.value); this.persist(); } }); i.value = String(value); return h('label', { class: 'slider' }, h('span', {}, label), i); };
    body.append(this.card('Driving',
      select([['casual', 'Casual'], ['advanced', 'Advanced'], ['professional', 'Professional']], s.preset, (v) => { s.preset = v as Preset; Object.assign(s, structuredClone(PRESETS[s.preset])); this.persist(); this.show('settings'); }, 'Preset'),
      toggle('Anti-lock brakes', s.assists.abs, (v) => (s.assists.abs = v)), toggle('Traction control', s.assists.tc, (v) => (s.assists.tc = v)),
      toggle('Steering assist', s.assists.steering, (v) => (s.assists.steering = v)), toggle('Automatic gears', s.assists.autoGears, (v) => (s.assists.autoGears = v)),
      toggle('Automatic straight mode', s.autoAero, (v) => (s.autoAero = v)), toggle('Braking assist', s.brakeAssist, (v) => (s.brakeAssist = v)), toggle('Racing line', s.racingLine, (v) => (s.racingLine = v))));
    body.append(this.card('Sound and display',
      range('Volume', s.volume, 0, 1, (v) => (this.audio.volume = s.volume = v)), toggle('Spoken engineer (on-device voice)', s.voice, (v) => (this.audio.voice = s.voice = v)),
      range('Interface size', s.hudScale, 0.7, 1.5, (v) => (s.hudScale = v)), range('Render resolution', s.quality, 0.4, 1, (v) => (s.quality = v)),
      toggle('Reduce camera motion', s.reducedShake, (v) => (s.reducedShake = v))));
    body.append(this.card('Keyboard',
      h('div', { class: 'keys' }, Object.entries(s.keys).map(([action, code]) => {
        const b = button(`${action}: ${code.replace(/^(Key|Arrow)/, '')}`, () => { b.textContent = `${action}: press a key…`; this.controls.capture = (c) => {
          // A key can only do one thing: whatever used it takes this action's old key.
          const other = Object.keys(s.keys).find((a) => a !== action && s.keys[a] === c);
          if (other) s.keys[other] = s.keys[action];
          s.keys[action] = c; this.persist(); this.show('settings');
        }; });
        return b;
      })),
      h('h3', {}, 'Gamepad'),
      ...(['steerAxis', 'throttle', 'brake'] as const).map((k) => select(Array.from({ length: k === 'steerAxis' ? 6 : 17 }, (_, i) => [String(i), `${k === 'steerAxis' ? 'Axis' : 'Button'} ${i}`] as [string, string]), String(s.pad[k]), (v) => { s.pad[k] = +v; this.persist(); }, k === 'steerAxis' ? 'Steering' : k === 'throttle' ? 'Throttle' : 'Brake')),
      range('Stick dead zone', s.pad.deadzone, 0, 0.35, (v) => (s.pad.deadzone = v)),
      button('Restore default settings', () => { Object.assign(s, defaultSettings()); this.persist(); this.show('settings'); })));
    const area = h('textarea', { rows: 4, 'aria-label': 'Save data', placeholder: 'Exported save appears here. Paste one to import.' });
    body.append(this.card('Save data', h('p', { class: 'hint' }, 'Progress is stored in this browser only. Export it to keep a copy.'), area,
      h('div', { class: 'actions' }, button('Export', () => (area.value = JSON.stringify(this.data))), button('Import', () => {
        try {
          const parsed = JSON.parse(area.value);
          if (!parsed.settings) throw new Error('not a save');
          save(parseSave(parsed));
          location.reload();
        } catch { area.value = 'That is not a valid save file.'; }
      }))));
  }

  /** Click to place corners; the same pipeline as the built-in circuits turns them into a track. */
  private editor(body: HTMLElement) {
    const W = 600, H = 450, M = 3;
    const toPx = ([x, z]: [number, number, number?]): [number, number] => [W / 2 - x / M, H / 2 - z / M];
    const def: TrackDef = this.data.custom ? structuredClone(this.data.custom) : { id: 'custom', name: 'My circuit', country: 'Custom', width: 13, laps: 20, rainChance: 0.2, temp: 24, character: 'Built in the editor',
      points: [[300, -250], [0, -300], [-420, -230], [-500, 80], [-250, 270], [80, 150], [420, 280], [560, 20]] };
    const canvas = h('canvas', { width: W, height: H, class: 'editor', 'aria-label': 'Circuit editor' }), status = h('p', { class: 'hint', role: 'status' });
    let drag = -1;
    const validate = (): string | null => {
      if (def.points.length < 6) return 'Add at least six points.';
      let t;
      try { t = new Track(def); } catch { return 'That shape cannot be built.'; }
      if (t.length < 1500) return 'Too short: spread the points out.';
      if (t.nodes.some((n) => !Number.isFinite(n.x + n.curv) || Math.abs(n.curv) > 1 / 14)) return 'A corner is too tight. Move its points apart.';
      for (let i = 0; i < t.n; i += 3) for (let j = i + 40; j < t.n; j += 3) {
        if (t.n - j + i >= 40 && Math.hypot(t.nodes[i].x - t.nodes[j].x, t.nodes[i].z - t.nodes[j].z) < def.width + 6) return 'The circuit crosses or touches itself.';
      }
      status.textContent = `Valid: ${(t.length / 1000).toFixed(2)} km, ${t.corners.length} corner(s). The start line is at point 1.`;
      return null;
    };
    const draw = () => {
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#101114'; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#92969E'; g.lineWidth = 8; g.beginPath();
      def.points.forEach((p, i) => (i ? g.lineTo(...toPx(p)) : g.moveTo(...toPx(p)))); g.closePath(); g.stroke();
      def.points.forEach((p, i) => { const [x, y] = toPx(p); g.fillStyle = i === 0 ? '#E53935' : '#F1F1EF'; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); });
      const error = validate();
      if (error) status.textContent = error;
    };
    const at = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height]; };
    canvas.addEventListener('pointerdown', (e) => {
      const [x, y] = at(e);
      drag = def.points.findIndex((p) => Math.hypot(toPx(p)[0] - x, toPx(p)[1] - y) < 12);
      if (drag < 0) {
        // Insert into the nearest edge so the loop stays in order.
        const mid = (i: number) => { const a = toPx(def.points[i]), b = toPx(def.points[(i + 1) % def.points.length]); return Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y); };
        let best = 0;
        def.points.forEach((_, i) => { if (mid(i) < mid(best)) best = i; });
        def.points.splice(best + 1, 0, [(W / 2 - x) * M, (H / 2 - y) * M]);
        drag = best + 1;
      }
      canvas.setPointerCapture(e.pointerId); draw();
    });
    canvas.addEventListener('pointermove', (e) => { if (drag < 0) return; const [x, y] = at(e); def.points[drag] = [(W / 2 - x) * M, (H / 2 - y) * M]; draw(); });
    canvas.addEventListener('pointerup', () => (drag = -1));
    canvas.addEventListener('dblclick', (e) => { const [x, y] = at(e as unknown as PointerEvent); const i = def.points.findIndex((p) => Math.hypot(toPx(p)[0] - x, toPx(p)[1] - y) < 12); if (i >= 0 && def.points.length > 6) def.points.splice(i, 1); draw(); });
    body.append(this.card('Circuit editor', h('p', { class: 'hint' }, 'Drag points to move them, click empty space to add one, double-click a point to remove it.'), canvas, status,
      select([['11', 'Narrow'], ['13', 'Standard'], ['15', 'Wide']], String(def.width), (v) => { def.width = +v; draw(); }, 'Width'),
      h('div', { class: 'actions' }, button('Save and drive', () => {
        const error = validate();
        if (error) { status.textContent = error; return; }
        registerTrack(def); this.data.custom = def; this.persist();
        Object.assign(this.pick, { track: 'custom', session: 'timetrial' }); this.show('race');
      }, 'primary'))));
    draw();
  }

  private connect(first: object) {
    this.net?.ws.close();
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    const net = (this.net = { ws, code: '', token: '', you: '', players: [] as LobbyPlayer[], settings: { trackId: 'velocita', laps: 3, weather: 'dry', aiFill: true, damage: true } as RoomSettings, session: null as NetSession | null, error: '' });
    const refresh = () => { if (!this.game && this.screen === 'multiplayer') this.show('multiplayer'); };
    const send = (m: object) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    ws.onopen = () => send(first);
    ws.onerror = () => { net.error = 'Could not reach the game server. Online play needs the game to be served by "npm start".'; };
    ws.onclose = () => {
      if (this.net !== net) return;
      if (this.game) { this.game.stop(); this.game = null; this.show('multiplayer'); }
      net.error ||= 'Disconnected from the server.';
      refresh();
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') { net.session?.receive(e.data); return; }
      const m = JSON.parse(e.data) as ServerMessage;
      if (m.t === 'joined') { Object.assign(net, { code: m.code, token: m.token, you: m.you, error: '' }); send({ t: 'assists', assists: this.data.settings.assists }); try { sessionStorage.setItem('apexgp.seat', JSON.stringify({ code: m.code, token: m.token })); } catch { /* reconnect unavailable */ } }
      else if (m.t === 'lobby') { net.players = m.players; net.settings = m.settings; net.code = m.code; refresh(); }
      else if (m.t === 'error') { net.error = m.message; refresh(); }
      else if (m.t === 'begin') {
        net.session = new NetSession(m.settings.trackId, m.grid, m.yourIndex, m.settings.laps, this.data.settings, send);
        this.garage.team = allEntrants().find((x) => x.driver.id === m.grid[m.yourIndex])!.team.id;
        this.game?.stop();
        this.root.replaceChildren();
        this.game = new Game(this.renderer, net.session, this.controls, this.audio, this.data.settings, this.root, { onQuit: () => { send({ t: 'leave' }); this.leaveRoom(); } });
      } else if (m.t === 'event') net.session?.events.push({ time: 0, type: m.type as 'flag', text: m.text, car: m.car });
      else if (m.t === 'results') {
        this.game?.stop(); this.game = null; net.session = null;
        this.notice = 'Result: ' + m.rows.slice(0, 5).map((r, i) => `${i + 1}. ${r.driver}`).join('  ') + (m.rows.filter((r) => r.human).length ? ' | Players: ' + m.rows.map((r, i) => (r.human ? `P${i + 1} ${r.driver}` : '')).filter(Boolean).join(', ') : '');
        this.show('multiplayer');
      }
    };
  }
  private leaveRoom() {
    const net = this.net;
    this.net = null; net?.ws.close();
    try { sessionStorage.removeItem('apexgp.seat'); } catch { /* ignore */ }
    this.game?.stop(); this.game = null;
    this.show('multiplayer');
  }

  private multiplayer(body: HTMLElement) {
    const net = this.net;
    const send = (m: object) => net?.ws.send(JSON.stringify(m));
    if (!net || net.ws.readyState > 1 || !net.code) {
      const name = h('input', { type: 'text', maxlength: 16, value: this.data.name, 'aria-label': 'Your name' });
      const code = h('input', { type: 'text', maxlength: 5, placeholder: 'CODE', 'aria-label': 'Room code', value: new URLSearchParams(location.search).get('room') ?? '' });
      const settings: RoomSettings = { trackId: 'velocita', laps: 3, weather: 'dry', aiFill: true, damage: true };
      const who = () => { this.data.name = name.value.trim() || 'Driver'; this.persist(); return this.data.name; };
      let seat: { code: string; token: string } | null = null;
      try { seat = JSON.parse(sessionStorage.getItem('apexgp.seat') ?? 'null'); } catch { /* ignore */ }
      body.append(this.card('Private room', ...(net?.error ? [h('p', { class: 'bad', role: 'alert' }, net.error)] : []),
        h('label', { class: 'field' }, h('span', {}, 'Name'), name),
        select(TRACKS.filter((t) => t.id !== 'custom').map((t) => [t.id, t.name]), settings.trackId, (v) => (settings.trackId = v), 'Circuit'),
        select([['2', '2 laps'], ['3', '3 laps'], ['5', '5 laps'], ['10', '10 laps']], '3', (v) => (settings.laps = +v), 'Laps'),
        select(WEATHER, 'dry', (v) => (settings.weather = v as WeatherMode), 'Weather'),
        select([['1', 'Fill the grid with computer drivers'], ['0', 'Players only']], '1', (v) => (settings.aiFill = v === '1'), 'Grid'),
        button('Create room', () => this.connect({ t: 'create', name: who(), settings }), 'primary')),
        this.card('Join a friend', h('label', { class: 'field' }, h('span', {}, 'Room code'), code),
          button('Join', () => this.connect({ t: 'join', name: who(), code: code.value.trim().toUpperCase() }), 'primary'),
          ...(seat ? [button(`Rejoin ${seat.code}`, () => this.connect({ t: 'resume', ...seat! }))] : []),
          h('p', { class: 'hint' }, 'Up to 8 players. Friends must open the same server address as you.')));
      return;
    }
    const mine = net.players.find((p) => p.driverId === net.you) ?? net.players[0];
    const amHost = !!mine?.host;
    const taken = new Set(net.players.map((p) => p.driverId));
    const link = `${location.origin}${location.pathname}?room=${net.code}`;
    body.append(this.card(`Room ${net.code}`, ...(net.error ? [h('p', { class: 'bad', role: 'alert' }, net.error)] : []),
      h('p', { class: 'hint' }, `Invite link: ${link}`),
      h('p', {}, `${getTrack(net.settings.trackId).def.name} · ${net.settings.laps} laps · ${net.settings.weather}`),
      h('ul', {}, net.players.map((p) => h('li', {}, `${p.name}${p.host ? ' (host)' : ''} · ${allEntrants().find((e) => e.driver.id === p.driverId)!.driver.name} · ${allEntrants().find((e) => e.driver.id === p.driverId)!.team.name} · ${p.connected ? (p.host || p.ready ? 'ready' : 'not ready') : 'disconnected'}`))),
      select(this.drivers().filter(([id]) => id === net.you || !taken.has(id)), net.you, (v) => { net.you = v; this.garage.team = allEntrants().find((e) => e.driver.id === v)!.team.id; send({ t: 'seat', driverId: v }); }, 'Your car'),
      h('div', { class: 'actions' }, amHost ? button('Start race', () => send({ t: 'start' }), 'primary') : button(mine?.ready ? 'Not ready' : 'Ready', () => send({ t: 'ready', value: !mine?.ready }), 'primary'), button('Leave', () => this.leaveRoom()))));
  }

  dispose() { cancelAnimationFrame(this.raf); }
}
