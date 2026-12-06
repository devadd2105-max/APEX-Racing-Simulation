import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server/server.ts';
import { decodeSnapshot, sanitiseInput, type ServerMessage, type Snapshot } from '../src/net/protocol.ts';
import { idleInput } from '../src/sim/vehicle.ts';

function client(port: number) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  ws.binaryType = 'arraybuffer';
  const messages: ServerMessage[] = [], snapshots: Snapshot[] = [];
  ws.addEventListener('message', (e) => (typeof e.data === 'string' ? messages.push(JSON.parse(e.data)) : snapshots.push(decodeSnapshot(e.data))));
  const open = new Promise((ok) => ws.addEventListener('open', ok));
  const wait = async <T>(get: () => T | undefined, what: string): Promise<T> => {
    for (let i = 0; i < 600; i++) { const v = get(); if (v !== undefined) return v; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error(`timed out waiting for ${what}`);
  };
  return { ws, open, messages, snapshots, send: (m: object) => ws.send(JSON.stringify(m)),
    next: <K extends ServerMessage['t']>(t: K) => wait(() => messages.find((m) => m.t === t) as Extract<ServerMessage, { t: K }> | undefined, t), wait };
}

test('client input is clamped', () => {
  const i = sanitiseInput({ steer: 99, throttle: -4, brake: NaN, shift: 7, deploy: 12, boost: 'yes' });
  assert.deepEqual([i.steer, i.throttle, i.brake, i.shift, i.deploy, i.boost], [1, 0, 0, 0, 2, false]);
});

test('two players share a room, race, and one can reconnect', async () => {
  const s = await startServer(0, '/nonexistent');
  try {
    const a = client(s.port), b = client(s.port);
    await Promise.all([a.open, b.open]);
    a.send({ t: 'create', name: 'Host', settings: { trackId: 'harbour', laps: 2, weather: 'dry', aiFill: true } });
    const joined = await a.next('joined');
    b.send({ t: 'join', name: 'Guest', code: joined.code });
    const second = await b.next('joined');
    assert.notEqual(second.you, joined.you);
    b.send({ t: 'start' });
    assert.match((await b.next('error')).message, /host/);
    b.send({ t: 'ready', value: true });
    await a.wait(() => a.messages.find((m) => m.t === 'lobby' && m.players.length === 2 && m.players[1].ready), 'ready');
    a.send({ t: 'start' });
    const begin = await a.next('begin');
    assert.equal(begin.grid.length, 22);
    // Drive until the server shows the car moving; the server alone decides position.
    let seq = 0;
    await a.wait(() => a.snapshots.find((x) => x.phase === 1), 'lights out');
    const drive = setInterval(() => a.send({ t: 'input', seq: ++seq, input: { ...idleInput(), throttle: 1 } }), 16);
    const moved = await a.wait(() => a.snapshots.find((x) => x.phase === 1 && Math.hypot(x.cars[begin.yourIndex].vx, x.cars[begin.yourIndex].vz) > 5), 'movement');
    clearInterval(drive);
    assert.ok(moved.ack > 0);
    assert.equal(moved.cars.length, 22);
    b.ws.close();
    await a.wait(() => (b.ws.readyState === WebSocket.CLOSED ? true : undefined), 'close');
    const c = client(s.port);
    await c.open;
    c.send({ t: 'resume', code: joined.code, token: second.token });
    await c.next('begin');
    await c.wait(() => c.snapshots[0], 'snapshot after reconnect');
  } finally { s.close(); }
});
