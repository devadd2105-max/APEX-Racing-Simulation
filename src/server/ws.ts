// Minimal RFC 6455 server endpoint (no extensions, no fragmentation), so the project has no runtime dependencies.
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const MAX_FRAME = 4096, MAX_BACKLOG = 1 << 20;
export class Socket {
  onText: (s: string) => void = () => {};
  onClose: () => void = () => {};
  closed = false;
  private buf: Buffer = Buffer.alloc(0);
  private raw: Duplex;
  constructor(raw: Duplex) {
    this.raw = raw;
    raw.on('data', (d: Buffer) => this.read(d));
    raw.on('close', () => this.finish());
    raw.on('error', () => this.finish());
  }
  private finish() { if (!this.closed) { this.closed = true; this.onClose(); } }
  close() { if (!this.closed) { this.write(8, Buffer.alloc(0)); this.raw.end(); this.finish(); } }
  private read(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 2 && !this.closed) {
      const op = this.buf[0] & 0x0f, fin = this.buf[0] & 0x80, masked = this.buf[1] & 0x80;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 127) return this.close(); // 64-bit lengths are never legitimate here
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      if (len > MAX_FRAME || !masked || !fin) return this.close();
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4), body = Buffer.from(this.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(off + 4 + len);
      if (op === 1) this.onText(body.toString('utf8'));
      else if (op === 8) return this.close();
      else if (op === 9) this.write(10, body);
    }
  }
  private write(op: number, body: Buffer) {
    if (this.closed || this.raw.writableLength > MAX_BACKLOG) return;
    const len = body.length;
    const head = len < 126 ? Buffer.from([0x80 | op, len]) : len < 65536 ? Buffer.from([0x80 | op, 126, len >> 8, len & 255]) : null;
    if (head) this.raw.write(Buffer.concat([head, body]));
  }
  send(data: string | ArrayBuffer) { typeof data === 'string' ? this.write(1, Buffer.from(data)) : this.write(2, Buffer.from(data)); }
}
export function accept(req: IncomingMessage, raw: Duplex): Socket | null {
  const key = req.headers['sec-websocket-key'];
  if (typeof key !== 'string') { raw.destroy(); return null; }
  const digest = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  raw.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${digest}\r\n\r\n`);
  return new Socket(raw);
}
