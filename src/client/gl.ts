// Small WebGL2 renderer: vertex-coloured meshes, one sun, fog, wet-road gloss, and a line/particle pass.
import { cross, norm, sub, type Quat, type V3 } from '../sim/math.ts';
export type RGB = [number, number, number];
export const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
export type Mat4 = Float32Array;

export function perspective(fov: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fov / 2), m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = (2 * far * near) / (near - far);
  return m;
}
export function lookAt(eye: V3, target: V3, up: V3): Mat4 {
  const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x);
  const d = (a: V3) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1]);
}
export function multiply(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export function transform(p: V3, q: Quat, s = 1): Mat4 {
  const [x, y, z, w] = q;
  return new Float32Array([
    (1 - 2 * (y * y + z * z)) * s, 2 * (x * y + z * w) * s, 2 * (x * z - y * w) * s, 0,
    2 * (x * y - z * w) * s, (1 - 2 * (x * x + z * z)) * s, 2 * (y * z + x * w) * s, 0,
    2 * (x * z + y * w) * s, 2 * (y * z - x * w) * s, (1 - 2 * (x * x + y * y)) * s, 0,
    p[0], p[1], p[2], 1]);
}
export const identity = (): Mat4 => transform([0, 0, 0], [0, 0, 0, 1]);
export const rotX = (a: number): Quat => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
export const rotY = (a: number): Quat => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
export const rotZ = (a: number): Quat => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];

/** Accumulates flat-shaded triangles. */
export class Builder {
  data: number[] = [];
  tri(a: V3, b: V3, c: V3, col: RGB) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    for (const p of [a, b, c]) this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2]);
  }
  quad(a: V3, b: V3, c: V3, d: V3, col: RGB) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  /** Prism between two rectangles: back (z0) and front (z1), each [halfWidth, yBottom, yTop]. */
  hull(z0: number, a: [number, number, number], z1: number, b: [number, number, number], colour: RGB | ((p: V3) => RGB), x = 0, slices = 1) {
    const pick = typeof colour === 'function' ? colour : () => colour;
    for (let i = 0; i < slices; i++) {
      const t0 = i / slices, t1 = (i + 1) / slices;
      const ring = (t: number): V3[] => {
        const z = z0 + (z1 - z0) * t, w = a[0] + (b[0] - a[0]) * t, lo = a[1] + (b[1] - a[1]) * t, hi = a[2] + (b[2] - a[2]) * t;
        return [[x - w, lo, z], [x + w, lo, z], [x + w, hi, z], [x - w, hi, z]];
      };
      const p = ring(t0), q = ring(t1), z = z0 + (z1 - z0) * (t0 + t1) / 2, hi = a[2] + (b[2] - a[2]) * (t0 + t1) / 2, w = a[0] + (b[0] - a[0]) * (t0 + t1) / 2;
      this.quad(p[3], q[3], q[2], p[2], pick([x, hi, z]));
      this.quad(p[0], p[1], q[1], q[0], pick([x, 0, z]));
      this.quad(p[1], p[2], q[2], q[1], pick([x + w, hi / 2, z]));
      this.quad(p[0], q[0], q[3], p[3], pick([x - w, hi / 2, z]));
      if (i === 0) this.quad(p[0], p[3], p[2], p[1], pick([x, hi / 2, z]));
      if (i === slices - 1) this.quad(q[0], q[1], q[2], q[3], pick([x, hi / 2, z]));
    }
  }
  /** Skins consecutive rings (equal point counts) into a surface, subdividing so that livery colours can vary along it. */
  loft(rings: V3[][], colour: RGB | ((p: V3) => RGB), slices = 1, caps = true) {
    const pick = typeof colour === 'function' ? colour : () => colour;
    const mid = (...ps: V3[]) => [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length) as V3;
    const all: V3[][] = [rings[0]];
    for (let i = 1; i < rings.length; i++) for (let j = 1; j <= slices; j++) all.push(rings[i - 1].map((p, k) => p.map((v, a) => v + (rings[i][k][a] - v) * (j / slices)) as V3));
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1], b = all[i];
      for (let k = 0; k < a.length; k++) { const n = (k + 1) % a.length; this.quad(a[k], b[k], b[n], a[n], pick(mid(a[k], b[k], b[n], a[n]))); }
    }
    if (caps) for (const r of [all[0], all[all.length - 1]]) { const c = mid(...r); r.forEach((p, k) => this.tri(c, p, r[(k + 1) % r.length], pick(c))); }
  }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, col: RGB) {
    this.hull(cz - sz / 2, [sx / 2, cy - sy / 2, cy + sy / 2], cz + sz / 2, [sx / 2, cy - sy / 2, cy + sy / 2], col, cx);
  }
  /** A square-section bar between two points. */
  bar(a: V3, b: V3, r: number, col: RGB) {
    const d = norm(sub(b, a)), u = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(d, u);
    const ring = (p: V3): V3[] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [p[0] + (u[0] * i + v[0] * j) * r, p[1] + (u[1] * i + v[1] * j) * r, p[2] + (u[2] * i + v[2] * j) * r]);
    const p = ring(a), q = ring(b);
    for (let i = 0; i < 4; i++) this.quad(p[i], q[i], q[(i + 1) % 4], p[(i + 1) % 4], col);
  }
}

export interface Mesh { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number; }
const VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 c;
uniform mat4 vp, model; out vec3 vn, vc, vw;
void main(){ vec4 w = model*vec4(p,1.0); vw=w.xyz; vn=mat3(model)*n; vc=c; gl_Position=vp*w; }`;
const FS = `#version 300 es
precision highp float; in vec3 vn, vc, vw; out vec4 o;
uniform vec3 eye, sun, fog; uniform float fogFar, gloss, alpha, unlit, light;
void main(){
  vec3 n = normalize(vn); vec3 v = normalize(eye - vw);
  if (dot(n, v) < 0.0) n = -n;
  float d = max(dot(n, sun), 0.0);
  vec3 amb = mix(vec3(0.30,0.28,0.27), vec3(0.52,0.57,0.66), n.y*0.5+0.5);
  vec3 col = vc * (amb + vec3(1.0,0.95,0.86)*d*0.75) * light;
  vec3 h = normalize(sun + v);
  col += vec3(pow(max(dot(n,h),0.0), 60.0)) * gloss * 0.7;
  col += fog * pow(1.0 - max(dot(n,v),0.0), 4.0) * gloss * 0.35;
  col = mix(col, vc, unlit);
  float f = clamp((length(eye - vw) - fogFar*0.25) / (fogFar*0.75), 0.0, 1.0);
  o = vec4(mix(col, fog, f), alpha);
}`;

export class Renderer {
  gl: WebGL2RenderingContext; canvas: HTMLCanvasElement;
  private prog: WebGLProgram; private u: Record<string, WebGLUniformLocation | null> = {};
  private lines: Mesh;
  scale = 1; sun: V3 = norm([0.45, 0.8, 0.3]);
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This game needs WebGL 2. Please update your browser or enable hardware acceleration.');
    this.gl = gl;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    this.prog = gl.createProgram()!;
    gl.attachShader(this.prog, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(this.prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(this.prog);
    for (const name of ['vp', 'model', 'eye', 'sun', 'fog', 'fogFar', 'gloss', 'alpha', 'unlit', 'light']) this.u[name] = gl.getUniformLocation(this.prog, name);
    this.lines = this.mesh(new Builder(), true);
  }
  mesh(b: Builder, dynamic = false): Mesh {
    const gl = this.gl, vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(b.data), dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); }
    gl.bindVertexArray(null);
    return { vao, buffer, count: b.data.length / 9 };
  }
  free(m: Mesh) { this.gl.deleteVertexArray(m.vao); this.gl.deleteBuffer(m.buffer); }
  begin(vp: Mat4, eye: V3, sky: RGB, fogFar: number, light: number) {
    const gl = this.gl, c = this.canvas;
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * this.scale;
    const w = Math.round(c.clientWidth * ratio), h = Math.round(c.clientHeight * ratio);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(sky[0], sky[1], sky[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.vp, false, vp);
    gl.uniform3fv(this.u.eye, eye); gl.uniform3fv(this.u.sun, this.sun); gl.uniform3fv(this.u.fog, sky);
    gl.uniform1f(this.u.fogFar, fogFar); gl.uniform1f(this.u.light, light);
  }
  draw(mesh: Mesh, model: Mat4, o: { gloss?: number; alpha?: number; unlit?: number; offset?: number; mode?: number } = {}) {
    const gl = this.gl;
    if (!mesh.count) return;
    gl.uniformMatrix4fv(this.u.model, false, model);
    gl.uniform1f(this.u.gloss, o.gloss ?? 0); gl.uniform1f(this.u.alpha, o.alpha ?? 1); gl.uniform1f(this.u.unlit, o.unlit ?? 0);
    if (o.alpha !== undefined && o.alpha < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    if (o.offset) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-o.offset, -o.offset * 4); }
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(o.mode ?? gl.TRIANGLES, 0, mesh.count);
    gl.disable(gl.BLEND); gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true);
  }
  /** Unlit line segments: pairs of points, one colour. */
  segments(points: number[], col: RGB, alpha: number) {
    const gl = this.gl, data: number[] = [];
    for (let i = 0; i < points.length; i += 3) data.push(points[i], points[i + 1], points[i + 2], 0, 1, 0, col[0], col[1], col[2]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lines.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    this.lines.count = data.length / 9;
    this.draw(this.lines, identity(), { unlit: 1, alpha, mode: gl.LINES });
  }
}
