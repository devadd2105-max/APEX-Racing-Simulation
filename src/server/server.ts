import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accept, type Socket } from './ws.ts';
import { Race, defaultEntries, type EntryConfig } from '../sim/race.ts';
import { DT, allAssists, idleInput, type Assists } from '../sim/vehicle.ts';
import { allEntrants } from '../sim/teams.ts';
import { TRACKS } from '../sim/tracks.ts';
import { encodeSnapshot, sanitiseInput, type ClientMessage, type RoomSettings, type ServerMessage } from '../net/protocol.ts';

const MAX_PLAYERS = 8, MAX_ROOMS = 50, MAX_MESSAGES_PER_SECOND = 150;
interface Player { token: string; name: string; driverId: string; ready: boolean; socket: Socket | null; lost: number; car: number; seq: number; assists: Assists; }
interface Room { code: string; settings: RoomSettings; players: Player[]; race: Race | null; timer: NodeJS.Timeout | null; acc: number; last: number; idle: number; sentResults: boolean; }

const send = (s: Socket | null, m: ServerMessage) => s?.send(JSON.stringify(m));
const cleanName = (n: unknown) => String(n ?? '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16) || 'Driver';
function cleanSettings(s: Partial<RoomSettings> | undefined): RoomSettings {
  return {
    trackId: TRACKS.some((t) => t.id === s?.trackId) ? s!.trackId! : TRACKS[0].id,
    laps: Math.min(20, Math.max(1, Math.floor(Number(s?.laps) || 3))),
    weather: ['dry', 'changeable', 'wet', 'forecast'].includes(s?.weather as string) ? s!.weather! : 'dry',
    aiFill: s?.aiFill !== false, damage: s?.damage !== false,
  };
}

export function startServer(port: number, root: string, options: { reconnectMs?: number } = {}): Promise<{ server: Server; port: number; close: () => void }> {
  const rooms = new Map<string, Room>(), reconnectMs = options.reconnectMs ?? 60000;
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = createServer(async (req, res) => {
    let path: string;
    try { path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, ''); }
    catch { res.writeHead(400).end('Bad request'); return; }
    const file = join(root, path === '/' ? 'index.html' : path);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end('Not found'); }
  });

  const lobby = (r: Room) => {
    const m: ServerMessage = { t: 'lobby', code: r.code, settings: r.settings, racing: !!r.race,
      players: r.players.map((p, i) => ({ name: p.name, driverId: p.driverId, ready: p.ready, host: i === 0, connected: !!p.socket })) };
    r.players.forEach((p) => send(p.socket, m));
  };
  const freeDriver = (r: Room) => allEntrants().find((e) => !r.players.some((p) => p.driverId === e.driver.id))!.driver.id;
  const destroy = (r: Room) => { if (r.timer) clearInterval(r.timer); rooms.delete(r.code); };

  function begin(r: Room) {
    const all = allEntrants();
    const humans = r.players.map((p) => all.find((e) => e.driver.id === p.driverId)!);
    let entries: EntryConfig[] = r.settings.aiFill ? defaultEntries(22).map((e) => ({ team: e.team, driver: e.driver })) : [];
    entries = entries.filter((e) => !humans.some((h) => h.driver.id === e.driver.id));
    entries.push(...humans.map((h, i) => ({ team: h.team, driver: h.driver, human: true, assists: r.players[i].assists })));
    const seed = randomBytes(4).readUInt32BE(0);
    r.race = new Race({ trackId: r.settings.trackId, session: 'race', laps: r.settings.laps, seed, difficulty: 'pro', weather: r.settings.weather, damage: r.settings.damage, penalties: true, failures: false, entries });
    const grid = entries.map((e) => e.driver.id);
    r.players.forEach((p) => {
      p.car = grid.indexOf(p.driverId); p.seq = 0;
      send(p.socket, { t: 'begin', settings: r.settings, grid, humans: r.players.map((x) => x.driverId), yourIndex: p.car, seed });
    });
    r.acc = 0; r.last = performance.now(); r.idle = 0; r.sentResults = false;
    r.timer = setInterval(() => tick(r), 8);
  }
  function tick(r: Room) {
    const race = r.race!, now = performance.now();
    r.acc = Math.min(0.25, r.acc + (now - r.last) / 1000); r.last = now;
    for (const p of r.players) {
      if (!p.socket && p.lost && now - p.lost > reconnectMs) {
        p.lost = 0;
        const c = race.cars[p.car];
        if (c && !c.finished && !c.retired) { c.retired = 'disconnected'; c.retiredAt = race.time; }
      }
    }
    while (r.acc >= DT && race.phase !== 'finished') {
      race.step(); r.acc -= DT;
      if (race.ticks % 4 === 0) for (const p of r.players) if (p.socket) p.socket.send(encodeSnapshot(race, p.car, p.seq));
      for (const e of race.drainEvents()) {
        if (e.type === 'lap' && e.text === 'lap') continue;
        // Personal messages go only to the driver concerned.
        const personal = e.car !== undefined && (e.type === 'radio' || e.type === 'flag' || e.type === 'pit' || e.type === 'contact');
        for (const p of r.players) if (!personal || e.car === p.car) send(p.socket, { t: 'event', type: e.type, text: e.text, car: e.car });
      }
      // Stop 90 s after the winner even if somebody is parked.
      if (race.leaderFinished && (r.idle += DT) > 90) race.finishNow();
    }
    if (race.phase === 'finished' && !r.sentResults) {
      r.sentResults = true;
      const rows = race.results().map((x) => ({ position: x.position, driver: x.driver.name, team: x.team.name, time: x.time, status: x.status, human: x.human }));
      r.players.forEach((p) => { send(p.socket, { t: 'results', rows }); p.ready = false; });
      clearInterval(r.timer!); r.timer = null; r.race = null;
      r.players = r.players.filter((p) => p.socket);
      r.players.length ? lobby(r) : destroy(r);
    }
  }

  server.on('upgrade', (req, raw) => {
    if (!req.url?.startsWith('/ws')) return raw.destroy();
    const socket = accept(req, raw);
    if (!socket) return;
    let room: Room | null = null, me: Player | null = null, count = 0, windowStart = performance.now();
    const fail = (message: string) => send(socket, { t: 'error', message });
    const attach = (r: Room, p: Player) => { room = r; me = p; p.socket = socket; p.lost = 0; send(socket, { t: 'joined', code: r.code, token: p.token, you: p.driverId }); lobby(r); };
    const addPlayer = (r: Room, name: string) => {
      const p: Player = { token: randomBytes(16).toString('hex'), name: cleanName(name), driverId: freeDriver(r), ready: false, socket: null, lost: 0, car: -1, seq: 0, assists: allAssists() };
      r.players.push(p); attach(r, p);
    };
    const leave = (voluntary: boolean) => {
      if (!room || !me) return;
      const r = room, p = me;
      p.socket = null; room = null; me = null;
      if (r.race) {
        const c = r.race.cars[p.car];
        if (c) c.entry.human = false; // the computer drives until the player returns
        p.lost = voluntary ? performance.now() - reconnectMs : performance.now();
        if (r.players.every((x) => !x.socket)) { setTimeout(() => { if (r.players.every((x) => !x.socket)) destroy(r); }, voluntary ? 0 : reconnectMs).unref(); }
      } else {
        r.players = r.players.filter((x) => x !== p);
        r.players.length ? lobby(r) : destroy(r);
      }
    };
    socket.onClose = () => leave(false);
    socket.onText = (text) => {
      const now = performance.now();
      if (now - windowStart > 1000) { windowStart = now; count = 0; }
      if (++count > MAX_MESSAGES_PER_SECOND) return socket.close();
      let m: ClientMessage;
      try { m = JSON.parse(text); } catch { return fail('Bad message.'); }
      if (!m || typeof m !== 'object') return fail('Bad message.');
      if (m.t === 'create') {
        if (room) return;
        if (rooms.size >= MAX_ROOMS) return fail('The server is full.');
        let code = '';
        do { code = Array.from(randomBytes(5), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); } while (rooms.has(code));
        const r: Room = { code, settings: cleanSettings(m.settings), players: [], race: null, timer: null, acc: 0, last: 0, idle: 0, sentResults: false };
        rooms.set(code, r); addPlayer(r, m.name);
      } else if (m.t === 'join') {
        if (room) return;
        const r = rooms.get(String(m.code).toUpperCase());
        if (!r) return fail('No room with that code.');
        if (r.race) return fail('That race has already started.');
        if (r.players.length >= MAX_PLAYERS) return fail('That room is full.');
        addPlayer(r, m.name);
      } else if (m.t === 'resume') {
        const r = rooms.get(String(m.code)), p = r?.players.find((x) => x.token === m.token && !x.socket);
        if (!r || !p || room) return fail('That seat is no longer available.');
        attach(r, p);
        if (r.race) {
          const c = r.race.cars[p.car];
          if (c && !c.retired) { c.entry.human = true; c.input = idleInput(); }
          p.seq = 0;
          send(socket, { t: 'begin', settings: r.settings, grid: r.race.cars.map((x) => x.entry.driver.id), humans: r.players.map((x) => x.driverId), yourIndex: p.car, seed: r.race.cfg.seed });
        }
      } else if (room && me) {
        const r = room as Room, p = me as Player;
        if (m.t === 'assists' && !r.race) {
          const a = (m.assists ?? {}) as Partial<Assists>;
          p.assists = { abs: a.abs !== false, tc: a.tc !== false, steering: a.steering !== false, autoGears: a.autoGears !== false };
        } else if (m.t === 'seat' && !r.race) {
          if (allEntrants().some((e) => e.driver.id === m.driverId) && !r.players.some((x) => x !== p && x.driverId === m.driverId)) { p.driverId = m.driverId; p.ready = false; lobby(r); }
        } else if (m.t === 'ready' && !r.race) { p.ready = m.value === true; lobby(r); }
        else if (m.t === 'start' && !r.race) {
          if (r.players[0] !== p) return fail('Only the host can start.');
          if (r.players.some((x) => x !== p && !x.ready)) return fail('Not everyone is ready.');
          begin(r); lobby(r);
        } else if (m.t === 'input' && r.race) {
          if (!Number.isInteger(m.seq) || m.seq <= p.seq) return;
          p.seq = m.seq; r.race.submit(p.car, sanitiseInput(m.input));
        } else if (m.t === 'pit' && r.race) r.race.requestPit(p.car, m.compound && 'SMHIW'.includes(m.compound) && m.compound.length === 1 ? (m.compound as 'S') : null);
        else if (m.t === 'leave') leave(true);
      }
    };
  });

  return new Promise((resolve) => server.listen(port, () => {
    const address = server.address();
    resolve({ server, port: typeof address === 'object' && address ? address.port : port, close: () => { for (const r of [...rooms.values()]) { r.players.forEach((p) => p.socket?.close()); destroy(r); } server.close(); server.closeAllConnections(); } });
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../../dist', import.meta.url));
  startServer(Number(process.env.PORT) || 8080, root).then((s) => console.log(`APEX GRAND PRIX server on http://localhost:${s.port}`));
}
