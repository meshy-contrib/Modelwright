#!/usr/bin/env node
// Generates the demo library (resources/demo) and the test models (tests/fixtures/models).
//
//   node scripts/make-fixtures.mjs                             build everything
//   node scripts/make-fixtures.mjs --only=wooden-crate,robot   some demo models, the catalog is not rewritten
//   M3D_FIXTURES_OUT=<folder> node scripts/make-fixtures.mjs   write to another folder
//
// Output is deterministic and validated with gltf-validator.
// Every model: metres, +Y up, front faces +Z, origin at the bottom centre of the bounding box.

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import sharp from 'sharp'
import { validateBytes } from 'gltf-validator'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = process.env.M3D_FIXTURES_OUT ? resolve(process.env.M3D_FIXTURES_OUT) : null
const DEMO_DIR = OUT ? join(OUT, 'demo') : join(ROOT, 'resources', 'demo')
const DEMO_MODELS = join(DEMO_DIR, 'models')
const FIXTURE_MODELS = OUT ? join(OUT, 'fixtures', 'models') : join(ROOT, 'tests', 'fixtures', 'models')
const GENERATOR = 'Modelwright make-fixtures.mjs'

const argOnly = process.argv.find((a) => a.startsWith('--only='))
const ONLY = argOnly ? new Set(argOnly.slice(7).split(',').map((s) => s.trim()).filter(Boolean)) : null

// maths

const DEG = Math.PI / 180
const TAU = Math.PI * 2
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x)
const lerp = (a, b, t) => a + (b - a) * t
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const fract = (x) => x - Math.floor(x)

const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const vlen = (a) => Math.hypot(a[0], a[1], a[2])
const vnorm = (a) => {
  const l = vlen(a)
  return l > 1e-20 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0]
}
const vlerp = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

// 4x4 matrices, column-major (glTF order)
const m4T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
const m4S = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]
const m4RX = (a) => {
  const c = Math.cos(a), s = Math.sin(a)
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]
}
const m4RY = (a) => {
  const c = Math.cos(a), s = Math.sin(a)
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]
}
const m4RZ = (a) => {
  const c = Math.cos(a), s = Math.sin(a)
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}
function m4mul(a, b) {
  const o = new Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]
      o[c * 4 + r] = s
    }
  return o
}
const m4point = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
]
const m4det3 = (m) =>
  m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
/** Cofactor of the upper 3x3, right for normals under non-uniform scale. */
function m4normalMatrix(m) {
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10]
  return [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d]
}
const m3dir = (n, v) => [n[0] * v[0] + n[1] * v[1] + n[2] * v[2], n[3] * v[0] + n[4] * v[1] + n[5] * v[2], n[6] * v[0] + n[7] * v[1] + n[8] * v[2]]
function m4invert(m) {
  const inv = new Array(16)
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10]
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10]
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9]
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9]
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10]
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10]
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9]
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9]
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6]
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6]
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5]
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5]
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6]
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6]
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5]
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5]
  const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12]
  return inv.map((v) => v / det)
}

// quaternions, XYZW
const qI = () => [0, 0, 0, 1]
function qAxis(axis, angle) {
  const s = Math.sin(angle / 2)
  const a = vnorm(axis)
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)]
}
function qMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ]
}
/** Rotation about X, then Y, then Z, in degrees: q = qz * qy * qx. */
const qEuler = (xDeg, yDeg, zDeg) => qMul(qAxis([0, 0, 1], zDeg * DEG), qMul(qAxis([0, 1, 0], yDeg * DEG), qAxis([1, 0, 0], xDeg * DEG)))
const qNorm = (q) => {
  const l = Math.hypot(q[0], q[1], q[2], q[3])
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
}
function m4fromTRS(t, q, s = [1, 1, 1]) {
  const [x, y, z, w] = q
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z
  return [
    (1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0,
    2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0,
    2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1
  ]
}

function rngOf(seed) {
  let a = seed >>> 0
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  f.range = (lo, hi) => lo + (hi - lo) * f()
  return f
}

// noise

function hashInt(ix, iy, iz, seed) {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(iz, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return (h ^ (h >>> 15)) >>> 0
}
const hash01 = (ix, iy, iz, seed) => hashInt(ix, iy, iz, seed) / 4294967296
const GRAD = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1]
function gradDot(ix, iy, iz, seed, dx, dy, dz) {
  const g = (hashInt(ix, iy, iz, seed) % 12) * 3
  return GRAD[g] * dx + GRAD[g + 1] * dy + GRAD[g + 2] * dz
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10)
/** Perlin noise, about -1..1. */
function perlin3(x, y, z = 0, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  const fx = x - ix, fy = y - iy, fz = z - iz
  const u = fade(fx), v = fade(fy), w = fade(fz)
  const n000 = gradDot(ix, iy, iz, seed, fx, fy, fz)
  const n100 = gradDot(ix + 1, iy, iz, seed, fx - 1, fy, fz)
  const n010 = gradDot(ix, iy + 1, iz, seed, fx, fy - 1, fz)
  const n110 = gradDot(ix + 1, iy + 1, iz, seed, fx - 1, fy - 1, fz)
  const n001 = gradDot(ix, iy, iz + 1, seed, fx, fy, fz - 1)
  const n101 = gradDot(ix + 1, iy, iz + 1, seed, fx - 1, fy, fz - 1)
  const n011 = gradDot(ix, iy + 1, iz + 1, seed, fx, fy - 1, fz - 1)
  const n111 = gradDot(ix + 1, iy + 1, iz + 1, seed, fx - 1, fy - 1, fz - 1)
  const x00 = lerp(n000, n100, u), x10 = lerp(n010, n110, u), x01 = lerp(n001, n101, u), x11 = lerp(n011, n111, u)
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w)
}
/** Fractal noise, about -1..1. */
function fbm3(x, y, z = 0, seed = 0, octaves = 4, lacunarity = 2, gain = 0.5) {
  let amp = 1, sum = 0, norm = 0, f = 1
  for (let o = 0; o < octaves; o++) {
    sum += amp * perlin3(x * f, y * f, z * f, seed + o * 17)
    norm += amp
    amp *= gain
    f *= lacunarity
  }
  return sum / norm
}
function ridged3(x, y, z = 0, seed = 0, octaves = 4) {
  let amp = 1, sum = 0, norm = 0, f = 1
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(perlin3(x * f, y * f, z * f, seed + o * 31))
    sum += amp * n * n
    norm += amp
    amp *= 0.5
    f *= 2.1
  }
  return sum / norm
}
/** Worley noise in 3D: [F1, F2, cell hash]. */
function worley3(x, y, z, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  let f1 = 9, f2 = 9, id = 0
  for (let k = -1; k <= 1; k++)
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = ix + i, cy = iy + j, cz = iz + k
        const h = hashInt(cx, cy, cz, seed)
        const px = cx + (h & 1023) / 1024, py = cy + ((h >>> 10) & 1023) / 1024, pz = cz + ((h >>> 20) & 1023) / 1024
        const d = Math.hypot(px - x, py - y, pz - z)
        if (d < f1) {
          f2 = f1
          f1 = d
          id = (h >>> 4) / 268435456
        } else if (d < f2) f2 = d
      }
  return [f1, f2, id]
}

const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
const cmix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const cmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k]

/**
 * One atlas = one material. A painter `(u, v, o)` (0..1 in the tile, v up) fills o.r/g/b (sRGB 0..1), o.rough, o.metal
 * and optionally o.er/eg/eb (emissive).
 */
class Atlas {
  constructor(W, H = W) {
    this.W = W
    this.H = H
    this.rgb = new Float32Array(W * H * 3)
    this.rough = new Float32Array(W * H).fill(0.8)
    this.metal = new Float32Array(W * H)
    this.emis = null
    this.tiles = {}
  }

  tile(name, rect, painter, pad = 3) {
    const [x, y, w, h] = rect
    const { W, H } = this
    const o = { r: 0, g: 0, b: 0, rough: 0.8, metal: 0, er: 0, eg: 0, eb: 0 }
    for (let py = 0; py < h; py++) {
      const v = 1 - (py + 0.5) / h
      for (let px = 0; px < w; px++) {
        const u = (px + 0.5) / w
        o.rough = 0.8
        o.metal = 0
        o.er = o.eg = o.eb = 0
        painter(u, v, o)
        const i = (y + py) * W + (x + px)
        this.rgb[i * 3] = o.r
        this.rgb[i * 3 + 1] = o.g
        this.rgb[i * 3 + 2] = o.b
        this.rough[i] = o.rough
        this.metal[i] = o.metal
        if (o.er || o.eg || o.eb) {
          this.emis ??= new Float32Array(W * H * 3)
          this.emis[i * 3] = o.er
          this.emis[i * 3 + 1] = o.eg
          this.emis[i * 3 + 2] = o.eb
        }
      }
    }
    const t = {
      name, x, y, w, h, pad, W, H,
      /** (u, v) 0..1 in the tile, v up → glTF UV. */
      map: (u, v) => [(x + pad + u * (w - 2 * pad)) / W, (y + pad + (1 - v) * (h - 2 * pad)) / H]
    }
    t.sub = (u0, v0, u1, v1) => (u, v) => t.map(lerp(u0, u1, u), lerp(v0, v1, v))
    this.tiles[name] = t
    return t
  }

  /** Draws an SVG over a tile. opts: PBR values under the painted pixels; `emissive` copies the colour there too. */
  async svg(tile, svgBody, opts = {}) {
    const { x, y, w, h } = tile
    const vb = opts.viewBox ?? `0 0 ${w} ${h}`
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vb}" preserveAspectRatio="none">${svgBody}</svg>`
    const { data, info } = await sharp(Buffer.from(svg)).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    if (info.width !== w || info.height !== h || info.channels !== 4) throw new Error(`svg overlay raster mismatch for tile ${tile.name}`)
    const { W } = this
    for (let py = 0; py < h; py++)
      for (let px = 0; px < w; px++) {
        const s = (py * w + px) * 4
        const a = data[s + 3] / 255
        if (a <= 0) continue
        const i = (y + py) * W + (x + px)
        const r = data[s] / 255, g = data[s + 1] / 255, b = data[s + 2] / 255
        this.rgb[i * 3] = lerp(this.rgb[i * 3], r, a)
        this.rgb[i * 3 + 1] = lerp(this.rgb[i * 3 + 1], g, a)
        this.rgb[i * 3 + 2] = lerp(this.rgb[i * 3 + 2], b, a)
        if (opts.rough !== undefined) this.rough[i] = lerp(this.rough[i], opts.rough, a)
        if (opts.metal !== undefined) this.metal[i] = lerp(this.metal[i], opts.metal, a)
        if (opts.emissive) {
          this.emis ??= new Float32Array(W * this.H * 3)
          const k = typeof opts.emissive === 'number' ? opts.emissive : 1
          this.emis[i * 3] = lerp(this.emis[i * 3], r * k, a)
          this.emis[i * 3 + 1] = lerp(this.emis[i * 3 + 1], g * k, a)
          this.emis[i * 3 + 2] = lerp(this.emis[i * 3 + 2], b * k, a)
        }
      }
  }

  /** Base colour and normal map are JPEG, the other maps PNG. */
  async encode({ mrScale = 0.5, emissiveScale = 0.5, jpegQuality = 90, normal = false, normalScale = 0.5, normalStrength = 4 } = {}) {
    const { W, H } = this
    const n = W * H
    const rgb8 = Buffer.alloc(n * 3)
    for (let i = 0; i < n * 3; i++) rgb8[i] = Math.round(clamp(this.rgb[i]) * 255)
    const png = { compressionLevel: 9, effort: 10, palette: false }
    const baseColor = await sharp(rgb8, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: jpegQuality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()
    // glTF packing: G = roughness, B = metalness, R unused
    const mr8 = Buffer.alloc(n * 3)
    for (let i = 0; i < n; i++) {
      mr8[i * 3] = 255
      mr8[i * 3 + 1] = Math.round(clamp(this.rough[i], 0.04, 1) * 255)
      mr8[i * 3 + 2] = Math.round(clamp(this.metal[i]) * 255)
    }
    const mw = Math.max(4, Math.round(W * mrScale)), mh = Math.max(4, Math.round(H * mrScale))
    const metallicRoughness = await sharp(mr8, { raw: { width: W, height: H, channels: 3 } }).resize(mw, mh, { kernel: 'cubic' }).png(png).toBuffer()
    const out = { baseColor, baseColorMime: 'image/jpeg', metallicRoughness }
    if (this.emis) {
      const e8 = Buffer.alloc(n * 3)
      for (let i = 0; i < n * 3; i++) e8[i] = Math.round(clamp(this.emis[i]) * 255)
      const ew = Math.max(4, Math.round(W * emissiveScale)), eh = Math.max(4, Math.round(H * emissiveScale))
      out.emissive = await sharp(e8, { raw: { width: W, height: H, channels: 3 } }).resize(ew, eh, { kernel: 'cubic' }).png(png).toBuffer()
    }
    if (normal) {
      const nw = Math.max(4, Math.round(W * normalScale)), nh = Math.max(4, Math.round(H * normalScale))
      // no chroma subsampling: the three channels are a vector
      out.normal = await sharp(this.normalPixels(normalStrength), { raw: { width: W, height: H, channels: 3 } })
        .resize(nw, nh, { kernel: 'cubic' })
        .jpeg({ quality: 92, chromaSubsampling: '4:4:4', mozjpeg: true })
        .toBuffer()
      out.normalMime = 'image/jpeg'
    }
    return out
  }

  /** Tangent-space normal map as raw RGB (+Y up in the image). The height is the luminance of the base colour. */
  normalPixels(strength) {
    const { W, H } = this
    const n = W * H
    const h = new Float32Array(n)
    for (let i = 0; i < n; i++) h[i] = 0.2126 * this.rgb[i * 3] + 0.7152 * this.rgb[i * 3 + 1] + 0.0722 * this.rgb[i * 3 + 2]
    const at = (x, y) => h[(y < 0 ? 0 : y >= H ? H - 1 : y) * W + (x < 0 ? 0 : x >= W ? W - 1 : x)]
    const out = Buffer.alloc(n * 3)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // Sobel; image y runs down, +Y of the map runs up
        const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 8
        const dyDown = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 8
        const nx = -dx * strength, ny = dyDown * strength
        const inv = 1 / Math.hypot(nx, ny, 1)
        const i = (y * W + x) * 3
        out[i] = Math.round((nx * inv * 0.5 + 0.5) * 255)
        out[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255)
        out[i + 2] = Math.round((inv * 0.5 + 0.5) * 255)
      }
    }
    return out
  }
}

function pWood({ base = '#b9824a', dark = '#7d5127', light = '#d6a468', axis = 'u', scale = 1, seed = 1, rough = 0.72, shade = 0 } = {}) {
  const cb = hex(base), cd = hex(dark), cl = hex(light)
  return (u, v, o) => {
    const a = (axis === 'u' ? u : v) * scale, b = (axis === 'u' ? v : u) * scale
    const warp = perlin3(a * 1.6, b * 5, 0.5, seed) * 0.5 + perlin3(a * 5, b * 16, 1.5, seed) * 0.12
    const rings = 0.5 + 0.5 * Math.sin((b * 9 + warp * 2.2) * TAU)
    const streak = perlin3(a * 5, b * 110, 2.5, seed) * 0.5 + 0.5
    const blotch = fbm3(a * 2.2, b * 2.2, 3.5, seed, 3) * 0.5 + 0.5
    const t = clamp(0.5 * rings + 0.28 * streak + 0.32 * blotch - 0.05)
    let c = t < 0.5 ? cmix(cd, cb, smoothstep(0, 0.5, t)) : cmix(cb, cl, smoothstep(0.5, 1, t))
    if (shade) c = cmul(c, 1 - shade * (1 - v))
    o.r = c[0]
    o.g = c[1]
    o.b = c[2]
    o.rough = rough + 0.12 * (1 - t)
    o.metal = 0
  }
}

/** Planks running along `axis`, `count` of them side by side. */
function pPlanks({ count = 5, axis = 'u', gap = 0.035, nails = true, seed = 1, tint = 0.16, ends = 0, wood = {} } = {}) {
  const woodP = pWood({ ...wood, axis: 'u', seed })
  const tmp = { r: 0, g: 0, b: 0, rough: 0, metal: 0 }
  return (u, v, o) => {
    const along = axis === 'u' ? u : v, across = axis === 'u' ? v : u
    const k = Math.min(count - 1, Math.floor(across * count))
    const f = across * count - k
    const rnd = hash01(k, 7, 0, seed)
    woodP(along * 1.4 + rnd * 7.3, (f * 0.9) / Math.max(1, count / 3) + rnd * 3.1, tmp)
    const k2 = 1 + (rnd - 0.5) * 2 * tint
    let r = tmp.r * k2, g = tmp.g * k2, b = tmp.b * k2
    const e = Math.min(f, 1 - f)
    const edge = smoothstep(0, gap * 2.2, e)
    let sh = 0.42 + 0.58 * edge
    if (ends > 0) {
      const j = fract(along * ends + rnd * 3.7)
      const ej = Math.min(j, 1 - j) / ends
      sh *= 0.55 + 0.45 * smoothstep(0, 0.012, ej)
    }
    r *= sh
    g *= sh
    b *= sh
    o.rough = tmp.rough + (1 - edge) * 0.1
    o.metal = 0
    if (nails) {
      for (const an of [0.07, 0.93]) {
        const dx = (along - an) * count, dy = f - 0.5
        const d = Math.hypot(dx * 0.9, dy)
        if (d < 0.1) {
          const hl = smoothstep(0.1, 0.0, Math.hypot(dx * 0.9 + 0.03, dy - 0.03))
          const nc = 0.2 + 0.45 * hl
          const a = smoothstep(0.1, 0.075, d)
          r = lerp(r, nc, a)
          g = lerp(g, nc, a)
          b = lerp(b, nc * 1.05, a)
          o.rough = lerp(o.rough, 0.4, a)
          o.metal = a
        }
      }
    }
    o.r = r
    o.g = g
    o.b = b
  }
}

function pMetal({ base = '#b9bec7', dark = '#6f747d', axis = 'u', rough = 0.38, metal = 1, seed = 1, wear = 0.5, scale = 1 } = {}) {
  const cb = hex(base), cd = hex(dark)
  return (u, v, o) => {
    const a = (axis === 'u' ? u : v) * scale, b = (axis === 'u' ? v : u) * scale
    const brush = perlin3(a * 3, b * 90, 0.5, seed) * 0.5 + 0.5
    const blotch = fbm3(a * 3, b * 3, 1.5, seed, 4) * 0.5 + 0.5
    const pit = smoothstep(0.62, 0.9, fbm3(a * 9, b * 9, 2.5, seed, 3) * 0.5 + 0.5)
    const t = clamp(0.55 + 0.25 * (brush - 0.5) + 0.45 * (blotch - 0.5) - wear * 0.6 * pit)
    const c = cmix(cd, cb, t)
    o.r = c[0]
    o.g = c[1]
    o.b = c[2]
    o.rough = clamp(rough + 0.18 * (1 - blotch) + 0.3 * pit * wear)
    o.metal = metal
  }
}

function pPaint({ base = '#d94b3d', seed = 1, rough = 0.55, metal = 0, shade = 0.12, mottling = 0.08, scale = 1 } = {}) {
  const cb = hex(base)
  return (u, v, o) => {
    const n = fbm3(u * 4 * scale, v * 4 * scale, 0.5, seed, 4)
    const k = 1 + mottling * n - shade * (1 - v)
    o.r = cb[0] * k
    o.g = cb[1] * k
    o.b = cb[2] * k
    o.rough = clamp(rough + 0.1 * n)
    o.metal = metal
  }
}

function pGradient({ stops = ['#2f6b2f', '#7fc24b'], seed = 1, rough = 0.85, mottling = 0.1, scale = 6, metal = 0 } = {}) {
  const cs = stops.map(hex)
  return (u, v, o) => {
    const n = fbm3(u * scale, v * scale, 0.5, seed, 3)
    const t = clamp(v + n * 0.12) * (cs.length - 1)
    const i = Math.min(cs.length - 2, Math.floor(t))
    const c = cmix(cs[i], cs[i + 1], t - i)
    const k = 1 + mottling * n
    o.r = c[0] * k
    o.g = c[1] * k
    o.b = c[2] * k
    o.rough = rough
    o.metal = metal
  }
}

/** Triangle soup, counter-clockwise seen from outside. Without explicit normals it gets crease-angle normals. */
class Part {
  constructor() {
    this.pos = []
    this.uv = []
    this.nrm = null
    this.creaseDeg = 40
    this.jointIndex = 0
  }
  get triCount() {
    return this.pos.length / 9
  }
  /** p = [x, y, z], t = [u, v] in the atlas, n = optional normals. */
  tri(p0, p1, p2, t0, t1, t2, n0, n1, n2) {
    this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
    this.uv.push(t0[0], t0[1], t1[0], t1[1], t2[0], t2[1])
    if (n0) {
      this.nrm ??= []
      this.nrm.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2])
    }
    return this
  }
  quad(p0, p1, p2, p3, t0, t1, t2, t3, n0, n1, n2, n3) {
    this.tri(p0, p1, p2, t0, t1, t2, n0, n1, n2)
    this.tri(p0, p2, p3, t0, t2, t3, n0, n2, n3)
    return this
  }
  /** Mirroring flips the winding. */
  xf(m) {
    const nm = m4normalMatrix(m)
    const flip = m4det3(m) < 0
    for (let i = 0; i < this.pos.length; i += 3) {
      const p = m4point(m, [this.pos[i], this.pos[i + 1], this.pos[i + 2]])
      this.pos[i] = p[0]
      this.pos[i + 1] = p[1]
      this.pos[i + 2] = p[2]
      if (this.nrm) {
        const n = vnorm(m3dir(nm, [this.nrm[i], this.nrm[i + 1], this.nrm[i + 2]]))
        const s = flip ? -1 : 1
        this.nrm[i] = n[0] * s
        this.nrm[i + 1] = n[1] * s
        this.nrm[i + 2] = n[2] * s
      }
    }
    if (flip) {
      for (let t = 0; t < this.pos.length; t += 9) {
        for (let k = 0; k < 3; k++) {
          const a = this.pos[t + 3 + k]
          this.pos[t + 3 + k] = this.pos[t + 6 + k]
          this.pos[t + 6 + k] = a
          if (this.nrm) {
            const b = this.nrm[t + 3 + k]
            this.nrm[t + 3 + k] = this.nrm[t + 6 + k]
            this.nrm[t + 6 + k] = b
          }
        }
      }
      for (let t = 0; t < this.uv.length; t += 6) {
        for (let k = 0; k < 2; k++) {
          const a = this.uv[t + 2 + k]
          this.uv[t + 2 + k] = this.uv[t + 4 + k]
          this.uv[t + 4 + k] = a
        }
      }
    }
    return this
  }
  move(x, y, z) {
    return this.xf(m4T(x, y, z))
  }
  scale(x, y = x, z = x) {
    return this.xf(m4S(x, y, z))
  }
  rx(deg) {
    return this.xf(m4RX(deg * DEG))
  }
  ry(deg) {
    return this.xf(m4RY(deg * DEG))
  }
  rz(deg) {
    return this.xf(m4RZ(deg * DEG))
  }
  /** Displaces every position with fn([x, y, z]) and drops explicit normals. */
  warp(fn) {
    for (let i = 0; i < this.pos.length; i += 3) {
      const p = fn([this.pos[i], this.pos[i + 1], this.pos[i + 2]])
      this.pos[i] = p[0]
      this.pos[i + 1] = p[1]
      this.pos[i + 2] = p[2]
    }
    this.nrm = null
    return this
  }
  /** New UVs per triangle: fn(p0, p1, p2, faceNormal) → three atlas UVs. */
  reUV(fn) {
    for (let t = 0, k = 0; t < this.pos.length; t += 9, k += 6) {
      const p0 = this.pos.slice(t, t + 3), p1 = this.pos.slice(t + 3, t + 6), p2 = this.pos.slice(t + 6, t + 9)
      const n = vnorm(vcross(vsub(p1, p0), vsub(p2, p0)))
      const uv = fn(p0, p1, p2, n)
      this.uv[k] = uv[0][0]
      this.uv[k + 1] = uv[0][1]
      this.uv[k + 2] = uv[1][0]
      this.uv[k + 3] = uv[1][1]
      this.uv[k + 4] = uv[2][0]
      this.uv[k + 5] = uv[2][1]
    }
    return this
  }
  crease(deg) {
    this.creaseDeg = deg
    return this
  }
  joint(index) {
    this.jointIndex = index
    return this
  }
  append(other) {
    if ((this.nrm === null) !== (other.nrm === null) && this.pos.length > 0) throw new Error('append: mixing explicit and computed normals')
    for (const x of other.pos) this.pos.push(x)
    for (const x of other.uv) this.uv.push(x)
    if (other.nrm) {
      this.nrm ??= []
      for (const x of other.nrm) this.nrm.push(x)
    }
    return this
  }
}

const AXES = { x: 0, y: 1, z: 2 }
// normal axis and sign, then in-face right and up (right × up = normal)
const BOX_FACES = [
  { name: 'pz', n: [0, 0, 1], r: [1, 0, 0], t: [0, 1, 0] },
  { name: 'nz', n: [0, 0, -1], r: [-1, 0, 0], t: [0, 1, 0] },
  { name: 'px', n: [1, 0, 0], r: [0, 0, -1], t: [0, 1, 0] },
  { name: 'nx', n: [-1, 0, 0], r: [0, 0, 1], t: [0, 1, 0] },
  { name: 'py', n: [0, 1, 0], r: [1, 0, 0], t: [0, 0, -1] },
  { name: 'ny', n: [0, -1, 0], r: [1, 0, 0], t: [0, 0, 1] }
]
const axisOf = (v) => (v[0] !== 0 ? 0 : v[1] !== 0 ? 1 : 2)

/**
 * UV spec of a rectangular face: a mapper function (the face is stretched over it), or
 * { tile, size, grain, rng }: `size` metres span the tile, U follows the `grain` axis, with a random offset.
 */
function faceMapper(spec, face, lenR, lenT) {
  if (typeof spec === 'function') return spec
  const { tile, size = 0.6, grain = 'y', rng } = spec
  const swap = AXES[grain] === axisOf(face.t)
  let du = (swap ? lenT : lenR) / size, dv = (swap ? lenR : lenT) / size
  const k = Math.max(1, du, dv)
  du /= k
  dv /= k
  const ou = (rng ? rng() : 0.5) * (1 - du), ov = (rng ? rng() : 0.5) * (1 - dv)
  return (u, v) => (swap ? tile.map(ou + v * du, ov + u * dv) : tile.map(ou + u * du, ov + v * dv))
}

/**
 * Box centred on the origin. opts: bevel (radius), segs (bevel segments), uv (all faces), faces: { px, nx, py, ny, pz,
 * nz } (per face, null skips it).
 */
function box(w, h, d, opts = {}) {
  const half = [w / 2, h / 2, d / 2]
  const r = Math.min(opts.bevel ?? 0, Math.min(w, h, d) / 2 - 1e-6)
  const segs = r > 0 ? (opts.segs ?? 1) : 0
  const part = new Part()
  const coords = (hh) => {
    if (segs === 0) return [-hh, hh]
    const out = []
    for (let i = segs; i >= 0; i--) out.push(-(hh - r + r * Math.tan((i / segs) * 45 * DEG)))
    for (let i = 0; i <= segs; i++) out.push(hh - r + r * Math.tan((i / segs) * 45 * DEG))
    return out
  }
  for (const face of BOX_FACES) {
    const spec = opts.faces && face.name in opts.faces ? opts.faces[face.name] : opts.uv
    if (spec === null || spec === undefined) {
      if (opts.faces && face.name in opts.faces) continue
      throw new Error('box: missing uv spec')
    }
    const an = axisOf(face.n), ar = axisOf(face.r), at = axisOf(face.t)
    const hn = half[an], hr = half[ar], ht = half[at]
    const map = faceMapper(spec, face, hr * 2, ht * 2)
    const cr = coords(hr), ct = coords(ht)
    const vert = (a, b) => {
      const p = [0, 0, 0]
      for (let k = 0; k < 3; k++) p[k] = face.n[k] * hn + face.r[k] * a + face.t[k] * b
      const uv = map(a / (2 * hr) + 0.5, b / (2 * ht) + 0.5)
      if (segs === 0) return { p, uv, n: null }
      const inner = [clamp(p[0], -(half[0] - r), half[0] - r), clamp(p[1], -(half[1] - r), half[1] - r), clamp(p[2], -(half[2] - r), half[2] - r)]
      const n = vnorm(vsub(p, inner))
      return { p: vadd(inner, vscale(n, r)), uv, n }
    }
    for (let j = 0; j < ct.length - 1; j++)
      for (let i = 0; i < cr.length - 1; i++) {
        const a = vert(cr[i], ct[j]), b = vert(cr[i + 1], ct[j]), c = vert(cr[i + 1], ct[j + 1]), e = vert(cr[i], ct[j + 1])
        if (segs === 0) part.quad(a.p, b.p, c.p, e.p, a.uv, b.uv, c.uv, e.uv)
        else part.quad(a.p, b.p, c.p, e.p, a.uv, b.uv, c.uv, e.uv, a.n, b.n, c.n, e.n)
      }
  }
  return part
}

/**
 * Surface of revolution about +Y. `profile` = [[r, y], …], bottom → top for an outer wall.
 * opts: segs, uv (u around: 0.5 = +Z, 0.75 = +X; v along the profile), creaseDeg (sharper corners are hard edges),
 * rmod (phi, t) → radius factor.
 */
function lathe(profile, opts = {}) {
  const segs = opts.segs ?? 16
  const map = opts.uv
  const cosCrease = Math.cos((opts.creaseDeg ?? 35) * DEG)
  const n = profile.length
  const cum = [0]
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]))
  const total = cum[n - 1] || 1
  // segment normals in the (r, y) plane
  const segN = []
  for (let i = 0; i < n - 1; i++) {
    const dr = profile[i + 1][0] - profile[i][0], dy = profile[i + 1][1] - profile[i][1]
    const l = Math.hypot(dr, dy) || 1
    segN.push([dy / l, -dr / l])
  }
  // end normals per segment, smoothed across soft corners
  const nA = [], nB = []
  for (let i = 0; i < n - 1; i++) {
    let a = segN[i], b = segN[i]
    if (i > 0 && segN[i - 1][0] * segN[i][0] + segN[i - 1][1] * segN[i][1] >= cosCrease) {
      const s = [segN[i - 1][0] + segN[i][0], segN[i - 1][1] + segN[i][1]]
      const l = Math.hypot(s[0], s[1]) || 1
      a = [s[0] / l, s[1] / l]
    }
    if (i < n - 2 && segN[i + 1][0] * segN[i][0] + segN[i + 1][1] * segN[i][1] >= cosCrease) {
      const s = [segN[i + 1][0] + segN[i][0], segN[i + 1][1] + segN[i][1]]
      const l = Math.hypot(s[0], s[1]) || 1
      b = [s[0] / l, s[1] / l]
    }
    nA.push(a)
    nB.push(b)
  }
  const part = new Part()
  const explicit = !opts.rmod
  for (let s = 0; s < segs; s++) {
    const u0 = s / segs, u1 = (s + 1) / segs
    const p0 = TAU * (u0 - 0.5), p1 = TAU * (u1 - 0.5)
    for (let i = 0; i < n - 1; i++) {
      const [ra, ya] = profile[i], [rb, yb] = profile[i + 1]
      if (ra < 1e-9 && rb < 1e-9) continue
      const va = cum[i] / total, vb = cum[i + 1] / total
      const P = (r, y, ph, t) => {
        const k = opts.rmod ? opts.rmod(ph, t) : 1
        return [r * k * Math.sin(ph), y, r * k * Math.cos(ph)]
      }
      const N = (nn, ph) => [nn[0] * Math.sin(ph), nn[1], nn[0] * Math.cos(ph)]
      const A = P(ra, ya, p0, va), B = P(ra, ya, p1, va), C = P(rb, yb, p1, vb), D = P(rb, yb, p0, vb)
      const tA = map(u0, va), tB = map(u1, va), tC = map(u1, vb), tD = map(u0, vb)
      const nAa = N(nA[i], p0), nBa = N(nA[i], p1), nCb = N(nB[i], p1), nDb = N(nB[i], p0)
      if (ra < 1e-9) {
        const um = map((u0 + u1) / 2, va)
        if (explicit) part.tri(A, C, D, um, tC, tD, N(nA[i], (p0 + p1) / 2), nCb, nDb)
        else part.tri(A, C, D, um, tC, tD)
      } else if (rb < 1e-9) {
        const um = map((u0 + u1) / 2, vb)
        if (explicit) part.tri(A, B, C, tA, tB, um, nAa, nBa, N(nB[i], (p0 + p1) / 2))
        else part.tri(A, B, C, tA, tB, um)
      } else if (explicit) part.quad(A, B, C, D, tA, tB, tC, tD, nAa, nBa, nCb, nDb)
      else part.quad(A, B, C, D, tA, tB, tC, tD)
    }
  }
  if (!explicit) part.crease(opts.creaseDeg ?? 35)
  return part
}

function disc(radius, segs, map) {
  const part = new Part()
  const up = [0, 1, 0]
  const P = (a) => [radius * Math.sin(a), 0, radius * Math.cos(a)]
  const T = (p) => map(0.5 + p[0] / (2 * radius), 0.5 - p[2] / (2 * radius))
  for (let s = 0; s < segs; s++) {
    const a0 = (s / segs) * TAU, a1 = ((s + 1) / segs) * TAU
    const c = [0, 0, 0], o0 = P(a0), o1 = P(a1)
    part.tri(c, o0, o1, T(c), T(o0), T(o1), up, up, up)
  }
  return part
}

function cylinder(rBottom, rTop, h, segs, uvSide, uvCap = uvSide, caps = 'both') {
  const part = lathe([[rBottom, 0], [rTop, h]], { segs, uv: uvSide })
  if ((caps === 'both' || caps === 'top') && rTop > 1e-9) part.append(disc(rTop, segs, uvCap).move(0, h, 0))
  if ((caps === 'both' || caps === 'bottom') && rBottom > 1e-9) part.append(disc(rBottom, segs, uvCap).rx(180))
  return part
}

function sphere(radius, segs, rings, map) {
  const profile = []
  for (let i = 0; i <= rings; i++) {
    const a = -Math.PI / 2 + (i / rings) * Math.PI
    profile.push([i === 0 || i === rings ? 0 : radius * Math.cos(a), radius * Math.sin(a)])
  }
  return lathe(profile, { segs, uv: map, creaseDeg: 80 })
}

/**
 * Torus around +Y. R = ring radius, r = tube radius (number or fn(u)).
 * opts.vArc: [a0, a1] or fn(u), the covered part of the tube in degrees: 0 = outer equator, 90 = top, 180 = inner.
 */
function torus(R, r, opts) {
  const { segsU = 24, segsV = 12, uv: map } = opts
  const part = new Part()
  const arcOf = (u) => (typeof opts.vArc === 'function' ? opts.vArc(u) : (opts.vArc ?? [0, 360]))
  const rOf = (u, v) => (typeof r === 'function' ? r(u, v) : r)
  const explicit = typeof r !== 'function'
  const vert = (iu, iv) => {
    const u = iu / segsU, v = iv / segsV
    const ph = TAU * (u - 0.5)
    const [a0, a1] = arcOf(u)
    const th = lerp(a0, a1, v) * DEG
    const rr = rOf(u, v)
    const cx = Math.sin(ph), cz = Math.cos(ph)
    const p = [(R + rr * Math.cos(th)) * cx, rr * Math.sin(th), (R + rr * Math.cos(th)) * cz]
    const n = [Math.cos(th) * cx, Math.sin(th), Math.cos(th) * cz]
    return { p, n, t: map(u, v) }
  }
  for (let iu = 0; iu < segsU; iu++)
    for (let iv = 0; iv < segsV; iv++) {
      const a = vert(iu, iv), b = vert(iu + 1, iv), c = vert(iu + 1, iv + 1), d = vert(iu, iv + 1)
      // (b - a) runs along +u, (d - a) along +v, u × v points outward
      if (explicit) part.quad(a.p, b.p, c.p, d.p, a.t, b.t, c.t, d.t, a.n, b.n, c.n, d.n)
      else part.quad(a.p, b.p, c.p, d.p, a.t, b.t, c.t, d.t)
    }
  if (!explicit) part.crease(60)
  return part
}

/** Unit icosphere; UVs are zero until reUV(). */
function icosphere(subdiv) {
  const t = (1 + Math.sqrt(5)) / 2
  let verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(vnorm)
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
  for (let s = 0; s < subdiv; s++) {
    const cache = new Map()
    const mid = (a, b) => {
      const key = a < b ? a * 100000 + b : b * 100000 + a
      let i = cache.get(key)
      if (i === undefined) {
        i = verts.length
        verts.push(vnorm(vlerp(verts[a], verts[b], 0.5)))
        cache.set(key, i)
      }
      return i
    }
    const next = []
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = next
  }
  const part = new Part()
  const z = [0, 0]
  for (const [a, b, c] of faces) part.tri(verts[a], verts[b], verts[c], z, z, z)
  return { part, verts, faces }
}

function triangulate(poly) {
  const n = poly.length
  const idx = poly.map((_, i) => i)
  const out = []
  const area = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const inside = (p, a, b, c) => area(a, b, p) >= -1e-12 && area(b, c, p) >= -1e-12 && area(c, a, p) >= -1e-12
  let guard = 0
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length]
      const a = poly[ia], b = poly[ib], c = poly[ic]
      if (area(a, b, c) <= 1e-12) continue
      let ear = true
      for (const k of idx) {
        if (k === ia || k === ib || k === ic) continue
        if (inside(poly[k], a, b, c)) {
          ear = false
          break
        }
      }
      if (!ear) continue
      out.push([ia, ib, ic])
      idx.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) break
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]])
  return out
}

/**
 * Extrudes a CCW polygon (XY) along Z, centred on z = 0. uv.front and uv.back are planar over the bounding box,
 * uv.side runs u along the whole outline, uv.sides[i] along edge i.
 */
function extrude(poly, depth, uv) {
  const part = new Part()
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of poly) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const pu = (x) => (x - minX) / (maxX - minX || 1), pv = (y) => (y - minY) / (maxY - minY || 1)
  const zf = depth / 2, zb = -depth / 2
  const tris = triangulate(poly)
  if (uv.front)
    for (const [a, b, c] of tris) {
      const A = poly[a], B = poly[b], C = poly[c]
      part.tri([A[0], A[1], zf], [B[0], B[1], zf], [C[0], C[1], zf], uv.front(pu(A[0]), pv(A[1])), uv.front(pu(B[0]), pv(B[1])), uv.front(pu(C[0]), pv(C[1])))
    }
  if (uv.back)
    for (const [a, b, c] of tris) {
      const A = poly[a], B = poly[b], C = poly[c]
      // mirrored in u: reads right from behind
      part.tri([A[0], A[1], zb], [C[0], C[1], zb], [B[0], B[1], zb], uv.back(1 - pu(A[0]), pv(A[1])), uv.back(1 - pu(C[0]), pv(C[1])), uv.back(1 - pu(B[0]), pv(B[1])))
    }
  if (uv.side || uv.sides) {
    let per = 0
    const lens = poly.map((p, i) => {
      const q = poly[(i + 1) % poly.length]
      return Math.hypot(q[0] - p[0], q[1] - p[1])
    })
    const total = lens.reduce((a, b) => a + b, 0)
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length]
      const sm = uv.sides ? uv.sides[i] : uv.side
      const u0 = uv.sides ? 0 : per / total, u1 = uv.sides ? 1 : (per + lens[i]) / total
      per += lens[i]
      if (!sm) continue
      // CCW outline: walking p → q, outside is on the right
      part.quad([p[0], p[1], zf], [p[0], p[1], zb], [q[0], q[1], zb], [q[0], q[1], zf], sm(u0, 1), sm(u0, 0), sm(u1, 0), sm(u1, 1))
    }
  }
  return part
}

/** Connects rings of N points, each counter-clockwise seen from the last ring looking back. */
function loft(rings, map, caps = 'both', capMap = map) {
  const part = new Part()
  const m = rings.length, n = rings[0].length
  const cum = [0]
  const centre = (ring) => vscale(ring.reduce((a, p) => vadd(a, p), [0, 0, 0]), 1 / ring.length)
  for (let i = 1; i < m; i++) cum.push(cum[i - 1] + vlen(vsub(centre(rings[i]), centre(rings[i - 1]))))
  const total = cum[m - 1] || 1
  const same = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-9
  for (let i = 0; i < m - 1; i++)
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n
      const A = rings[i][k], B = rings[i][k1], C = rings[i + 1][k1], D = rings[i + 1][k]
      const u0 = k / n, u1 = (k + 1) / n, v0 = cum[i] / total, v1 = cum[i + 1] / total
      if (same(A, B) && same(C, D)) continue
      if (same(C, D)) part.tri(A, B, C, map(u0, v0), map(u1, v0), map((u0 + u1) / 2, v1))
      else if (same(A, B)) part.tri(A, C, D, map((u0 + u1) / 2, v0), map(u1, v1), map(u0, v1))
      else part.quad(A, B, C, D, map(u0, v0), map(u1, v0), map(u1, v1), map(u0, v1))
    }
  const cap = (ring, flip) => {
    const c = centre(ring)
    let rad = 0
    for (const p of ring) rad = Math.max(rad, vlen(vsub(p, c)))
    if (rad < 1e-9) return
    const ex = vnorm(vsub(ring[0], c))
    const nn = vnorm(vcross(vsub(ring[0], c), vsub(ring[Math.floor(n / 4) || 1], c)))
    const ey = vcross(nn, ex)
    const T = (p) => {
      const d = vsub(p, c)
      return capMap(0.5 + vdot(d, ex) / (2 * rad), 0.5 + vdot(d, ey) / (2 * rad))
    }
    for (let k = 0; k < n; k++) {
      const a = ring[k], b = ring[(k + 1) % n]
      if (flip) part.tri(c, b, a, T(c), T(b), T(a))
      else part.tri(c, a, b, T(c), T(a), T(b))
    }
  }
  if (caps === 'both' || caps === 'start') cap(rings[0], true)
  if (caps === 'both' || caps === 'end') cap(rings[m - 1], false)
  return part
}

function ring(c, ex, ey, r, n, phase = 0) {
  const out = []
  for (let k = 0; k < n; k++) {
    const a = phase + (k / n) * TAU
    const rr = typeof r === 'function' ? r(a) : r
    out.push(vadd(c, vadd(vscale(ex, rr * Math.cos(a)), vscale(ey, rr * Math.sin(a)))))
  }
  return out
}

/** Tube along a polyline with rotation-minimising frames. radius: number or fn(t). */
function tube(points, radius, radial, map, caps = 'both') {
  const m = points.length
  const tang = points.map((p, i) => vnorm(vsub(points[Math.min(m - 1, i + 1)], points[Math.max(0, i - 1)])))
  let ex = Math.abs(tang[0][1]) < 0.9 ? vnorm(vcross([0, 1, 0], tang[0])) : vnorm(vcross([1, 0, 0], tang[0]))
  const rings = []
  for (let i = 0; i < m; i++) {
    ex = vnorm(vsub(ex, vscale(tang[i], vdot(ex, tang[i]))))
    const ey = vcross(tang[i], ex)
    const r = typeof radius === 'function' ? radius(i / (m - 1)) : radius
    rings.push(ring(points[i], ex, ey, r, radial))
  }
  return loft(rings, map, caps)
}

// model assembly

class Model {
  constructor(name) {
    this.name = name
    this.parts = []
  }
  add(...parts) {
    for (const p of parts) this.parts.push(p)
    return this
  }
  /** opts.ground: put the bounding box on y = 0, centred in X/Z. opts.skinned: emit JOINTS_0 / WEIGHTS_0. */
  build(opts = {}) {
    const ground = opts.ground ?? true
    const tris = []
    this.parts.forEach((part, partId) => {
      const cosCrease = Math.cos(part.creaseDeg * DEG)
      for (let t = 0; t < part.triCount; t++) {
        const p = part.pos.slice(t * 9, t * 9 + 9)
        const e1 = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], e2 = [p[6] - p[0], p[7] - p[1], p[8] - p[2]]
        const c = vcross(e1, e2)
        const a2 = vlen(c)
        if (a2 < 1e-12) continue
        tris.push({ p, uv: part.uv.slice(t * 6, t * 6 + 6), n: part.nrm ? part.nrm.slice(t * 9, t * 9 + 9) : null, fn: vscale(c, 1 / a2), partId, cosCrease, part })
      }
    })
    const q = (x) => Math.round(x * 1e5)
    const byPos = new Map()
    tris.forEach((tr, ti) => {
      if (tr.n) return
      for (let k = 0; k < 3; k++) {
        const key = `${tr.partId}|${q(tr.p[k * 3])}|${q(tr.p[k * 3 + 1])}|${q(tr.p[k * 3 + 2])}`
        let list = byPos.get(key)
        if (!list) byPos.set(key, (list = []))
        list.push(ti * 3 + k)
      }
    })
    const cornerAngle = (tr, k) => {
      const a = tr.p.slice(k * 3, k * 3 + 3), b = tr.p.slice(((k + 1) % 3) * 3, ((k + 1) % 3) * 3 + 3), c = tr.p.slice(((k + 2) % 3) * 3, ((k + 2) % 3) * 3 + 3)
      return Math.acos(clamp(vdot(vnorm(vsub(b, a)), vnorm(vsub(c, a))), -1, 1))
    }
    for (const tr of tris) {
      if (tr.n) continue
      tr.n = new Array(9)
      for (let k = 0; k < 3; k++) {
        const key = `${tr.partId}|${q(tr.p[k * 3])}|${q(tr.p[k * 3 + 1])}|${q(tr.p[k * 3 + 2])}`
        let sum = [0, 0, 0]
        for (const ref of byPos.get(key)) {
          const other = tris[Math.floor(ref / 3)]
          if (vdot(other.fn, tr.fn) < tr.cosCrease) continue
          sum = vadd(sum, vscale(other.fn, cornerAngle(other, ref % 3)))
        }
        const nn = vlen(sum) > 1e-12 ? vnorm(sum) : tr.fn
        tr.n[k * 3] = nn[0]
        tr.n[k * 3 + 1] = nn[1]
        tr.n[k * 3 + 2] = nn[2]
      }
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (const tr of tris)
      for (let i = 0; i < 9; i++) {
        min[i % 3] = Math.min(min[i % 3], tr.p[i])
        max[i % 3] = Math.max(max[i % 3], tr.p[i])
      }
    const off = ground ? [-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2] : [0, 0, 0]
    const positions = [], normals = [], uvs = [], indices = [], joints = [], weights = []
    const lookup = new Map()
    for (const tr of tris)
      for (let k = 0; k < 3; k++) {
        const px = tr.p[k * 3] + off[0], py = tr.p[k * 3 + 1] + off[1], pz = tr.p[k * 3 + 2] + off[2]
        const nx = tr.n[k * 3], ny = tr.n[k * 3 + 1], nz = tr.n[k * 3 + 2]
        const u = tr.uv[k * 2], v = tr.uv[k * 2 + 1]
        const jw = opts.skinned ? { j: [tr.part.jointIndex, 0, 0, 0], w: [1, 0, 0, 0] } : null
        const key = `${q(px)}|${q(py)}|${q(pz)}|${Math.round(nx * 2000)}|${Math.round(ny * 2000)}|${Math.round(nz * 2000)}|${q(u)}|${q(v)}` + (jw ? `|${jw.j[0]}` : '')
        let index = lookup.get(key)
        if (index === undefined) {
          index = positions.length / 3
          lookup.set(key, index)
          positions.push(px, py, pz)
          const nl = Math.hypot(nx, ny, nz) || 1
          normals.push(nx / nl, ny / nl, nz / nl)
          uvs.push(u, v)
          if (jw) {
            joints.push(...jw.j)
            weights.push(...jw.w)
          }
        }
        indices.push(index)
      }
    // welding can collapse a sliver
    const clean = []
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2]
      if (a !== b && b !== c && a !== c) clean.push(a, b, c)
    }
    return {
      name: this.name,
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: positions.length / 3 > 65535 ? new Uint32Array(clean) : new Uint16Array(clean),
      joints: opts.skinned ? new Uint8Array(joints) : null,
      weights: opts.skinned ? new Float32Array(weights) : null
    }
  }
}

const io = new NodeIO()

/**
 * primitives: [{ geo: { positions, normals?, uvs?, indices?, joints?, weights? }, material: MaterialSpec | null }]
 * MaterialSpec: { name, baseColorFactor?, metallic?, roughness?, emissiveFactor?, doubleSided?,
 *                 baseColor?: { png, name }, metallicRoughness?, emissive?, normal? }
 * skeleton: { joints: [{ name, parent (index or -1), t: [x, y, z], r?: quat }] }, parents before children
 * animations: [{ name, channels: [{ joint, path, times: number[], values: number[][] }] }]
 */
function buildDocument({ name, primitives, skeleton = null, animations = [] }) {
  const doc = new Document()
  doc.getRoot().getAsset().generator = GENERATOR
  const buffer = doc.createBuffer()
  const texCache = new Map()
  const texture = (spec) => {
    if (!spec) return null
    let t = texCache.get(spec.png)
    if (!t) {
      t = doc.createTexture(spec.name).setImage(new Uint8Array(spec.png)).setMimeType(spec.mime ?? 'image/png')
      texCache.set(spec.png, t)
    }
    return t
  }
  const matCache = new Map()
  const material = (spec) => {
    if (!spec) return null
    let m = matCache.get(spec)
    if (m) return m
    m = doc.createMaterial(spec.name)
    m.setBaseColorFactor(spec.baseColorFactor ?? [1, 1, 1, 1])
    m.setMetallicFactor(spec.metallic ?? 1)
    m.setRoughnessFactor(spec.roughness ?? 1)
    if (spec.doubleSided) m.setDoubleSided(true)
    if (spec.baseColor) m.setBaseColorTexture(texture(spec.baseColor))
    if (spec.metallicRoughness) m.setMetallicRoughnessTexture(texture(spec.metallicRoughness))
    if (spec.normal) m.setNormalTexture(texture(spec.normal))
    if (spec.emissive) {
      m.setEmissiveTexture(texture(spec.emissive))
      m.setEmissiveFactor(spec.emissiveFactor ?? [1, 1, 1])
    } else if (spec.emissiveFactor) m.setEmissiveFactor(spec.emissiveFactor)
    matCache.set(spec, m)
    return m
  }
  const mesh = doc.createMesh(name)
  for (const { geo, material: mat } of primitives) {
    const prim = doc.createPrimitive()
    prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(geo.positions).setBuffer(buffer))
    if (geo.normals) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(geo.normals).setBuffer(buffer))
    if (geo.uvs) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(geo.uvs).setBuffer(buffer))
    if (geo.joints) {
      prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(geo.joints).setBuffer(buffer))
      prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(geo.weights).setBuffer(buffer))
    }
    if (geo.indices) prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(geo.indices).setBuffer(buffer))
    const m = material(mat)
    if (m) prim.setMaterial(m)
    mesh.addPrimitive(prim)
  }
  const scene = doc.createScene('Scene')
  doc.getRoot().setDefaultScene(scene)
  const meshNode = doc.createNode(name).setMesh(mesh)
  scene.addChild(meshNode)
  if (skeleton) {
    const nodes = skeleton.joints.map((j) => doc.createNode(j.name).setTranslation(j.t).setRotation(j.r ?? qI()))
    const world = []
    skeleton.joints.forEach((j, i) => {
      const local = m4fromTRS(j.t, j.r ?? qI())
      if (j.parent < 0) {
        scene.addChild(nodes[i])
        world.push(local)
      } else {
        nodes[j.parent].addChild(nodes[i])
        world.push(m4mul(world[j.parent], local))
      }
    })
    const ibm = new Float32Array(nodes.length * 16)
    world.forEach((w, i) => ibm.set(m4invert(w), i * 16))
    const skin = doc.createSkin('Armature')
    for (const n of nodes) skin.addJoint(n)
    skin.setSkeleton(nodes[0])
    skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer))
    meshNode.setSkin(skin)
    for (const anim of animations) {
      const a = doc.createAnimation(anim.name)
      for (const ch of anim.channels) {
        const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(ch.times)).setBuffer(buffer)
        const flat = new Float32Array(ch.values.flat())
        const output = doc.createAccessor().setType(ch.path === 'rotation' ? 'VEC4' : 'VEC3').setArray(flat).setBuffer(buffer)
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR')
        const channel = doc.createAnimationChannel().setTargetNode(nodes[ch.joint]).setTargetPath(ch.path).setSampler(sampler)
        a.addSampler(sampler).addChannel(channel)
      }
    }
  }
  return doc
}

async function measureGLB(bytes) {
  const doc = await io.readBinary(bytes)
  const root = doc.getRoot()
  let triangles = 0, vertices = 0, primitives = 0
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const node of root.listNodes()) {
    const mesh = node.getMesh()
    if (!mesh) continue
    const wm = node.getWorldMatrix()
    for (const prim of mesh.listPrimitives()) {
      primitives++
      const pos = prim.getAttribute('POSITION')
      const idx = prim.getIndices()
      vertices += pos.getCount()
      triangles += (idx ? idx.getCount() : pos.getCount()) / 3
      const el = [0, 0, 0]
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el)
        const p = m4point(wm, el)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], p[k])
          max[k] = Math.max(max[k], p[k])
        }
      }
    }
  }
  const textures = root.listTextures().map((t) => {
    const size = t.getSize()
    return { name: t.getName(), mime: t.getMimeType(), width: size?.[0] ?? 0, height: size?.[1] ?? 0, bytes: t.getImage()?.byteLength ?? 0 }
  })
  const round = (v) => v.map((x) => Math.round(x * 1e4) / 1e4)
  return {
    bytes: bytes.byteLength,
    triangles,
    vertices,
    primitives,
    meshes: root.listMeshes().length,
    nodes: root.listNodes().length,
    materials: root.listMaterials().length,
    textures,
    skins: root.listSkins().length,
    joints: root.listSkins().reduce((n, s) => n + s.listJoints().length, 0),
    animations: root.listAnimations().map((a) => {
      let duration = 0
      for (const s of a.listSamplers()) duration = Math.max(duration, s.getInput().getMax([0])[0])
      return { name: a.getName(), duration: Math.round(duration * 1000) / 1000, channels: a.listChannels().length }
    }),
    bounds: { min: round(min), max: round(max) },
    size: round([max[0] - min[0], max[1] - min[1], max[2] - min[2]])
  }
}

const reports = []
async function emit(dir, file, doc) {
  const bytes = await io.writeBinary(doc)
  const report = await validateBytes(bytes, { uri: file, format: 'glb', maxIssues: 0, writeTimestamp: false })
  const { numErrors, numWarnings, numInfos, numHints, messages } = report.issues
  const stats = await measureGLB(bytes)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, file), bytes)
  const row = { file: relative(ROOT, join(dir, file)).replaceAll('\\', '/'), ...stats, validation: { errors: numErrors, warnings: numWarnings, infos: numInfos, hints: numHints } }
  reports.push(row)
  const codes = [...new Set(messages.map((m) => `${['E', 'W', 'I', 'H'][m.severity]}:${m.code}`))]
  if (codes.length) console.log(`  ${file}: ${codes.join(', ')}`)
  if (numErrors > 0) {
    for (const m of messages.filter((x) => x.severity === 0).slice(0, 10)) console.error(`    ERROR ${m.code} ${m.pointer ?? ''} ${m.message}`)
    throw new Error(`${file}: gltf-validator reported ${numErrors} error(s)`)
  }
  return row
}

function atlasMaterial(name, enc) {
  const spec = {
    name,
    metallic: 1,
    roughness: 1,
    baseColor: { png: enc.baseColor, mime: enc.baseColorMime, name: `${name}_BaseColor` },
    metallicRoughness: { png: enc.metallicRoughness, name: `${name}_MetallicRoughness` }
  }
  if (enc.emissive) spec.emissive = { png: enc.emissive, name: `${name}_Emissive` }
  if (enc.normal) spec.normal = { png: enc.normal, mime: enc.normalMime, name: `${name}_Normal` }
  return spec
}

// demo models: each builder returns { model, atlas, skeleton?, animations?, encode? }

const DEMO = []
const demo = (meta, build) => DEMO.push({ meta, build })

// wooden crate

demo(
  {
    slug: 'wooden-crate',
    name: { zh: '木箱', en: 'Wooden Crate', ja: '木箱' },
    category: 'prop',
    keywords: { zh: ['木箱', '箱子', '板条箱', '货箱', '道具'], en: ['crate', 'box', 'wooden box', 'cargo', 'container', 'prop'], ja: ['木箱', '箱', 'コンテナ', '小道具'] }
  },
  async () => {
    const S = 0.8, B = 0.085
    const atlas = new Atlas(1024)
    const planks = atlas.tile('planks', [0, 0, 512, 512], pPlanks({ count: 5, axis: 'v', seed: 11, wood: { base: '#c08a4f', dark: '#8a5a2b', light: '#dcaa6c' }, gap: 0.03 }))
    const lid = atlas.tile('lid', [512, 0, 512, 512], pPlanks({ count: 5, axis: 'u', seed: 12, wood: { base: '#c79256', dark: '#8f5e2e', light: '#e0b074' }, gap: 0.03 }))
    const beam = atlas.tile('beam', [0, 512, 1024, 256], pWood({ base: '#8f5f31', dark: '#5f3c1c', light: '#b07a45', axis: 'u', seed: 13, scale: 1.4 }))
    const iron = atlas.tile('iron', [0, 768, 512, 256], pMetal({ base: '#6d727b', dark: '#33363c', seed: 14, rough: 0.5, wear: 0.9 }))
    const rng = rngOf(101)
    const m = new Model('WoodenCrate')
    const inset = 0.035
    m.add(box(S - inset * 2, S - inset * 2, S - inset * 2, { uv: planks.map, faces: { py: lid.map, ny: lid.map } }).move(0, S / 2, 0))
    const beamUV = (grain) => ({ tile: beam, size: 0.9, grain, rng })
    const h = S / 2 - B / 2
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.add(box(B, S, B, { bevel: 0.008, uv: beamUV('y') }).move(sx * h, S / 2, sz * h))
    for (const y of [B / 2, S - B / 2]) {
      for (const sz of [-1, 1]) m.add(box(S - 2 * B, B, B, { bevel: 0.008, uv: beamUV('x') }).move(0, y, sz * h))
      for (const sx of [-1, 1]) m.add(box(B, B, S - 2 * B, { bevel: 0.008, uv: beamUV('z') }).move(sx * h, y, 0))
    }
    const inner = S - 2 * B
    const diagLen = Math.hypot(inner, inner) + 0.04
    for (let side = 0; side < 4; side++) {
      const brace = box(diagLen, B * 0.9, 0.03, { bevel: 0.006, uv: beamUV('x') })
        .rz(side % 2 === 0 ? 45 : -45)
        .move(0, S / 2, S / 2 - inset - 0.015 + 0.012)
        .ry(side * 90)
      m.add(brace)
    }
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        for (const y of [0.05, S - 0.05]) {
          m.add(box(B + 0.02, 0.1, B + 0.02, { bevel: 0.006, uv: { tile: iron, size: 0.3, grain: 'y', rng } }).move(sx * (h + 0.002), y, sz * (h + 0.002)))
        }
    return { model: m, atlas }
  }
)

// barrel

demo(
  {
    slug: 'barrel',
    name: { zh: '木桶', en: 'Barrel', ja: '木の樽' },
    category: 'prop',
    keywords: { zh: ['木桶', '酒桶', '桶', '橡木桶', '道具'], en: ['barrel', 'cask', 'keg', 'wine barrel', 'prop'], ja: ['樽', 'ワイン樽', '小道具'] }
  },
  async () => {
    const H = 0.95, rEnd = 0.28, rMid = 0.36, wall = 0.03, lidDrop = 0.035
    const atlas = new Atlas(1024)
    const staves = atlas.tile('staves', [0, 0, 1024, 512], pPlanks({ count: 16, axis: 'v', seed: 21, nails: false, gap: 0.06, tint: 0.2, wood: { base: '#a8703a', dark: '#6f4520', light: '#c98f52' } }))
    const lidT = atlas.tile('lid', [0, 512, 384, 384], pPlanks({ count: 5, axis: 'u', seed: 22, nails: false, gap: 0.03, wood: { base: '#b07a42', dark: '#77491f', light: '#cf9a5c' } }))
    const hoop = atlas.tile('hoop', [384, 512, 640, 128], pMetal({ base: '#7b8089', dark: '#3a3d44', seed: 23, rough: 0.45, wear: 0.8 }))
    const endGrain = atlas.tile('endgrain', [384, 640, 640, 128], pWood({ base: '#8a5a2c', dark: '#5a3817', light: '#a8733c', axis: 'v', seed: 24, scale: 2 }))
    const rAt = (t) => rEnd + (rMid - rEnd) * Math.pow(Math.sin(Math.PI * clamp(t)), 0.85)
    const m = new Model('Barrel')
    const SEG = 28
    const side = []
    const ROWS = 12
    for (let i = 0; i <= ROWS; i++) side.push([rAt(i / ROWS), (i / ROWS) * H])
    m.add(lathe(side, { segs: SEG, uv: staves.map, creaseDeg: 50 }))
    const rim = [[rEnd, H], [rEnd - wall, H], [rEnd - wall, H - lidDrop]]
    m.add(lathe(rim, { segs: SEG, uv: endGrain.map }))
    m.add(lathe([[rEnd - wall, lidDrop], [rEnd - wall, 0], [rEnd, 0]], { segs: SEG, uv: endGrain.map }))
    m.add(disc(rEnd - wall, SEG, lidT.map).move(0, H - lidDrop, 0))
    m.add(disc(rEnd - wall, SEG, lidT.map).rx(180).move(0, lidDrop, 0))
    const hoopW = 0.05, proud = 0.007
    for (const t of [0.1, 0.3, 0.7, 0.9]) {
      const y0 = t * H - hoopW / 2, y1 = t * H + hoopW / 2
      const r0 = rAt(y0 / H), r1 = rAt(y1 / H)
      m.add(lathe([[r0, y0], [r0 + proud, y0], [r1 + proud, y1], [r1, y1]], { segs: SEG, uv: hoop.map }))
      const rv = sphere(0.011, 8, 4, hoop.sub(0.4, 0.4, 0.6, 0.6)).scale(1, 1, 0.6).move(0, t * H, rAt(t) + proud).ry(18)
      m.add(rv)
    }
    const bung = cylinder(0.03, 0.026, 0.03, 12, endGrain.sub(0, 0, 0.3, 1), lidT.sub(0.3, 0.3, 0.7, 0.7)).rx(90).move(0, H * 0.5, rMid - 0.006).ry(-40)
    m.add(bung)
    return { model: m, atlas }
  }
)

// helpers of the builders

/** Rotation taking +Y to `dir`. */
function alignY(dir) {
  const y = vnorm(dir)
  const ref = Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  const x = vnorm(vcross(y, ref))
  const z = vcross(x, y)
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1]
}
function limb(a, b, ra, rb, segs, uvSide, uvCap = uvSide, caps = 'both') {
  const d = vsub(b, a)
  return cylinder(ra, rb, vlen(d), segs, uvSide, uvCap, caps).xf(alignY(d)).move(a[0], a[1], a[2])
}
function spline(points, n) {
  const out = []
  const m = points.length
  for (let i = 0; i < n; i++) {
    const f = (i / (n - 1)) * (m - 1)
    const k = Math.min(m - 2, Math.floor(f)), t = f - k
    const p0 = points[Math.max(0, k - 1)], p1 = points[k], p2 = points[k + 1], p3 = points[Math.min(m - 1, k + 2)]
    const q = []
    for (let c = 0; c < p1.length; c++) {
      q.push(0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t))
    }
    out.push(q)
  }
  return out
}
/** For long round parts: v (length) → U of a wood tile. */
const alongGrain = (tile, rng, lenFrac = 0.8, widthFrac = 0.3) => {
  const ou = rng() * (1 - lenFrac), ov = rng() * (1 - widthFrac)
  return (u, v) => tile.map(ou + v * lenFrac, ov + u * widthFrac)
}
/** Patch around the tile centre, for small solid-colour parts. */
const swatch = (tile, k = 0.3) => tile.sub(0.5 - k / 2, 0.5 - k / 2, 0.5 + k / 2, 0.5 + k / 2)

// sword

demo(
  {
    slug: 'sword',
    name: { zh: '长剑', en: 'Longsword', ja: 'ロングソード' },
    category: 'weapon',
    keywords: { zh: ['剑', '长剑', '宝剑', '武器', '骑士剑', '刀剑'], en: ['sword', 'longsword', 'blade', 'weapon', 'knight sword'], ja: ['剣', 'ソード', '刀', '武器'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const steel = hex('#d3dae2'), steelDark = hex('#8792a0')
    const blade = atlas.tile('blade', [0, 0, 256, 1024], (u, v, o) => {
      const x = Math.abs(u - 0.5) * 2 // 0 centre, 1 edge
      const brush = perlin3(u * 60, v * 4, 0.5, 31) * 0.5 + 0.5
      const blotch = fbm3(u * 3, v * 10, 1.5, 32, 3) * 0.5 + 0.5
      let t = 0.72 + 0.12 * (brush - 0.5) + 0.2 * (blotch - 0.5)
      // fuller: a dark groove with a bright rim, fading towards the tip
      const fade = 1 - smoothstep(0.7, 0.8, v)
      const groove = (1 - smoothstep(0.1, 0.16, x)) * fade
      const rimL = Math.exp(-Math.pow((x - 0.17) / 0.035, 2)) * fade
      t = t - 0.3 * groove + 0.25 * rimL
      t += 0.3 * smoothstep(0.62, 0.95, x)
      const c = cmix(steelDark, steel, clamp(t))
      o.r = c[0] * (0.96 + 0.04 * t)
      o.g = c[1] * (0.97 + 0.03 * t)
      o.b = c[2]
      o.rough = clamp(0.22 + 0.2 * groove + 0.12 * (1 - blotch))
      o.metal = 1
    })
    const gold = atlas.tile('gold', [256, 0, 384, 384], pMetal({ base: '#e9bd55', dark: '#8f6a22', seed: 33, rough: 0.3, wear: 0.5 }))
    const leatherA = hex('#6b2f25'), leatherB = hex('#3b1712')
    const leather = atlas.tile('leather', [256, 384, 384, 384], (u, v, o) => {
      const s = fract(v * 10 + u * 1.0)
      const edge = Math.min(s, 1 - s)
      const n = fbm3(u * 14, v * 14, 0.5, 34, 3) * 0.5 + 0.5
      const c = cmul(cmix(leatherB, leatherA, 0.35 + 0.65 * n), 0.5 + 0.5 * smoothstep(0, 0.16, edge))
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.78
      o.metal = 0
    })
    const gem = atlas.tile('gem', [640, 0, 128, 128], pGradient({ stops: ['#0c5a8a', '#22d3ee', '#c8fbff'], seed: 35, rough: 0.08, mottling: 0.02 }))
    const m = new Model('Sword')
    m.add(lathe([[0, 0], [0.016, 0.002], [0.029, 0.014], [0.031, 0.027], [0.024, 0.042], [0.014, 0.05], [0.012, 0.056]], { segs: 14, uv: swatch(gold, 0.6), creaseDeg: 50 }))
    m.add(lathe([[0.0135, 0.054], [0.0165, 0.1], [0.017, 0.14], [0.0145, 0.2]], { segs: 12, uv: leather.map }))
    const gy = 0.215
    m.add(box(0.07, 0.04, 0.046, { bevel: 0.01, segs: 2, uv: swatch(gold, 0.5) }).move(0, gy, 0))
    for (const s of [-1, 1]) {
      m.add(limb([s * 0.03, gy, 0], [s * 0.13, gy - 0.012, 0], 0.014, 0.0095, 10, swatch(gold, 0.7)))
      m.add(sphere(0.016, 10, 6, swatch(gold, 0.4)).move(s * 0.136, gy - 0.013, 0))
    }
    m.add(sphere(0.011, 10, 6, gem.map).scale(1, 1, 0.6).move(0, gy, 0.023))
    m.add(sphere(0.011, 10, 6, gem.map).scale(1, 1, 0.6).move(0, gy, -0.023))
    // blade: hexagonal section lofted to a point
    const y0 = gy + 0.016, y1 = 1.04, L = y1 - y0
    const section = (y, w, t) => {
      const f = w * 0.18
      // counter-clockwise seen from +Y
      return [[-f, y, t / 2], [f, y, t / 2], [w / 2, y, 0], [f, y, -t / 2], [-f, y, -t / 2], [-w / 2, y, 0]]
    }
    const rings = [section(y0, 0.058, 0.011), section(y0 + L * 0.45, 0.054, 0.0095), section(y0 + L * 0.82, 0.046, 0.007), section(y0 + L * 0.93, 0.03, 0.005)]
    const tip = [0, y1, 0]
    rings.push([tip, tip, tip, tip, tip, tip])
    const bl = loft(rings, blade.map, 'start').crease(25)
    bl.reUV((p0, p1, p2) => [p0, p1, p2].map((p) => blade.map(0.5 + p[0] / 0.062, clamp((p[1] - y0) / L))))
    m.add(bl)
    return { model: m, atlas }
  }
)

// shield

demo(
  {
    slug: 'shield',
    name: { zh: '骑士盾', en: 'Knight Shield', ja: '騎士の盾' },
    category: 'weapon',
    keywords: { zh: ['盾', '盾牌', '骑士盾', '防具', '武器'], en: ['shield', 'knight shield', 'heater shield', 'armor', 'weapon'], ja: ['盾', 'シールド', '防具', '武器'] }
  },
  async () => {
    const W = 0.56, H = 0.72, T = 0.024, y0 = 0.33
    const hw = (y) => (y >= y0 ? W / 2 : (W / 2) * Math.pow(Math.cos(((y0 - y) / y0) * Math.PI * 0.5), 0.72))
    const bend = (x) => -0.75 * x * x
    const atlas = new Atlas(1024)
    const blue = hex('#2a4fb0'), blueDark = hex('#1b2f73'), cream = hex('#f1e3b8'), rimC = hex('#c9ced6'), rimD = hex('#6a707a')
    const px = 1 / 800
    const front = atlas.tile('front', [0, 0, 640, 832], (u, v, o) => {
      const x = (u - 0.5) * W, y = v * H
      const half = hw(y)
      const d = Math.min(half - Math.abs(x), H - y)
      const n = fbm3(u * 6, v * 6, 0.5, 41, 4)
      let c = cmix(blueDark, blue, 0.55 + 0.45 * smoothstep(0, 0.6, v) + 0.12 * n)
      const chev = Math.abs(y - (0.5 * H - Math.abs(x) * 0.95))
      const aChev = 1 - smoothstep(0.042, 0.042 + px * 2, chev)
      c = cmix(c, cmul(cream, 0.93 + 0.07 * n), aChev)
      const chev2 = Math.abs(y - (0.36 * H - Math.abs(x) * 0.95))
      c = cmix(c, cmul(cream, 0.93 + 0.07 * n), 1 - smoothstep(0.014, 0.014 + px * 2, chev2))
      c = cmul(c, 1 - 0.1 * smoothstep(0.2, 0.7, fbm3(u * 14, v * 14, 2.5, 42, 3) * 0.5 + 0.5))
      o.rough = 0.5
      o.metal = 0
      const rimW = 0.034
      const aRim = 1 - smoothstep(rimW, rimW + px * 2, d)
      if (aRim > 0) {
        const br = perlin3(u * 5, v * 70, 1.5, 43) * 0.5 + 0.5
        let rc = cmix(rimD, rimC, 0.55 + 0.3 * (br - 0.5) + 0.3 * n)
        rc = cmul(rc, 0.75 + 0.25 * smoothstep(0, rimW * 0.35, d) * (1 - 0.5 * smoothstep(rimW * 0.7, rimW, d)))
        c = cmix(c, rc, aRim)
        o.rough = lerp(o.rough, 0.38, aRim)
        o.metal = aRim
      }
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
    })
    let riv = ''
    const P = (x, y) => [(0.5 + x / W) * 640, (1 - y / H) * 832]
    const rivet = (x, y) => {
      const [cx, cy] = P(x, y)
      riv += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="#4b5058"/><circle cx="${(cx - 1.5).toFixed(1)}" cy="${(cy - 1.5).toFixed(1)}" r="4.5" fill="#e6eaf0"/>`
    }
    for (let i = 0; i <= 6; i++) rivet(lerp(-W / 2 + 0.017, W / 2 - 0.017, i / 6), H - 0.017)
    for (const s of [-1, 1]) for (const yy of [0.6, 0.48, 0.36, 0.25, 0.15, 0.07]) rivet(s * (hw(yy) - 0.017), yy)
    await atlas.svg(front, riv, { rough: 0.3, metal: 1 })
    const back = atlas.tile('back', [640, 0, 384, 512], pPlanks({ count: 5, axis: 'v', seed: 44, nails: false, wood: { base: '#8e6238', dark: '#56361a', light: '#a97a47' }, gap: 0.04 }))
    const steelT = atlas.tile('steel', [640, 512, 384, 256], pMetal({ base: '#c9ced6', dark: '#6a707a', seed: 45, rough: 0.35 }))
    const leather = atlas.tile('leather', [640, 768, 384, 256], pPaint({ base: '#5a3020', seed: 46, rough: 0.8, mottling: 0.25, shade: 0 }))
    const m = new Model('Shield')
    const R = 18, C = 10
    const pt = (i, j, z) => {
      const y = (j / R) * H
      const x = (i / C * 2 - 1) * hw(y)
      return [x, y, bend(x) + z]
    }
    const face = new Part().crease(60), backP = new Part().crease(60), rim = new Part().crease(60)
    const fu = (p) => front.map(0.5 + p[0] / W, p[1] / H)
    const bu = (p) => back.map(0.5 - p[0] / W, p[1] / H)
    for (let j = 0; j < R; j++)
      for (let i = 0; i < C; i++) {
        const a = pt(i, j, T / 2), b = pt(i + 1, j, T / 2), c = pt(i + 1, j + 1, T / 2), d = pt(i, j + 1, T / 2)
        face.quad(a, b, c, d, fu(a), fu(b), fu(c), fu(d))
        const a2 = pt(i, j, -T / 2), b2 = pt(i + 1, j, -T / 2), c2 = pt(i + 1, j + 1, -T / 2), d2 = pt(i, j + 1, -T / 2)
        backP.quad(b2, a2, d2, c2, bu(b2), bu(a2), bu(d2), bu(c2))
      }
    const ru = (t, k) => steelT.map(t, 0.1 + 0.2 * k)
    for (let j = 0; j < R; j++) {
      const t0 = j / R, t1 = (j + 1) / R
      // right edge (i = C), outside is +X
      rim.quad(pt(C, j, T / 2), pt(C, j, -T / 2), pt(C, j + 1, -T / 2), pt(C, j + 1, T / 2), ru(t0, 1), ru(t0, 0), ru(t1, 0), ru(t1, 1))
      rim.quad(pt(0, j, -T / 2), pt(0, j, T / 2), pt(0, j + 1, T / 2), pt(0, j + 1, -T / 2), ru(t0, 0), ru(t0, 1), ru(t1, 1), ru(t1, 0))
    }
    for (let i = 0; i < C; i++) {
      const t0 = i / C, t1 = (i + 1) / C
      rim.quad(pt(i, R, T / 2), pt(i + 1, R, T / 2), pt(i + 1, R, -T / 2), pt(i, R, -T / 2), ru(t0, 1), ru(t1, 1), ru(t1, 0), ru(t0, 0))
    }
    m.add(face, backP, rim)
    const bossY = 0.44
    m.add(lathe([[0.075, 0], [0.075, 0.006], [0.058, 0.012], [0.05, 0.03], [0.03, 0.045], [0, 0.05]], { segs: 20, uv: swatch(steelT, 0.8), creaseDeg: 40 }).rx(90).move(0, bossY, T / 2 - 0.002))
    const strap = (x0, x1, y, depth, r, widen) => {
      const pts = []
      for (let i = 0; i <= 8; i++) {
        const t = i / 8
        const x = lerp(x0, x1, t)
        pts.push([x, y, bend(x) - T / 2 + 0.004 - depth * Math.sin(t * Math.PI)])
      }
      return tube(pts, r, 8, (u, v) => leather.map(0.1 + v * 0.8, 0.2 + u * 0.5)).move(0, -y, 0).scale(1, widen, 1).move(0, y, 0)
    }
    m.add(strap(-0.2, -0.03, 0.46, 0.07, 0.008, 4.5))
    const grip = []
    for (let i = 0; i <= 8; i++) {
      const t = i / 8
      grip.push([0.13, lerp(0.36, 0.56, t), bend(0.13) - T / 2 + 0.004 - 0.05 * Math.pow(Math.sin(t * Math.PI), 0.6)])
    }
    m.add(tube(grip, 0.012, 8, (u, v) => leather.map(0.1 + v * 0.8, 0.2 + u * 0.5)))
    return { model: m, atlas }
  }
)

function pFabric({ base = '#b8413a', seed = 1, rough = 0.9, weave = 90 } = {}) {
  const cb = hex(base)
  return (u, v, o) => {
    const w = 0.5 + 0.25 * Math.sin(u * weave * TAU) * Math.sin(v * weave * TAU)
    const n = fbm3(u * 5, v * 5, 0.5, seed, 3)
    const k = 0.86 + 0.2 * w + 0.1 * n
    o.r = cb[0] * k
    o.g = cb[1] * k
    o.b = cb[2] * k
    o.rough = rough
    o.metal = 0
  }
}

demo(
  {
    slug: 'chair',
    name: { zh: '木椅', en: 'Wooden Chair', ja: '木の椅子' },
    category: 'furniture',
    keywords: { zh: ['椅子', '木椅', '座椅', '家具', '餐椅'], en: ['chair', 'wooden chair', 'seat', 'furniture', 'dining chair'], ja: ['椅子', 'いす', 'チェア', '家具'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const wood = atlas.tile('wood', [0, 0, 1024, 512], pWood({ base: '#a8713d', dark: '#6e4420', light: '#c79156', axis: 'u', seed: 51, scale: 1.2 }))
    const fabric = atlas.tile('fabric', [0, 512, 512, 512], pFabric({ base: '#b4433b', seed: 52 }))
    const brass = atlas.tile('brass', [512, 512, 256, 256], pMetal({ base: '#d9b25a', dark: '#8a6a26', seed: 53, rough: 0.35 }))
    const rng = rngOf(501)
    const W = (grain) => ({ tile: wood, size: 0.7, grain, rng })
    const m = new Model('Chair')
    const seatY = 0.44, sw = 0.44, sd = 0.42, leg = 0.04
    const lx = sw / 2 - leg / 2 - 0.01, lz = sd / 2 - leg / 2 - 0.01
    for (const s of [-1, 1]) m.add(box(leg, seatY, leg, { bevel: 0.006, uv: W('y') }).move(s * lx, seatY / 2, lz))
    for (const s of [-1, 1]) m.add(box(leg, seatY, leg, { bevel: 0.006, uv: W('y') }).move(s * lx, seatY / 2, -lz))
    const ay = seatY - 0.035
    for (const s of [-1, 1]) {
      m.add(box(sw - 2 * leg - 0.02, 0.06, 0.02, { uv: W('x') }).move(0, ay, s * lz))
      m.add(box(0.02, 0.06, sd - 2 * leg - 0.02, { uv: W('z') }).move(s * lx, ay, 0))
    }
    for (const s of [-1, 1]) m.add(box(0.022, 0.028, sd - 2 * leg - 0.02, { bevel: 0.005, uv: W('z') }).move(s * lx, 0.16, 0))
    m.add(box(sw - 2 * leg - 0.02, 0.028, 0.022, { bevel: 0.005, uv: W('x') }).move(0, 0.16, 0))
    m.add(box(sw, 0.03, sd, { bevel: 0.008, uv: W('z') }).move(0, seatY + 0.015, 0))
    m.add(box(sw - 0.05, 0.05, sd - 0.06, { bevel: 0.022, segs: 3, uv: fabric.map }).move(0, seatY + 0.03 + 0.022, 0.005))
    // backrest: built upright, then raked 9° about the seat line
    const back = []
    const bh = 0.5
    for (const s of [-1, 1]) back.push(box(leg, bh, leg, { bevel: 0.006, uv: W('y') }).move(s * lx, bh / 2, 0))
    back.push(box(sw - leg - 0.02, 0.1, 0.026, { bevel: 0.01, segs: 2, uv: W('x') }).move(0, bh - 0.06, 0))
    back.push(box(sw - 2 * leg - 0.02, 0.04, 0.022, { bevel: 0.005, uv: W('x') }).move(0, 0.13, 0))
    for (const x of [-0.1, 0, 0.1]) back.push(box(0.05, bh - 0.06 - 0.13, 0.014, { bevel: 0.004, uv: W('y') }).move(x, (bh - 0.06 + 0.13) / 2, 0))
    for (const s of [-1, 1]) back.push(sphere(0.022, 10, 6, swatch(brass, 0.5)).move(s * lx, bh + 0.012, 0))
    for (const p of back) m.add(p.rx(-9).move(0, seatY - 0.01, -lz))
    return { model: m, atlas }
  }
)

// table

demo(
  {
    slug: 'table',
    name: { zh: '木桌', en: 'Wooden Table', ja: '木のテーブル' },
    category: 'furniture',
    keywords: { zh: ['桌子', '木桌', '餐桌', '书桌', '家具'], en: ['table', 'wooden table', 'desk', 'dining table', 'furniture'], ja: ['テーブル', '机', '家具'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const top = atlas.tile('top', [0, 0, 1024, 600], pPlanks({ count: 5, axis: 'u', seed: 61, gap: 0.02, nails: false, ends: 0, wood: { base: '#8a5a34', dark: '#553319', light: '#a87648', scale: 0.9 } }))
    const wood = atlas.tile('wood', [0, 600, 768, 424], pWood({ base: '#7a4d2b', dark: '#4a2b14', light: '#96663c', axis: 'u', seed: 62, scale: 1.3 }))
    const brass = atlas.tile('brass', [768, 600, 256, 256], pMetal({ base: '#d9b25a', dark: '#8a6a26', seed: 63, rough: 0.35 }))
    const rng = rngOf(601)
    const W = (grain) => ({ tile: wood, size: 0.9, grain, rng })
    const m = new Model('Table')
    const TW = 1.2, TD = 0.7, TH = 0.75, topT = 0.045
    m.add(box(TW, topT, TD, { bevel: 0.01, segs: 2, uv: W('x'), faces: { py: top.map } }).move(0, TH - topT / 2, 0))
    const lx = TW / 2 - 0.09, lz = TD / 2 - 0.08
    const blockH = 0.13, legTop = TH - topT - blockH
    const profile = [[0, 0], [0.02, 0], [0.026, 0.012], [0.026, 0.03], [0.02, 0.05], [0.027, 0.085], [0.034, 0.13], [0.03, 0.2], [0.023, 0.32], [0.025, 0.42], [0.034, 0.5], [0.029, 0.535], [0.036, 0.56], [0.036, legTop]]
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        m.add(lathe(profile, { segs: 14, uv: alongGrain(wood, rng, 0.7, 0.25), creaseDeg: 50 }).move(sx * lx, 0, sz * lz))
        m.add(box(0.075, blockH, 0.075, { bevel: 0.006, uv: W('y') }).move(sx * lx, legTop + blockH / 2, sz * lz))
      }
    const ah = 0.1, ay = TH - topT - ah / 2
    for (const s of [-1, 1]) {
      m.add(box(2 * lx - 0.075, ah, 0.022, { uv: W('x') }).move(0, ay, s * (lz + 0.012)))
      m.add(box(0.022, ah, 2 * lz - 0.075, { uv: W('z') }).move(s * (lx + 0.012), ay, 0))
    }
    m.add(box(0.46, 0.075, 0.016, { bevel: 0.006, uv: W('x') }).move(0, ay, lz + 0.012 + 0.016))
    m.add(lathe([[0, 0], [0.008, 0], [0.008, 0.012], [0.017, 0.02], [0.018, 0.03], [0.01, 0.038], [0, 0.04]], { segs: 12, uv: swatch(brass, 0.5), creaseDeg: 50 }).rx(90).move(0, ay, lz + 0.012 + 0.024))
    return { model: m, atlas }
  }
)

// tree

demo(
  {
    slug: 'tree',
    name: { zh: '苹果树', en: 'Apple Tree', ja: 'リンゴの木' },
    category: 'nature',
    keywords: { zh: ['树', '树木', '苹果树', '卡通树', '植物', '自然'], en: ['tree', 'apple tree', 'stylized tree', 'plant', 'nature', 'foliage'], ja: ['木', '樹木', 'リンゴの木', '植物', '自然'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const barkA = hex('#7a5335'), barkB = hex('#4a2f1c'), barkC = hex('#9a6f48')
    const bark = atlas.tile('bark', [0, 0, 512, 512], (u, v, o) => {
      const ridge = ridged3(u * 9 + fbm3(u * 2, v * 3, 0.5, 71, 2) * 0.6, v * 2.2, 1.5, 72, 3)
      const n = fbm3(u * 5, v * 5, 2.5, 73, 3) * 0.5 + 0.5
      const t = clamp(ridge * 0.8 + n * 0.3 - 0.1)
      let c = t < 0.5 ? cmix(barkB, barkA, t * 2) : cmix(barkA, barkC, t * 2 - 1)
      c = cmul(c, 0.72 + 0.28 * smoothstep(0, 0.25, v))
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.92
      o.metal = 0
    })
    // foliage: U picks a hue column, V runs shadow → light
    const leafStops = [hex('#184a25'), hex('#2f7a30'), hex('#55a83a'), hex('#8fcf4a')]
    const leafWarm = [hex('#215226'), hex('#44882e'), hex('#7ab83c'), hex('#b4d955')]
    const leaf = atlas.tile('leaf', [512, 0, 512, 512], (u, v, o) => {
      const stops = leafStops.map((c, i) => cmix(c, leafWarm[i], u))
      const t = clamp(v) * 3
      const i = Math.min(2, Math.floor(t))
      const c = cmix(stops[i], stops[i + 1], t - i)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.85
      o.metal = 0
    })
    const apple = atlas.tile('apple', [0, 512, 256, 256], pGradient({ stops: ['#8e1420', '#d92a2a', '#ff6a4a'], seed: 74, rough: 0.3, mottling: 0.06, scale: 3 }))
    const m = new Model('AppleTree')
    const path = spline([[0, 0, 0], [0.01, 0.15, 0], [0.04, 0.6, 0.02], [0.03, 1.1, 0.05], [-0.03, 1.6, 0.03], [-0.07, 2.05, 0]], 12)
    const radii = spline([[0.2], [0.165], [0.135], [0.12], [0.1], [0.06]], 12).map((r) => r[0])
    const trunk = tube(path, (t) => radii[Math.round(t * 11)], 9, bark.map, 'both').crease(70)
    trunk.warp((p) => {
      const k = 1 - smoothstep(0, 0.3, p[1])
      const a = Math.atan2(p[2], p[0])
      const lobe = 1 + k * (0.45 + 0.35 * Math.cos(a * 4 + 0.6))
      return [p[0] * lobe, p[1], p[2] * lobe]
    })
    m.add(trunk)
    m.add(tube(spline([[0.03, 1.15, 0.04], [0.25, 1.5, 0.1], [0.5, 1.95, 0.12]], 6), (t) => lerp(0.06, 0.03, t), 7, bark.sub(0, 0.3, 0.5, 1), 'none').crease(70))
    m.add(tube(spline([[-0.02, 1.4, 0.02], [-0.25, 1.7, -0.08], [-0.48, 2.05, -0.15]], 6), (t) => lerp(0.055, 0.03, t), 7, bark.sub(0.5, 0.3, 1, 1), 'none').crease(70))
    const rng = rngOf(701)
    const blobs = [
      { c: [0, 2.55, 0], r: [0.95, 0.8, 0.9] },
      { c: [0.62, 2.2, 0.15], r: [0.62, 0.52, 0.6] },
      { c: [-0.6, 2.3, -0.2], r: [0.66, 0.55, 0.62] },
      { c: [0.1, 2.25, 0.62], r: [0.55, 0.48, 0.5] },
      { c: [-0.05, 2.2, -0.62], r: [0.55, 0.46, 0.52] },
      { c: [0.2, 3.1, -0.05], r: [0.55, 0.45, 0.55] }
    ]
    const yMin = 1.7, yMax = 3.55
    const sun = vnorm([0.4, 1, 0.5])
    blobs.forEach((b, bi) => {
      const { part } = icosphere(2)
      part.warp((p) => {
        const k = 1 + 0.16 * perlin3(p[0] * 2.3 + bi * 7, p[1] * 2.3, p[2] * 2.3, 75)
        return [b.c[0] + p[0] * b.r[0] * k, b.c[1] + p[1] * b.r[1] * k, b.c[2] + p[2] * b.r[2] * k]
      })
      part.reUV((p0, p1, p2, n) => {
        const hue = clamp(0.5 + 0.9 * (hash01(Math.round(p0[0] * 97), Math.round(p1[1] * 89), Math.round(p2[2] * 83), 76) - 0.5))
        const lit = vdot(n, sun) * 0.5 + 0.5
        return [p0, p1, p2].map((p) => leaf.map(0.08 + hue * 0.84, clamp(0.05 + 0.5 * ((p[1] - yMin) / (yMax - yMin)) + 0.45 * lit, 0.03, 0.97)))
      })
      m.add(part.crease(0))
    })
    for (let i = 0; i < 9; i++) {
      const b = blobs[i % 5]
      const dir = vnorm([rng.range(-1, 1), rng.range(-0.5, 0.35), rng.range(-0.2, 1)])
      const pos = [b.c[0] + dir[0] * b.r[0] * 0.98, b.c[1] + dir[1] * b.r[1] * 0.98, b.c[2] + dir[2] * b.r[2] * 0.98]
      m.add(sphere(0.075, 10, 6, apple.map).scale(1, 0.92, 1).move(pos[0], pos[1], pos[2]))
    }
    return { model: m, atlas }
  }
)

// rock

demo(
  {
    slug: 'rock',
    name: { zh: '苔藓岩石', en: 'Mossy Rock', ja: '苔むした岩' },
    category: 'nature',
    keywords: { zh: ['岩石', '石头', '石块', '苔藓', '自然', '场景'], en: ['rock', 'stone', 'boulder', 'mossy rock', 'nature', 'environment'], ja: ['岩', '石', '苔', '自然'] }
  },
  async () => {
    const atlas = new Atlas(1024, 512)
    const sA = hex('#5c6068'), sB = hex('#33363d'), sC = hex('#7f838b'), moss = hex('#55802c'), mossD = hex('#2c4f1c')
    // colour is a function of the 3D point, so side wrap and top projection match where they meet
    const stoneAt = (x, y, z, mossBias, o) => {
      const n = fbm3(x * 1.5, y * 1.5, z * 1.5, 81, 5) * 0.5 + 0.5
      const [f1, f2] = worley3(x * 1.15, y * 1.15, z * 1.15, 82)
      const crack = 1 - smoothstep(0.0, 0.035, f2 - f1)
      const strata = 0.5 + 0.5 * Math.sin((y * 3 + fbm3(x, y, z, 83, 2) * 1.6) * TAU)
      const t = clamp(n * 0.8 + strata * 0.16 + 0.04)
      let c = t < 0.5 ? cmix(sB, sA, t * 2) : cmix(sA, sC, t * 2 - 1)
      c = cmul(c, 1 - 0.3 * crack)
      const mn = fbm3(x * 2.4, y * 2.4, z * 2.4, 84, 4)
      const am = smoothstep(0.45, 0.7, mossBias + 0.3 * mn)
      const mc = cmix(mossD, moss, clamp(0.55 + 0.9 * fbm3(x * 5, y * 5, z * 5, 85, 3)))
      c = cmix(c, mc, am)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = lerp(0.86, 0.97, am)
      o.metal = 0
    }
    // U spans 1.25 turns: triangles across the seam stay in the tile
    const TURNS = 1.25
    const side = atlas.tile('side', [0, 0, 768, 512], (u, v, o) => {
      const a = u * TURNS * TAU
      stoneAt(Math.cos(a) * 1.5, v * 2.0, Math.sin(a) * 1.5, v * 0.95 - 0.1, o)
      const k = 0.6 + 0.4 * smoothstep(0, 0.3, v)
      o.r *= k
      o.g *= k
      o.b *= k
    })
    const top = atlas.tile('top', [768, 0, 256, 256], (u, v, o) => stoneAt((u - 0.5) * 3, 2.0, (v - 0.5) * 3, 0.78, o))
    atlas.tile('spare', [768, 256, 256, 256], (u, v, o) => stoneAt(u * 2, 0.4, v * 2, 0, o))
    const m = new Model('MossyRock')
    const rngP = rngOf(801)
    const makeRock = (centre, radii, subdiv, seed, planes) => {
      const { part } = icosphere(subdiv)
      const cuts = []
      for (let i = 0; i < planes; i++) cuts.push({ n: vnorm([rngP.range(-1, 1), rngP.range(-0.2, 1), rngP.range(-1, 1)]), d: rngP.range(0.62, 0.85) })
      part.warp((p) => {
        let q = vscale(p, 1 + 0.22 * fbm3(p[0] * 1.3, p[1] * 1.3, p[2] * 1.3, seed, 3))
        for (const c of cuts) {
          const over = vdot(q, c.n) - c.d
          if (over > 0) q = vsub(q, vscale(c.n, over * 0.9))
        }
        q = [q[0] * radii[0], q[1] * radii[1], q[2] * radii[2]]
        const base = -radii[1] * 0.55
        if (q[1] < base) q[1] = base + (q[1] - base) * 0.05
        return [q[0] + centre[0], q[1] - base + centre[1], q[2] + centre[2]]
      })
      const height = radii[1] * 1.7
      const span = Math.max(radii[0], radii[2]) * 1.3
      part.reUV((p0, p1, p2, n) => {
        const ps = [p0, p1, p2]
        if (n[1] > 0.74) return ps.map((p) => top.map(clamp(0.5 + (p[0] - centre[0]) / (2 * span)), clamp(0.5 + (p[2] - centre[2]) / (2 * span))))
        const us = ps.map((p) => Math.atan2(p[2] - centre[2], p[0] - centre[0]) / TAU + 0.5)
        if (Math.max(...us) - Math.min(...us) > 0.5) for (let i = 0; i < 3; i++) if (us[i] < 0.5) us[i] += 1
        return ps.map((p, i) => side.map(us[i] / TURNS, clamp((p[1] - centre[1]) / height)))
      })
      return part.crease(34)
    }
    m.add(makeRock([0, 0, 0], [0.62, 0.5, 0.5], 3, 85, 7))
    m.add(makeRock([0.62, 0, 0.28], [0.26, 0.2, 0.22], 2, 86, 4))
    m.add(makeRock([-0.5, 0, 0.42], [0.17, 0.13, 0.16], 2, 87, 4))
    return { model: m, atlas }
  }
)

function pPlaster({ base = '#efe3c6', seed = 1 } = {}) {
  const cb = hex(base)
  return (u, v, o) => {
    const n = fbm3(u * 5, v * 5, 0.5, seed, 4)
    const k = 0.94 + 0.08 * n - 0.16 * (1 - smoothstep(0, 0.22, v)) - 0.05 * smoothstep(0.85, 1, v)
    o.r = cb[0] * k
    o.g = cb[1] * k
    o.b = cb[2] * (k - 0.02)
    o.rough = 0.92
    o.metal = 0
  }
}
/** Scalloped roof tiles: rows along U (0 = ridge, 1 = eave), tiles along V. */
function pRoofTiles({ rows = 9, across = 14, base = '#b9553a', dark = '#7c2f20', light = '#d9795a', seed = 1 } = {}) {
  const cb = hex(base), cd = hex(dark), cl = hex(light)
  return (u, v, o) => {
    const ru = u * rows
    let row = Math.floor(ru), fu = ru - row
    let tv = v * across + (row % 2) * 0.5
    let col = Math.floor(tv), fv = tv - col - 0.5
    // below the rounded lower edge the next row shows
    if (fu > 0.55 && Math.hypot(fv / 0.5, (fu - 0.55) / 0.45) > 1) {
      row += 1
      fu = fu - 1
      tv = v * across + (row % 2) * 0.5
      col = Math.floor(tv)
      fv = tv - col - 0.5
    }
    const rnd = hash01(row, col, 0, seed)
    const n = fbm3(u * 20, v * 20, 0.5, seed, 3)
    const t = clamp(0.5 + 0.9 * (rnd - 0.5) + 0.2 * n)
    let c = t < 0.5 ? cmix(cd, cb, t * 2) : cmix(cb, cl, t * 2 - 1)
    const shade = 0.55 + 0.45 * smoothstep(-0.45, 0.2, fu)
    const joint = 0.7 + 0.3 * smoothstep(0.0, 0.07, 0.5 - Math.abs(fv))
    c = cmul(c, shade * joint)
    o.r = c[0]
    o.g = c[1]
    o.b = c[2]
    o.rough = 0.8
    o.metal = 0
  }
}
/** Running bond: `rows` courses along V, `cols` per course along U. */
function pBricks({ rows = 8, cols = 4, base = '#a8553d', dark = '#6f3324', light = '#c97a5c', mortar = '#cdbfa8', seed = 1, gap = 0.06 } = {}) {
  const cb = hex(base), cd = hex(dark), cl = hex(light), cm = hex(mortar)
  return (u, v, o) => {
    const rv = v * rows
    const row = Math.floor(rv), fv = rv - row
    const cu = u * cols + (row % 2) * 0.5
    const col = Math.floor(cu), fu = cu - col
    const rnd = hash01(row, col, 1, seed)
    const n = fbm3(u * 18, v * 18, 0.5, seed, 3)
    const t = clamp(0.5 + 0.9 * (rnd - 0.5) + 0.25 * n)
    let c = t < 0.5 ? cmix(cd, cb, t * 2) : cmix(cb, cl, t * 2 - 1)
    const e = Math.min(Math.min(fu, 1 - fu) * (rows / cols) * 1.0, Math.min(fv, 1 - fv))
    const am = 1 - smoothstep(gap * 0.6, gap, e)
    c = cmix(c, cmul(cm, 0.85 + 0.15 * n), am)
    o.r = c[0]
    o.g = c[1]
    o.b = c[2]
    o.rough = 0.9
    o.metal = 0
  }
}

demo(
  {
    slug: 'cottage',
    name: { zh: '乡间小屋', en: 'Cottage', ja: '田舎の家' },
    category: 'building',
    keywords: { zh: ['房子', '小屋', '木屋', '房屋', '建筑', '民居', '农舍'], en: ['house', 'cottage', 'hut', 'cabin', 'building', 'home', 'village'], ja: ['家', '小屋', 'コテージ', '建物', '民家'] }
  },
  async () => {
    const WX = 3.4, WZ = 3.8, baseH = 0.25, wallH = 2.3, rise = 1.55
    const yW = baseH + wallH, yR = yW + rise
    const atlas = new Atlas(1024)
    const timber = '#5a3a22'
    const front = atlas.tile('front', [0, 0, 448, 512], pPlaster({ seed: 91 }))
    const back = atlas.tile('back', [448, 0, 448, 512], pPlaster({ seed: 92 }))
    const side = atlas.tile('side', [0, 512, 512, 312], pPlaster({ seed: 93 }))
    const roof = atlas.tile('roof', [512, 512, 320, 512], pRoofTiles({ rows: 9, across: 14, seed: 94 }))
    const brick = atlas.tile('brick', [832, 512, 192, 256], pBricks({ rows: 10, cols: 3, seed: 95 }))
    const stone = atlas.tile('stone', [832, 768, 192, 256], pBricks({ rows: 5, cols: 2, base: '#8f9299', dark: '#62656d', light: '#b1b4ba', mortar: '#55585f', seed: 96, gap: 0.05 }))
    const dark = atlas.tile('dark', [0, 824, 512, 200], pWood({ base: '#6a4426', dark: '#3f2613', light: '#86592f', axis: 'u', seed: 97, scale: 1.3 }))
    const door = atlas.tile('door', [896, 0, 128, 256], pPlanks({ count: 4, axis: 'v', seed: 98, nails: false, gap: 0.05, wood: { base: '#7b4f2a', dark: '#4a2c14', light: '#99673a' } }))
    const win = atlas.tile('window', [896, 256, 128, 128], pPaint({ base: '#5a3a22', seed: 99, shade: 0 }))
    const round = atlas.tile('round', [896, 384, 128, 128], pPaint({ base: '#5a3a22', seed: 100, shade: 0 }))
    const beam = (x1, y1, x2, y2, w = 15) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${timber}" stroke-width="${w}" stroke-linecap="square"/><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#7a5333" stroke-width="${w * 0.35}" stroke-linecap="butt" opacity="0.55"/>`
    const gableH = 385, wallTop = 155 // viewBox 340 x 385, y down
    const gable = [beam(7, 385, 7, wallTop), beam(333, 385, 333, wallTop), beam(0, 378, 340, 378), beam(0, wallTop, 340, wallTop), beam(4, wallTop, 170, 4), beam(336, wallTop, 170, 4), beam(170, wallTop, 170, 70, 13), beam(95, 86, 245, 86, 13)]
    await atlas.svg(front, [...gable, beam(112, 378, 112, wallTop, 13), beam(228, 378, 228, wallTop, 13), beam(7, 300, 112, 300, 11), beam(228, 300, 333, 300, 11)].join(''), { viewBox: `0 0 340 ${gableH}`, rough: 0.8 })
    await atlas.svg(back, [...gable, beam(112, 378, 112, wallTop, 13), beam(228, 378, 228, wallTop, 13), beam(14, wallTop + 8, 105, 371, 11), beam(326, wallTop + 8, 235, 371, 11), beam(112, 265, 228, 265, 11)].join(''), { viewBox: `0 0 340 ${gableH}`, rough: 0.8 })
    await atlas.svg(side, [beam(7, 230, 7, 0), beam(373, 230, 373, 0), beam(0, 223, 380, 223), beam(0, 7, 380, 7), beam(130, 223, 130, 7, 13), beam(250, 223, 250, 7, 13), beam(14, 14, 123, 216, 11), beam(366, 14, 257, 216, 11), beam(130, 150, 250, 150, 11)].join(''), { viewBox: '0 0 380 230', rough: 0.8 })
    await atlas.svg(door, `<rect x="0" y="0" width="128" height="256" fill="none" stroke="#3a2212" stroke-width="10"/><rect x="6" y="52" width="92" height="12" rx="3" fill="#2b2d33"/><rect x="6" y="190" width="92" height="12" rx="3" fill="#2b2d33"/><circle cx="100" cy="132" r="9" fill="none" stroke="#c9a348" stroke-width="4"/><circle cx="100" cy="122" r="3.5" fill="#c9a348"/>`)
    const panes = `<rect x="14" y="14" width="46" height="46" fill="#ffd27a"/><rect x="68" y="14" width="46" height="46" fill="#ffc861"/><rect x="14" y="68" width="46" height="46" fill="#ffc35a"/><rect x="68" y="68" width="46" height="46" fill="#ffb84a"/>`
    await atlas.svg(win, panes, { rough: 0.15, emissive: 0.85 })
    await atlas.svg(win, `<path d="M14 60 L40 14 M68 100 L100 68" stroke="#fff3cf" stroke-width="5" opacity="0.5"/>`, { emissive: 0.85 })
    await atlas.svg(round, `<circle cx="64" cy="64" r="50" fill="#ffcf73"/>`, { rough: 0.15, emissive: 0.85 })
    await atlas.svg(round, `<path d="M64 14 V114 M14 64 H114" stroke="${timber}" stroke-width="9"/>`, { rough: 0.8 })
    const rng = rngOf(901)
    const D = (grain) => ({ tile: dark, size: 2.2, grain, rng })
    const m = new Model('Cottage')
    m.add(box(WX + 0.24, baseH, WZ + 0.24, { bevel: 0.03, uv: { tile: stone, size: 2.4, grain: 'x', rng } }).move(0, baseH / 2, 0))
    const pent = [[-WX / 2, baseH], [WX / 2, baseH], [WX / 2, yW], [0, yR], [-WX / 2, yW]]
    const plain = swatch(dark, 0.5)
    m.add(extrude(pent, WZ, { front: front.map, back: back.map, sides: [plain, (u, v) => side.map(1 - v, u), plain, plain, (u, v) => side.map(v, 1 - u)] }))
    const theta = Math.atan2(rise, WX / 2)
    const thick = 0.13, over = 0.34, depth = WZ + 0.7
    const len = Math.hypot(rise, WX / 2) + over
    const slab = () => {
      const cx = Math.cos(theta) * (len / 2) + Math.sin(theta) * (thick / 2)
      const cy = yR - Math.sin(theta) * (len / 2) + Math.cos(theta) * (thick / 2)
      return box(len, thick, depth, { uv: D('z'), faces: { py: roof.map } }).rz(-theta / DEG).move(cx, cy, 0)
    }
    m.add(slab(), slab().scale(-1, 1, 1))
    m.add(box(0.2, 0.2, depth + 0.06, { bevel: 0.02, uv: D('z') }).rz(45).move(0, yR + 0.1, 0))
    for (const sz of [-1, 1])
      for (const sx of [-1, 1]) {
        const bl = len - 0.02
        const cx = sx * (Math.cos(theta) * (bl / 2)), cy = yR - Math.sin(theta) * (bl / 2) - 0.02
        m.add(box(bl, 0.16, 0.05, { uv: D('x') }).rz((sx > 0 ? -theta : theta) / DEG).move(cx, cy, sz * (depth / 2 - 0.03)))
      }
    const chX = 0.95, chZ = -0.75, chTop = yR + 0.45, chH = 1.7
    m.add(box(0.52, chH, 0.52, { uv: { tile: brick, size: 1.7, grain: 'x', rng } }).move(chX, chTop - chH / 2, chZ))
    m.add(box(0.64, 0.1, 0.64, { bevel: 0.015, uv: { tile: stone, size: 2, grain: 'x', rng } }).move(chX, chTop + 0.05, chZ))
    const zF = WZ / 2
    m.add(box(0.96, 1.9, 0.1, { uv: D('y'), faces: { pz: door.map } }).move(0, baseH + 0.95, zF + 0.02))
    m.add(box(1.16, 0.12, 0.16, { bevel: 0.02, uv: D('x') }).move(0, baseH + 1.96, zF + 0.04))
    m.add(box(1.4, 0.16, 0.5, { bevel: 0.03, uv: { tile: stone, size: 2.4, grain: 'x', rng } }).move(0, 0.08, zF + 0.3))
    const windowAt = (x, y, z, ry) => {
      const parts = [
        box(0.74, 0.82, 0.1, { uv: D('y'), faces: { pz: win.map } }),
        box(0.9, 0.07, 0.2, { bevel: 0.015, uv: D('x') }).move(0, -0.44, 0.04),
        box(0.86, 0.06, 0.14, { bevel: 0.012, uv: D('x') }).move(0, 0.44, 0.02)
      ]
      for (const p of parts) m.add(p.ry(ry).move(x, y, z))
    }
    const wy = baseH + 1.38
    windowAt(-1.1, wy, zF + 0.02, 0)
    windowAt(1.1, wy, zF + 0.02, 0)
    windowAt(WX / 2 + 0.02, wy, 0.2, 90)
    windowAt(-WX / 2 - 0.02, wy, 0.2, -90)
    windowAt(0, wy, -zF - 0.02, 180)
    m.add(disc(0.25, 20, round.map).rx(90).move(0, yW + 0.52, zF + 0.012))
    m.add(torus(0.26, 0.04, { segsU: 20, segsV: 8, uv: swatch(dark, 0.4) }).rx(90).move(0, yW + 0.52, zF + 0.012))
    return { model: m, atlas }
  }
)

// rocket

demo(
  {
    slug: 'rocket',
    name: { zh: '小火箭', en: 'Toy Rocket', ja: 'おもちゃのロケット' },
    category: 'vehicle',
    keywords: { zh: ['火箭', '飞船', '宇宙飞船', '载具', '航天', '太空'], en: ['rocket', 'spaceship', 'spacecraft', 'vehicle', 'space', 'ship'], ja: ['ロケット', '宇宙船', '乗り物', '宇宙'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const white = hex('#eef0f2'), red = hex('#d7402e'), navy = hex('#25355e')
    const body = atlas.tile('body', [0, 0, 1024, 512], (u, v, o) => {
      const n = fbm3(u * 8, v * 4, 0.5, 111, 4)
      let c = white
      const aa = 0.004
      const band = (a, b) => smoothstep(a - aa, a + aa, v) * (1 - smoothstep(b - aa, b + aa, v))
      c = cmix(c, red, smoothstep(0.735 - aa, 0.735 + aa, v))
      c = cmix(c, red, band(0.2, 0.27))
      c = cmix(c, navy, band(0.285, 0.3))
      c = cmix(c, navy, band(0.705, 0.72))
      c = cmul(c, 0.95 + 0.07 * n)
      let seam = 0
      for (const sv of [0.36, 0.52, 0.64]) seam = Math.max(seam, 1 - smoothstep(0.0015, 0.004, Math.abs(v - sv)))
      const su = fract(u * 8)
      if (v > 0.3 && v < 0.705) seam = Math.max(seam, 1 - smoothstep(0.004, 0.01, Math.min(su, 1 - su)))
      c = cmul(c, 1 - 0.3 * seam)
      for (const sv of [0.375, 0.505, 0.535, 0.625]) {
        const du = (fract(u * 48) - 0.5) / 48, dv = (v - sv) * 0.5
        const d = Math.hypot(du * 2, dv)
        c = cmul(c, 1 - 0.28 * (1 - smoothstep(0.0012, 0.0022, d)))
      }
      c = cmul(c, 0.72 + 0.28 * smoothstep(0.1, 0.19, v + 0.03 * n))
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.38 + 0.1 * n
      o.metal = 0.1
    })
    const fin = atlas.tile('fin', [0, 512, 384, 384], pPaint({ base: '#d7402e', seed: 112, rough: 0.4, shade: 0.2, mottling: 0.07 }))
    const darkM = atlas.tile('dark', [384, 512, 384, 256], pMetal({ base: '#5a5f69', dark: '#24262b', seed: 113, rough: 0.5, wear: 0.9 }))
    const lightM = atlas.tile('light', [384, 768, 384, 256], pMetal({ base: '#d5d9df', dark: '#8c929b', seed: 114, rough: 0.28 }))
    const g0 = hex('#0b2a55'), g1 = hex('#1f7fc4'), g2 = hex('#bfefff')
    const glass = atlas.tile('glass', [768, 512, 256, 256], (u, v, o) => {
      const d = Math.hypot(u - 0.36, v - 0.66)
      const c = d < 0.3 ? cmix(g2, g1, smoothstep(0.02, 0.3, d)) : cmix(g1, g0, smoothstep(0.3, 0.75, d))
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.06
      o.metal = 0.2
    })
    const m = new Model('Rocket')
    const hull = spline([[0.27, 0.44], [0.335, 0.58], [0.39, 0.8], [0.42, 1.15], [0.405, 1.5], [0.345, 1.8], [0.25, 2.03], [0.15, 2.19], [0.06, 2.28], [0, 2.3]], 22)
    hull[hull.length - 1][0] = 0
    m.add(lathe([[0, 0.44], ...hull], { segs: 28, uv: body.map, creaseDeg: 40 }))
    m.add(lathe([[0, 0.43], [0.13, 0.37], [0.19, 0.2], [0.212, 0.2], [0.16, 0.36], [0.13, 0.47]], { segs: 24, uv: darkM.map, creaseDeg: 40 }))
    const finPoly = [[0.3, 0.55], [0.62, 0.02], [0.77, 0.0], [0.75, 0.3], [0.4, 1.12]]
    for (let k = 0; k < 4; k++) {
      m.add(extrude(finPoly, 0.05, { front: fin.map, back: fin.map, side: (u, v) => fin.map(0.05 + 0.9 * u, 0.02 + 0.05 * v) }).ry(45 + k * 90))
    }
    const wy = 1.42, wz = 0.4
    m.add(torus(0.16, 0.032, { segsU: 24, segsV: 10, uv: swatch(lightM, 0.7) }).rx(90).move(0, wy, wz))
    m.add(lathe([[0.16, 0], [0.11, 0.022], [0.05, 0.034], [0, 0.037]], { segs: 24, uv: (u, v) => glass.map(0.5 + 0.48 * (1 - v) * Math.sin(TAU * (u - 0.5)), 0.5 - 0.48 * (1 - v) * Math.cos(TAU * (u - 0.5))) }).rx(90).move(0, wy, wz - 0.012))
    m.add(sphere(0.035, 12, 8, swatch(lightM, 0.4)).move(0, 2.3, 0))
    return { model: m, atlas }
  }
)

// donut

demo(
  {
    slug: 'donut',
    name: { zh: '甜甜圈', en: 'Donut', ja: 'ドーナツ' },
    category: 'food',
    keywords: { zh: ['甜甜圈', '甜点', '面包圈', '食物', '点心', '蛋糕'], en: ['donut', 'doughnut', 'dessert', 'food', 'pastry', 'sweet'], ja: ['ドーナツ', 'スイーツ', 'お菓子', '食べ物'] }
  },
  async () => {
    const R = 0.031, r = 0.019
    const atlas = new Atlas(512)
    const d0 = hex('#8f5420'), d1 = hex('#c98838'), d2 = hex('#edc87c')
    // v around the tube: 0 = outer equator, 0.25 = top, 0.5 = inner equator, 0.75 = bottom
    const dough = atlas.tile('dough', [0, 0, 512, 256], (u, v, o) => {
      const n = fbm3(u * 16, v * 8, 0.5, 121, 4)
      const eq = Math.min(v, 1 - v)
      const pale = Math.exp(-Math.pow(eq / 0.07, 2)) + 0.6 * Math.exp(-Math.pow((v - 0.5) / 0.06, 2))
      const t = clamp(0.5 + 0.25 * n + 0.6 * pale - 0.25 * Math.exp(-Math.pow((v - 0.75) / 0.12, 2)))
      const c = t < 0.5 ? cmix(d0, d1, t * 2) : cmix(d1, d2, t * 2 - 1)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.75
      o.metal = 0
    })
    const icingT = atlas.tile('icing', [0, 256, 512, 192], pPaint({ base: '#f58cb4', seed: 122, rough: 0.24, shade: 0, mottling: 0.05 }))
    const colours = ['#ffffff', '#ffe066', '#22d3ee', '#7c5cff', '#7be07b', '#ff7043']
    const sprinkleTiles = colours.map((c, i) => atlas.tile(`sprinkle${i}`, [i * 80, 448, 80, 64], pPaint({ base: c, seed: 123 + i, rough: 0.35, shade: 0, mottling: 0.03 })))
    const m = new Model('Donut')
    m.add(torus(R, r, { segsU: 36, segsV: 16, uv: dough.map }))
    const wob = (u) => 0.5 * Math.sin(5 * TAU * u + 1) + 0.3 * Math.sin(9 * TAU * u + 2.3) + 0.2 * Math.sin(14 * TAU * u + 4)
    const wob2 = (u) => 0.6 * Math.sin(4 * TAU * u + 0.4) + 0.4 * Math.sin(11 * TAU * u + 1.7)
    m.add(torus(R, (u, v) => r + 0.0005 + 0.0022 * Math.pow(Math.sin(Math.PI * v), 0.6), {
      segsU: 48, segsV: 8, uv: icingT.map,
      vArc: (u) => [90 - (84 + 15 * wob(u)), 90 + (82 + 9 * wob2(u))]
    }))
    const rng = rngOf(1201)
    for (let i = 0; i < 44; i++) {
      const u = rng(), th = (90 + rng.range(-62, 62)) * DEG, ph = TAU * (u - 0.5)
      const n = [Math.cos(th) * Math.sin(ph), Math.sin(th), Math.cos(th) * Math.cos(ph)]
      const c = [R * Math.sin(ph), 0, R * Math.cos(ph)]
      const p = vadd(c, vscale(n, r + 0.003))
      const tu = [Math.cos(ph), 0, -Math.sin(ph)]
      const tv = vcross(n, tu)
      const a = rng() * TAU
      const dir = vnorm(vadd(vscale(tu, Math.cos(a)), vscale(tv, Math.sin(a))))
      const sideV = vcross(dir, n)
      const mat = [dir[0], dir[1], dir[2], 0, n[0], n[1], n[2], 0, sideV[0], sideV[1], sideV[2], 0, p[0], p[1], p[2], 1]
      m.add(box(0.0078, 0.002, 0.002, { uv: swatch(sprinkleTiles[i % colours.length], 0.5) }).xf(mat))
    }
    return { model: m, atlas, encode: { mrScale: 1 } }
  }
)

// gear

demo(
  {
    slug: 'gear',
    name: { zh: '黄铜齿轮', en: 'Brass Gear', ja: '真鍮の歯車' },
    category: 'machine',
    keywords: { zh: ['齿轮', '机械', '零件', '黄铜', '蒸汽朋克', '机器'], en: ['gear', 'cog', 'cogwheel', 'mechanical', 'machine part', 'steampunk'], ja: ['歯車', 'ギア', '機械', '部品', 'スチームパンク'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const b0 = hex('#8a6322'), b1 = hex('#c9973a'), b2 = hex('#ecc56c')
    const brass = atlas.tile('brass', [0, 0, 768, 768], (u, v, o) => {
      const dx = u - 0.5, dy = v - 0.5
      const d = Math.hypot(dx, dy) * 2, a = Math.atan2(dy, dx)
      const rings = 0.5 + 0.5 * Math.sin(d * 560 + perlin3(d * 6, a * 2, 0.5, 131) * 2)
      const n = fbm3(u * 5, v * 5, 1.5, 132, 4) * 0.5 + 0.5
      const streak = perlin3(d * 90, a * 2, 2.5, 133) * 0.5 + 0.5
      const t = clamp(0.56 + 0.05 * (rings - 0.5) + 0.3 * (n - 0.5) + 0.1 * (streak - 0.5))
      const c = t < 0.5 ? cmix(b0, b1, t * 2) : cmix(b1, b2, t * 2 - 1)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = clamp(0.24 + 0.16 * (1 - n) + 0.1 * rings)
      o.metal = 1
    })
    const edge = atlas.tile('edge', [0, 768, 768, 256], pMetal({ base: '#d2a64e', dark: '#7d5a22', seed: 134, rough: 0.36, wear: 0.7, axis: 'u' }))
    const steel = atlas.tile('steel', [768, 0, 256, 512], pMetal({ base: '#b9bec7', dark: '#5a5f69', seed: 135, rough: 0.3, wear: 0.6 }))
    const N = 14, ra = 0.2, rf = 0.164, ri = 0.128, T = 0.05
    const contour = []
    for (let k = 0; k < N; k++)
      for (const [fr, rad] of [[0, rf], [0.2, rf], [0.285, ra - 0.005], [0.31, ra], [0.69, ra], [0.715, ra - 0.005], [0.8, rf]]) {
        const a = -Math.PI / 2 + ((k + fr) / N) * TAU
        contour.push({ a, r: rad })
      }
    const P = (c, z) => [c.r * Math.cos(c.a), c.r * Math.sin(c.a), z]
    const Q = (c, z) => [ri * Math.cos(c.a), ri * Math.sin(c.a), z]
    const fu = (p) => brass.map(0.5 + (p[0] / ra) * 0.48, 0.5 + (p[1] / ra) * 0.48)
    const rim = new Part().crease(35)
    const M = contour.length
    for (let i = 0; i < M; i++) {
      const c0 = contour[i], c1 = contour[(i + 1) % M]
      const zf = T / 2, zb = -T / 2
      const t0 = i / M, t1 = (i + 1) / M
      rim.quad(Q(c0, zf), P(c0, zf), P(c1, zf), Q(c1, zf), fu(Q(c0, zf)), fu(P(c0, zf)), fu(P(c1, zf)), fu(Q(c1, zf)))
      rim.quad(Q(c1, zb), P(c1, zb), P(c0, zb), Q(c0, zb), fu(Q(c1, zb)), fu(P(c1, zb)), fu(P(c0, zb)), fu(Q(c0, zb)))
      const w = (t, k) => edge.map(fract(t * 7), 0.15 + 0.3 * k)
      const w0 = fract(t0 * 7), w1 = w0 + (t1 - t0) * 7
      const wm = (t, k) => edge.map(Math.min(t, 1), 0.15 + 0.3 * k)
      rim.quad(P(c0, zf), P(c0, zb), P(c1, zb), P(c1, zf), wm(w0, 1), wm(w0, 0), wm(w1, 0), wm(w1, 1))
      rim.quad(Q(c0, zf), Q(c1, zf), Q(c1, zb), Q(c0, zb), w(t0, 1), wm(w1, 1), wm(w1, 0), w(t0, 0))
    }
    const m = new Model('Gear')
    m.add(rim)
    for (let k = 0; k < 6; k++) {
      const spoke = extrude([[0.045, -0.021], [0.135, -0.014], [0.135, 0.014], [0.045, 0.021]], 0.024, {
        front: (u, v) => brass.map(0.6 + u * 0.22, 0.46 + v * 0.08), back: (u, v) => brass.map(0.6 + u * 0.22, 0.46 + v * 0.08), side: (u, v) => edge.map(0.1 + 0.8 * u, 0.6 + 0.3 * v)
      })
      m.add(spoke.rz(k * 60 + 30))
    }
    const rh = 0.058, rb = 0.022, th = 0.04, ch = 0.006
    m.add(lathe([[rh, -th + ch], [rh, th - ch], [rh - ch, th], [rb, th], [rb, -th], [rh - ch, -th], [rh, -th + ch]], { segs: 24, uv: steel.map, creaseDeg: 30 }).rx(90))
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU
      for (const s of [1, -1]) {
        const bolt = cylinder(0.008, 0.008, 0.006, 6, swatch(steel, 0.3), swatch(steel, 0.3), 'top').crease(20).rx(90 * s).move(0.04 * Math.cos(a), 0.04 * Math.sin(a), s * th)
        m.add(bolt)
      }
    }
    return { model: m, atlas }
  }
)

// torus-knot sculpture

demo(
  {
    slug: 'knot-sculpture',
    name: { zh: '环结雕塑', en: 'Knot Sculpture', ja: '結び目の彫刻' },
    category: 'abstract',
    keywords: { zh: ['雕塑', '抽象', '环结', '艺术品', '摆件', '装饰'], en: ['sculpture', 'abstract', 'torus knot', 'art', 'ornament', 'statue'], ja: ['彫刻', '抽象', 'オブジェ', '装飾'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const violet = hex('#7c5cff'), cyan = hex('#22d3ee'), deep = hex('#3b2a9a')
    // U along the knot (periodic), V around the tube
    const grad = atlas.tile('gradient', [0, 0, 1024, 384], (u, v, o) => {
      const t = 0.5 - 0.5 * Math.cos(u * TAU * 2)
      let c = t < 0.5 ? cmix(deep, violet, t * 2) : cmix(violet, cyan, t * 2 - 1)
      const n = fbm3(u * 24, v * 4, 0.5, 141, 3)
      c = cmul(c, 0.93 + 0.1 * n)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.22 + 0.08 * n
      o.metal = 1
    })
    const marble = atlas.tile('marble', [0, 384, 640, 640], (u, v, o) => {
      const w = fbm3(u * 3, v * 3, 0.5, 142, 4)
      const vein = Math.pow(1 - Math.abs(Math.sin((u * 2.2 + v * 1.3 + w * 1.6) * Math.PI * 2)), 9)
      const base = 0.17 + 0.05 * w
      const c = cmix([base, base * 1.02, base * 1.1], hex('#c9c2d8'), 0.75 * vein)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.28 + 0.2 * vein
      o.metal = 0
    })
    const brass = atlas.tile('brass', [640, 384, 384, 256], pMetal({ base: '#e2c06a', dark: '#8a6a26', seed: 143, rough: 0.28 }))
    const m = new Model('KnotSculpture')
    const P = 2, Q = 3, RK = 0.3, TUBE = 0.074, SEG = 150, RAD = 12
    const at = (u) => {
      const cu = Math.cos(u), su = Math.sin(u), q = (Q / P) * u, cs = Math.cos(q)
      return [RK * (2 + cs) * 0.5 * cu, RK * (2 + cs) * su * 0.5, RK * Math.sin(q) * 0.5]
    }
    const rings = []
    let lowest = [0, Infinity, 0]
    for (let i = 0; i <= SEG; i++) {
      const u = (i % SEG) / SEG * P * TAU
      const p1 = at(u), p2 = at(u + 0.01)
      const T = vsub(p2, p1), N0 = vadd(p2, p1)
      const B = vnorm(vcross(T, N0))
      const N = vnorm(vcross(B, T))
      rings.push(ring(p1, N, B, TUBE, RAD))
      if (p1[1] < lowest[1]) lowest = p1
    }
    const knot = loft(rings, (u, v) => grad.map(v, u), 'none').crease(60)
    const baseTop = 0.2, knotY = baseTop + 0.07 - lowest[1] + TUBE
    m.add(knot.move(0, knotY, 0))
    // plinth: two marble tiers, a brass pin under the lowest point of the knot
    const rng = rngOf(1401)
    m.add(box(0.6, 0.11, 0.44, { bevel: 0.014, segs: 2, uv: { tile: marble, size: 0.7, grain: 'x', rng } }).move(0, 0.055, 0))
    m.add(box(0.46, 0.09, 0.32, { bevel: 0.014, segs: 2, uv: { tile: marble, size: 0.7, grain: 'x', rng } }).move(0, 0.155, 0))
    m.add(lathe([[0.05, baseTop], [0.05, baseTop + 0.012], [0.02, baseTop + 0.03], [0.016, baseTop + 0.09]], { segs: 14, uv: swatch(brass, 0.7) }).move(lowest[0], 0, lowest[2]))
    return { model: m, atlas }
  }
)

// robot, skinned and animated

demo(
  {
    slug: 'robot',
    name: { zh: '小机器人', en: 'Little Robot', ja: '小さなロボット' },
    category: 'character',
    keywords: { zh: ['机器人', '角色', '人形', '机甲', '小机器人', '卡通角色'], en: ['robot', 'character', 'humanoid', 'mech', 'android', 'bot'], ja: ['ロボット', 'キャラクター', '人型', 'メカ'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const yellow = '#eda51a'
    const paint = atlas.tile('paint', [0, 0, 384, 384], pPaint({ base: yellow, seed: 151, rough: 0.42, shade: 0.1, mottling: 0.06 }))
    const graphite = atlas.tile('graphite', [384, 0, 256, 256], pMetal({ base: '#474c56', dark: '#22252b', seed: 152, rough: 0.5, metal: 0.75, wear: 0.4 }))
    const white = atlas.tile('white', [640, 0, 192, 192], pPaint({ base: '#eceef1', seed: 153, rough: 0.4, shade: 0.08, mottling: 0.05 }))
    const glow = atlas.tile('glow', [832, 0, 96, 96], (u, v, o) => {
      o.r = 0.35
      o.g = 0.92
      o.b = 1
      o.er = 0.25
      o.eg = 0.85
      o.eb = 1
      o.rough = 0.3
      o.metal = 0
    })
    const face = atlas.tile('face', [0, 384, 384, 288], pPaint({ base: yellow, seed: 154, rough: 0.42, shade: 0.06, mottling: 0.06 }))
    const chest = atlas.tile('chest', [384, 384, 384, 320], pPaint({ base: yellow, seed: 155, rough: 0.42, shade: 0.1, mottling: 0.06 }))
    await atlas.svg(face, `<rect x="34" y="50" width="316" height="188" rx="60" fill="#3a3f48"/><rect x="44" y="60" width="296" height="168" rx="52" fill="#0a0e15"/><path d="M70 96 Q120 66 200 70" stroke="#27303d" stroke-width="10" fill="none" stroke-linecap="round"/>`, { rough: 0.12, metal: 0.3 })
    await atlas.svg(face, `<ellipse cx="134" cy="138" rx="27" ry="34" fill="#4fe9ff"/><ellipse cx="250" cy="138" rx="27" ry="34" fill="#4fe9ff"/><ellipse cx="126" cy="126" rx="8" ry="10" fill="#e9fdff"/><ellipse cx="242" cy="126" rx="8" ry="10" fill="#e9fdff"/><path d="M166 190 Q192 208 218 190" stroke="#4fe9ff" stroke-width="8" fill="none" stroke-linecap="round"/>`, { rough: 0.12, emissive: 1 })
    await atlas.svg(chest, `<rect x="92" y="70" width="200" height="150" rx="22" fill="#30343c"/><rect x="100" y="78" width="184" height="134" rx="16" fill="#1b1e24"/><rect x="204" y="100" width="62" height="10" rx="5" fill="#59606c"/><rect x="204" y="124" width="62" height="10" rx="5" fill="#59606c"/><rect x="204" y="148" width="62" height="10" rx="5" fill="#59606c"/><rect x="204" y="172" width="38" height="10" rx="5" fill="#59606c"/><circle cx="150" cy="128" r="30" fill="#0f1217" stroke="#59606c" stroke-width="5"/>`, { rough: 0.3, metal: 0.4 })
    await atlas.svg(chest, `<circle cx="150" cy="128" r="20" fill="#7c5cff"/><circle cx="143" cy="121" r="6" fill="#d9d0ff"/><circle cx="126" cy="186" r="9" fill="#22d3ee"/><circle cx="152" cy="186" r="9" fill="#ff8a3d"/><circle cx="178" cy="186" r="9" fill="#5fe08a"/>`, { rough: 0.2, emissive: 0.9 })

    // joints in world space, +X is the robot's left
    const J = { Root: 0, Hips: 1, Spine: 2, Head: 3, UpperArmL: 4, LowerArmL: 5, UpperArmR: 6, LowerArmR: 7, UpperLegL: 8, LowerLegL: 9, FootL: 10, UpperLegR: 11, LowerLegR: 12, FootR: 13, HandL: 14, HandR: 15 }
    const world = [
      ['Root', -1, [0, 0, 0]], ['Hips', 0, [0, 0.5, 0]], ['Spine', 1, [0, 0.58, 0]], ['Head', 2, [0, 0.9, 0]],
      ['UpperArm.L', 2, [0.238, 0.82, 0]], ['LowerArm.L', 4, [0.286, 0.635, 0]], ['UpperArm.R', 2, [-0.238, 0.82, 0]], ['LowerArm.R', 6, [-0.286, 0.635, 0]],
      ['UpperLeg.L', 1, [0.095, 0.47, 0]], ['LowerLeg.L', 8, [0.095, 0.27, 0]], ['Foot.L', 9, [0.095, 0.07, 0]],
      ['UpperLeg.R', 1, [-0.095, 0.47, 0]], ['LowerLeg.R', 11, [-0.095, 0.27, 0]], ['Foot.R', 12, [-0.095, 0.07, 0]],
      ['Hand.L', 5, [0.329, 0.44, 0]], ['Hand.R', 7, [-0.329, 0.44, 0]]
    ]
    const joints = world.map(([name, parent, w]) => ({ name, parent, t: parent < 0 ? w : vsub(w, world[parent][2]) }))

    const m = new Model('Robot')
    const G = swatch(graphite, 0.6), Y = swatch(paint, 0.8), Wt = swatch(white, 0.7)
    m.add(box(0.25, 0.115, 0.19, { bevel: 0.04, segs: 2, uv: G }).move(0, 0.5, 0).joint(J.Hips))
    m.add(cylinder(0.1, 0.1, 0.05, 18, G).move(0, 0.552, 0).joint(J.Spine))
    m.add(box(0.37, 0.31, 0.27, { bevel: 0.075, segs: 3, uv: Y, faces: { pz: chest.map } }).move(0, 0.74, 0).joint(J.Spine))
    m.add(cylinder(0.06, 0.055, 0.075, 16, G).move(0, 0.875, 0).joint(J.Spine))
    m.add(box(0.42, 0.31, 0.34, { bevel: 0.09, segs: 3, uv: Y, faces: { pz: face.map } }).move(0, 1.075, 0).joint(J.Head))
    for (const s of [1, -1]) {
      m.add(cylinder(0.06, 0.052, 0.035, 16, G).rz(-90 * s).move(s * 0.205, 1.075, 0).joint(J.Head))
      m.add(cylinder(0.034, 0.03, 0.012, 14, Wt).rz(-90 * s).move(s * 0.24, 1.075, 0).joint(J.Head))
    }
    m.add(cylinder(0.022, 0.016, 0.02, 10, G).move(0, 1.228, 0).joint(J.Head))
    m.add(cylinder(0.007, 0.007, 0.085, 8, G, G, 'none').move(0, 1.245, 0).joint(J.Head))
    m.add(sphere(0.03, 12, 8, swatch(glow, 0.5)).move(0, 1.345, 0).joint(J.Head))
    // left limbs, mirrored for the right
    const side = (s, upperArm, lowerArm, hand, upperLeg, lowerLeg, foot) => {
      const X = (p) => (s > 0 ? p : p.scale(-1, 1, 1))
      m.add(X(sphere(0.06, 14, 8, G).move(0.238, 0.82, 0)).joint(upperArm))
      m.add(X(limb([0.243, 0.8, 0], [0.281, 0.655, 0], 0.041, 0.037, 12, Y)).joint(upperArm))
      m.add(X(sphere(0.046, 12, 8, G).move(0.286, 0.635, 0)).joint(lowerArm))
      m.add(X(limb([0.289, 0.622, 0], [0.326, 0.455, 0], 0.04, 0.056, 12, Wt)).joint(lowerArm))
      m.add(X(limb([0.324, 0.47, 0], [0.329, 0.44, 0], 0.06, 0.06, 12, Y)).joint(lowerArm))
      m.add(X(sphere(0.045, 12, 8, G).scale(1, 1, 0.85).move(0.333, 0.418, 0)).joint(hand))
      m.add(X(box(0.02, 0.07, 0.04, { bevel: 0.008, uv: G }).rz(14).move(0.313, 0.362, 0)).joint(hand))
      m.add(X(box(0.02, 0.07, 0.04, { bevel: 0.008, uv: G }).rz(-14).move(0.36, 0.366, 0)).joint(hand))
      m.add(X(sphere(0.056, 12, 8, G).move(0.095, 0.47, 0)).joint(upperLeg))
      m.add(X(limb([0.095, 0.455, 0], [0.095, 0.285, 0], 0.046, 0.042, 12, Y)).joint(upperLeg))
      m.add(X(sphere(0.047, 12, 8, G).move(0.095, 0.27, 0)).joint(lowerLeg))
      m.add(X(limb([0.095, 0.258, 0], [0.095, 0.075, 0], 0.04, 0.062, 12, Wt)).joint(lowerLeg))
      m.add(X(box(0.135, 0.07, 0.235, { bevel: 0.03, segs: 2, uv: Y, faces: { ny: G } }).move(0.095, 0.035, 0.03)).joint(foot))
    }
    side(1, J.UpperArmL, J.LowerArmL, J.HandL, J.UpperLegL, J.LowerLegL, J.FootL)
    side(-1, J.UpperArmR, J.LowerArmR, J.HandR, J.UpperLegR, J.LowerLegR, J.FootR)

    // animations: linear keys at 20 fps, every clip ends on its first pose
    const FPS = 20
    const clip = (name, duration, tracks) => {
      const n = Math.round(duration * FPS)
      const times = Array.from({ length: n + 1 }, (_, i) => i / FPS)
      return {
        name,
        channels: tracks.map(([joint, path, fn]) => ({ joint, path, times, values: times.map((t) => (path === 'rotation' ? qNorm(fn(t)) : fn(t))) }))
      }
    }
    const rest = (j) => joints[j].t
    const TI = 2.4, wI = (t, ph = 0) => Math.sin((t / TI) * TAU + ph)
    const idle = clip('Idle', TI, [
      [J.Spine, 'translation', (t) => vadd(rest(J.Spine), [0, 0.006 * wI(t), 0])],
      [J.Spine, 'rotation', (t) => qEuler(1.3 * wI(t, 0.6), 0, 0)],
      [J.Head, 'rotation', (t) => qEuler(2 * wI(t, 1.2), 8 * wI(t), 2.5 * Math.sin((t / TI) * 2 * TAU + 0.5))],
      [J.UpperArmL, 'rotation', (t) => qEuler(4 * wI(t), 0, 2.5 * wI(t, 0.8))],
      [J.UpperArmR, 'rotation', (t) => qEuler(-4 * wI(t), 0, -2.5 * wI(t, 0.8))],
      [J.LowerArmL, 'rotation', (t) => qEuler(-7 - 4 * wI(t, 0.4), 0, 0)],
      [J.LowerArmR, 'rotation', (t) => qEuler(-7 + 4 * wI(t, 0.4), 0, 0)]
    ])
    const TW = 1.0, sW = (t) => Math.sin((t / TW) * TAU), cW = (t) => Math.cos((t / TW) * TAU)
    const kneeL = (t) => 36 * Math.max(0, cW(t)), kneeR = (t) => 36 * Math.max(0, -cW(t))
    const walk = clip('Walk', TW, [
      [J.Hips, 'translation', (t) => vadd(rest(J.Hips), [0, 0.012 * Math.cos((t / TW) * 2 * TAU) - 0.012, 0])],
      [J.Spine, 'rotation', (t) => qEuler(3, 5 * sW(t), 0)],
      [J.Head, 'rotation', (t) => qEuler(-2, -4 * sW(t), 0)],
      [J.UpperLegL, 'rotation', (t) => qEuler(-26 * sW(t), 0, 0)],
      [J.UpperLegR, 'rotation', (t) => qEuler(26 * sW(t), 0, 0)],
      [J.LowerLegL, 'rotation', (t) => qEuler(kneeL(t), 0, 0)],
      [J.LowerLegR, 'rotation', (t) => qEuler(kneeR(t), 0, 0)],
      [J.FootL, 'rotation', (t) => qEuler(0.6 * (26 * sW(t) - kneeL(t)), 0, 0)],
      [J.FootR, 'rotation', (t) => qEuler(0.6 * (-26 * sW(t) - kneeR(t)), 0, 0)],
      [J.UpperArmL, 'rotation', (t) => qEuler(24 * sW(t), 0, 0)],
      [J.UpperArmR, 'rotation', (t) => qEuler(-24 * sW(t), 0, 0)],
      [J.LowerArmL, 'rotation', (t) => qEuler(-22 + 8 * sW(t), 0, 0)],
      [J.LowerArmR, 'rotation', (t) => qEuler(-22 - 8 * sW(t), 0, 0)]
    ])
    const TV = 2.0
    const raise = (t) => smoothstep(0, 0.45, t) - smoothstep(1.55, 2.0, t)
    const wave = clip('Wave', TV, [
      [J.Spine, 'rotation', (t) => qEuler(0, 0, 2.5 * raise(t))],
      [J.Head, 'rotation', (t) => qEuler(0, -12 * raise(t), -7 * raise(t))],
      [J.UpperArmR, 'rotation', (t) => qEuler(0, 0, -128 * raise(t))],
      [J.LowerArmR, 'rotation', (t) => qEuler(0, 0, raise(t) * (-22 - 26 * Math.sin(((t - 0.45) / 1.1) * 3 * TAU)))],
      [J.UpperArmL, 'rotation', (t) => qEuler(0, 0, 4 * raise(t))]
    ])
    return { model: m, atlas, skeleton: { joints }, animations: [idle, walk, wave], encode: { emissiveScale: 0.5 } }
  }
)

// wizard hat

demo(
  {
    slug: 'wizard-hat',
    name: { zh: '巫师帽', en: 'Wizard Hat', ja: '魔法使いの帽子' },
    category: 'clothing',
    keywords: { zh: ['帽子', '巫师帽', '魔法帽', '服饰', '法师', '装备'], en: ['hat', 'wizard hat', 'witch hat', 'clothing', 'mage', 'apparel'], ja: ['帽子', '魔法使い', '魔女', '衣装'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const f0 = hex('#3b2580'), f1 = hex('#5e42b8'), f2 = hex('#7f66d6')
    const fabric = atlas.tile('fabric', [0, 0, 1024, 640], (u, v, o) => {
      const weave = 0.5 + 0.5 * Math.sin(u * 420) * Math.sin(v * 260)
      const n = fbm3(u * 6, v * 4, 0.5, 161, 4)
      const fold = perlin3(u * 14, v * 1.5, 1.5, 162)
      const t = clamp(0.5 + 0.5 * n + 0.25 * fold + 0.06 * (weave - 0.5))
      const c = t < 0.5 ? cmix(f0, f1, t * 2) : cmix(f1, f2, t * 2 - 1)
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.88
      o.metal = 0
    })
    const rs = rngOf(1601)
    let stars = ''
    const star = (cx, cy, r, rot) => {
      const pts = []
      for (let i = 0; i < 10; i++) {
        const a = rot + (i / 10) * TAU, rr = i % 2 === 0 ? r : r * 0.42
        pts.push(`${(cx + rr * Math.sin(a)).toFixed(1)},${(cy - rr * Math.cos(a)).toFixed(1)}`)
      }
      return `<polygon points="${pts.join(' ')}" fill="#ffd96b"/>`
    }
    for (let i = 0; i < 46; i++) stars += star(rs.range(20, 1004), rs.range(20, 620), rs.range(9, 24), rs.range(0, TAU))
    for (let i = 0; i < 9; i++) {
      const cx = rs.range(40, 984), cy = rs.range(40, 600), r = rs.range(16, 26)
      stars += `<path d="M${cx} ${cy - r} A${r} ${r} 0 1 0 ${cx} ${cy + r} A${r * 0.72} ${r * 0.72} 0 1 1 ${cx} ${cy - r}Z" fill="#fff1b8"/>`
    }
    await atlas.svg(fabric, stars, { rough: 0.6 })
    const band = atlas.tile('band', [0, 640, 640, 128], pPaint({ base: '#8a5a2b', seed: 163, rough: 0.7, mottling: 0.25, shade: 0.2 }))
    const gold = atlas.tile('gold', [640, 640, 384, 256], pMetal({ base: '#edc65c', dark: '#8f6a22', seed: 164, rough: 0.3 }))
    const lining = atlas.tile('lining', [0, 768, 640, 256], pPaint({ base: '#2a1a5a', seed: 165, rough: 0.9, mottling: 0.2, shade: 0 }))
    const m = new Model('WizardHat')
    const RB = 0.31
    const wave = (p) => {
      const r = Math.hypot(p[0], p[2]) / RB, a = Math.atan2(p[2], p[0])
      const k = r * r
      return [p[0], p[1] + k * (0.03 * Math.sin(3 * a + 0.5) + 0.014 * Math.sin(5 * a + 2) - 0.012), p[2]]
    }
    m.add(lathe([[0, 0], [0.1, 0], [0.2, 0], [RB - 0.01, 0], [RB, 0.006]], { segs: 32, uv: lining.map }).warp(wave).crease(50))
    m.add(lathe([[RB, 0.006], [RB - 0.01, 0.012], [0.22, 0.016], [0.118, 0.022]], { segs: 32, uv: fabric.sub(0, 0.8, 1, 1) }).warp(wave).crease(50))
    const path = spline([[0, 0.015, 0], [0, 0.14, 0], [0.004, 0.26, -0.012], [0.02, 0.36, -0.04], [0.055, 0.44, -0.085], [0.105, 0.485, -0.13], [0.15, 0.485, -0.168]], 18)
    const radii = spline([[0.128], [0.1], [0.076], [0.054], [0.034], [0.018], [0.004]], 18).map((r) => Math.max(0.004, r[0]))
    const cone = tube(path, (t) => radii[Math.round(t * 17)], 20, fabric.sub(0, 0, 1, 0.78), 'end').crease(60)
    cone.warp((p) => {
      const k = 1 + 0.035 * perlin3(p[0] * 14, p[1] * 9, p[2] * 14, 166) * smoothstep(0.02, 0.15, p[1])
      return [p[0] * k, p[1], p[2] * k]
    })
    m.add(cone)
    m.add(lathe([[0.124, 0.02], [0.136, 0.022], [0.129, 0.074], [0.117, 0.076]], { segs: 32, uv: band.map }))
    const bz = 0.136, by = 0.048, Gd = swatch(gold, 0.5)
    for (const s of [-1, 1]) {
      m.add(box(0.012, 0.064, 0.012, { bevel: 0.003, uv: Gd }).move(s * 0.036, by, bz))
      m.add(box(0.084, 0.012, 0.012, { bevel: 0.003, uv: Gd }).move(0, by + s * 0.026, bz))
    }
    m.add(box(0.01, 0.01, 0.014, { bevel: 0.003, uv: Gd }).move(0, by, bz))
    return { model: m, atlas }
  }
)

// chick

demo(
  {
    slug: 'chick',
    name: { zh: '小鸡', en: 'Chick', ja: 'ひよこ' },
    category: 'creature',
    keywords: { zh: ['小鸡', '鸡', '小鸟', '动物', '生物', '宠物', '萌宠'], en: ['chick', 'chicken', 'bird', 'animal', 'creature', 'pet', 'cute'], ja: ['ひよこ', '鳥', '動物', 'ペット'] }
  },
  async () => {
    const atlas = new Atlas(1024)
    const y0 = hex('#e8a020'), y1 = hex('#ffcf33'), y2 = hex('#ffe46a')
    const fluff = (seed, blush) => (u, v, o) => {
      const n = fbm3(u * 22, v * 14, 0.5, seed, 4)
      const t = clamp(0.25 + 0.6 * v + 0.2 * n)
      let c = t < 0.5 ? cmix(y0, y1, t * 2) : cmix(y1, y2, t * 2 - 1)
      if (blush) {
        for (const cu of [0.5 - 0.125, 0.5 + 0.125]) {
          const d = Math.hypot((u - cu) / 0.05, (v - 0.4) / 0.07)
          c = cmix(c, hex('#ff8f8f'), 0.75 * (1 - smoothstep(0.4, 1, d)))
        }
      }
      o.r = c[0]
      o.g = c[1]
      o.b = c[2]
      o.rough = 0.9
      o.metal = 0
    }
    const body = atlas.tile('body', [0, 0, 512, 512], fluff(171, false))
    const head = atlas.tile('head', [512, 0, 512, 512], fluff(172, true))
    const orange = atlas.tile('orange', [0, 512, 256, 256], pPaint({ base: '#f5892a', seed: 173, rough: 0.5, shade: 0.25, mottling: 0.08 }))
    const eye = atlas.tile('eye', [256, 512, 256, 256], (u, v, o) => {
      const hl = 1 - smoothstep(0.03, 0.05, Math.hypot((u - 0.56) * 0.6, v - 0.64))
      const c = 0.03 + 0.95 * hl
      o.r = c
      o.g = c
      o.b = c + 0.01
      o.rough = 0.08
      o.metal = 0
    })
    const m = new Model('Chick')
    m.add(sphere(1, 22, 14, body.map).scale(0.105, 0.098, 0.125).move(0, 0.126, -0.012))
    m.add(sphere(0.08, 22, 14, head.map).move(0, 0.25, 0.034))
    m.add(lathe([[0, 0], [0.024, 0], [0.015, 0.02], [0, 0.04]], { segs: 12, uv: orange.map, creaseDeg: 50 }).scale(1, 1, 0.72).rx(90).move(0, 0.24, 0.103))
    for (const s of [-1, 1]) m.add(sphere(0.0135, 12, 8, eye.map).move(s * 0.038, 0.266, 0.1))
    for (const s of [-1, 1]) m.add(sphere(1, 14, 10, body.sub(0, 0, 1, 0.55)).scale(0.022, 0.058, 0.078).rx(-18).rz(-s * 14).move(s * 0.1, 0.132, -0.02))
    m.add(lathe([[0, 0], [0.034, 0], [0.024, 0.03], [0, 0.07]], { segs: 12, uv: body.sub(0, 0.3, 1, 0.8), creaseDeg: 50 }).rx(-58).move(0, 0.16, -0.115))
    for (const a of [-26, 0, 26]) m.add(lathe([[0, 0], [0.009, 0], [0.005, 0.02], [0, 0.04]], { segs: 8, uv: body.sub(0, 0.6, 1, 1), creaseDeg: 50 }).rz(a).rx(-12).move(0, 0.322, 0.025))
    const O = swatch(orange, 0.6)
    for (const s of [-1, 1]) {
      const ax = s * 0.042
      m.add(limb([ax, 0.052, 0], [ax, 0.008, 0.004], 0.0075, 0.0065, 8, O))
      for (const [dx, dz] of [[0, 1], [0.62, 0.72], [-0.62, 0.72], [0, -0.55]]) m.add(limb([ax, 0.007, 0.004], [ax + dx * 0.04, 0.0045, 0.004 + dz * 0.04], 0.0068, 0.0035, 6, O))
    }
    return { model: m, atlas }
  }
)

// high-poly sculpt

const SCULPT_META = {
  slug: 'sculpt-highpoly',
  name: { zh: '青铜胸像（高模）', en: 'Bronze Bust (high-poly)', ja: 'ブロンズの胸像（ハイポリ）' },
  category: 'prop',
  keywords: { zh: ['雕像', '胸像', '半身像', '高模', '雕刻', '青铜', '人像'], en: ['bust', 'statue', 'sculpt', 'high poly', 'bronze', 'portrait', 'head'], ja: ['胸像', '彫像', 'ハイポリ', 'ブロンズ'] }
}

/**
 * Bust on a 500 x 250 grid, 250,000 triangles. A plinth, shoulders, neck, head profile with elliptical sections;
 * face, hair and folds are displaced along the base normal. The texture comes from the same displacement.
 */
async function buildSculpt() {
  const NU = 500, NV = 250
  // [y, half-width (X), half-depth (Z)]
  const ctrl = [[0, 0.17, 0.13], [0.045, 0.17, 0.13], [0.07, 0.15, 0.112], [0.12, 0.215, 0.115], [0.19, 0.2, 0.11], [0.245, 0.085, 0.07], [0.28, 0.055, 0.055], [0.31, 0.06, 0.062], [0.36, 0.082, 0.095], [0.42, 0.088, 0.105], [0.47, 0.07, 0.085], [0.505, 0.036, 0.042], [0.52, 0, 0]]
  const prof = spline(ctrl, NV + 1)
  // quarter-ellipse dome on top: the spline overshoots where the radius runs to zero
  const j0 = prof.findIndex((p) => p[0] >= 0.42) // widest ring of the head, vertical tangent
  const [yd, ad, bd] = prof[j0]
  const TOP = 0.52
  for (let j = j0; j <= NV; j++) {
    const t = ((j - j0) / (NV - j0)) * (Math.PI / 2)
    prof[j] = [yd + (TOP - yd) * Math.sin(t), ad * Math.cos(t), bd * Math.cos(t)]
  }
  const gauss = (x, s) => Math.exp(-(x * x) / (2 * s * s))
  const feature = (phi, y) => {
    const ap = Math.abs(phi)
    let d = 0
    d += 0.027 * gauss(phi, 0.105) * gauss(y - 0.383, 0.02) // nose
    d += 0.008 * gauss(phi, 0.16) * gauss(y - 0.368, 0.008) // nose tip
    d += 0.005 * gauss(ap - 0.36, 0.3) * gauss(y - 0.417, 0.007) // brow ridge
    d -= 0.011 * gauss(ap - 0.37, 0.1) * gauss(y - 0.404, 0.0085) // eye sockets
    d += 0.0055 * gauss(ap - 0.37, 0.065) * gauss(y - 0.4035, 0.0042) // lids
    d -= 0.004 * gauss(phi, 0.26) * gauss(y - 0.352, 0.0028) // mouth
    d += 0.004 * gauss(phi, 0.22) * (gauss(y - 0.358, 0.004) + gauss(y - 0.346, 0.004)) // lips
    d += 0.009 * gauss(phi, 0.3) * gauss(y - 0.328, 0.012) // chin
    d += 0.006 * gauss(ap - 0.75, 0.25) * gauss(y - 0.375, 0.015) // cheekbones
    d += 0.016 * gauss(ap - Math.PI / 2, 0.13) * gauss(y - 0.39, 0.024) // ears
    d -= 0.006 * gauss(ap - Math.PI / 2, 0.05) * gauss(y - 0.39, 0.012)
    return d
  }
  const W = NU + 1
  const base = new Float32Array(W * NV * 3)
  for (let j = 0; j < NV; j++) {
    const [y, a0, b0] = prof[j]
    const a = Math.max(a0, 0.001), b = Math.max(b0, 0.001)
    for (let i = 0; i <= NU; i++) {
      const phi = TAU * ((i % NU) / NU - 0.5)
      const s = Math.sin(phi), c = Math.cos(phi)
      const r = 1 / Math.sqrt((s * s) / (a * a) + (c * c) / (b * b))
      const k = (j * W + i) * 3
      base[k] = r * s
      base[k + 1] = y
      base[k + 2] = r * c
    }
  }
  const CROWN = 0.012
  const basePole = [0, TOP, 0], pole = [0, TOP + CROWN, 0]
  // grid normals: wraps in u, the pole closes the top
  const gridNormals = (pts, pole) => {
    const out = new Float32Array(W * NV * 3)
    const P = (j, i) => {
      if (j >= NV) return pole
      const k = (j * W + ((i + NU) % NU)) * 3
      return [pts[k], pts[k + 1], pts[k + 2]]
    }
    for (let j = 0; j < NV; j++)
      for (let i = 0; i <= NU; i++) {
        const du = vsub(P(j, i + 1), P(j, i - 1))
        const dv = vsub(P(j + 1, i), P(Math.max(0, j - 1), i))
        const n = vnorm(vcross(du, dv))
        const k = (j * W + i) * 3
        out[k] = n[0]
        out[k + 1] = n[1]
        out[k + 2] = n[2]
      }
    return out
  }
  const baseN = gridNormals(base, basePole)
  const disp = new Float32Array(W * NV)
  const pos = new Float32Array(W * NV * 3)
  for (let j = 0; j < NV; j++)
    for (let i = 0; i <= NU; i++) {
      const g = j * W + i, k = g * 3
      const x = base[k], y = base[k + 1], z = base[k + 2]
      const phi = TAU * ((i % NU) / NU - 0.5), ap = Math.abs(phi)
      let d = feature(phi, y)
      const hair = Math.max(smoothstep(0.434, 0.472, y - 0.01 * Math.cos(phi * 2)), smoothstep(1.75, 2.0, ap) * smoothstep(0.3, 0.33, y), smoothstep(1.2, 1.6, ap) * smoothstep(0.405, 0.425, y))
      if (hair > 0) {
        const sw = fbm3(x * 9, y * 6, z * 9, 201, 2) * 2.2
        const strands = ridged3(Math.atan2(x, z) * 5 + sw, y * 9, 0.3, 202, 4)
        d += hair * (0.007 + 0.013 * strands + 0.004 * fbm3(x * 40, y * 12, z * 40, 203, 3))
      }
      const cloth = smoothstep(0.068, 0.085, y) * (1 - smoothstep(0.215, 0.25, y))
      if (cloth > 0) d += cloth * 0.011 * (ridged3(phi * 2.2 + y * 16 + fbm3(x * 5, y * 5, z * 5, 204, 2), y * 7, 0.7, 205, 3) - 0.35)
      const plinth = 1 - smoothstep(0.05, 0.064, y)
      if (plinth > 0) d += plinth * 0.004 * (worley3(x * 22, y * 22, z * 22, 206)[0] - 0.5)
      d += 0.0014 * fbm3(x * 70, y * 70, z * 70, 207, 4) + 0.0006 * perlin3(x * 420, y * 420, z * 420, 208)
      // relief fades towards the crown
      const crown = smoothstep(0.004, 0.05, Math.hypot(x, z))
      d = lerp(hair * CROWN, d, crown)
      disp[g] = d
      pos[k] = x + baseN[k] * d
      pos[k + 1] = y + baseN[k + 1] * d
      pos[k + 2] = z + baseN[k + 2] * d
    }
  for (let j = 0; j < NV; j++)
    for (let c = 0; c < 3; c++) pos[(j * W + NU) * 3 + c] = pos[j * W * 3 + c]
  for (let i = 0; i <= NU; i++) pos[i * 3 + 1] = 0
  const nrm = gridNormals(pos, pole)

  const vCount = W * NV + NU + (NU + 1) + 1
  const positions = new Float32Array(vCount * 3), normals = new Float32Array(vCount * 3), uvs = new Float32Array(vCount * 2)
  positions.set(pos)
  normals.set(nrm)
  for (let j = 0; j < NV; j++)
    for (let i = 0; i <= NU; i++) {
      const g = j * W + i
      uvs[g * 2] = i / NU
      uvs[g * 2 + 1] = 1 - j / NV
    }
  const poleStart = W * NV
  for (let i = 0; i < NU; i++) {
    const g = poleStart + i
    positions.set(pole, g * 3)
    normals.set([0, 1, 0], g * 3)
    uvs[g * 2] = (i + 0.5) / NU
    uvs[g * 2 + 1] = 0
  }
  const capStart = poleStart + NU
  for (let i = 0; i <= NU; i++) {
    const g = capStart + i
    positions.set([pos[i * 3], 0, pos[i * 3 + 2]], g * 3)
    normals.set([0, -1, 0], g * 3)
    uvs[g * 2] = 0.5 + pos[i * 3] * 0.3
    uvs[g * 2 + 1] = 0.985 + pos[i * 3 + 2] * 0.05
  }
  const capCentre = capStart + NU + 1
  positions.set([0, 0, 0], capCentre * 3)
  normals.set([0, -1, 0], capCentre * 3)
  uvs.set([0.5, 0.985], capCentre * 2)
  const indices = new Uint32Array(250000 * 3)
  let q = 0
  for (let j = 0; j < NV - 1; j++)
    for (let i = 0; i < NU; i++) {
      const a = j * W + i, b = a + 1, c = a + W + 1, d = a + W
      indices[q++] = a
      indices[q++] = b
      indices[q++] = c
      indices[q++] = a
      indices[q++] = c
      indices[q++] = d
    }
  for (let i = 0; i < NU; i++) {
    const a = (NV - 1) * W + i
    indices[q++] = a
    indices[q++] = a + 1
    indices[q++] = poleStart + i
  }
  for (let i = 0; i < NU; i++) {
    indices[q++] = capCentre
    indices[q++] = capStart + i + 1
    indices[q++] = capStart + i
  }
  if (q !== indices.length) throw new Error(`sculpt: expected ${indices.length} indices, wrote ${q}`)

  // cavity = displacement minus its local average
  const blur = new Float32Array(W * NV)
  const R = 5
  for (let j = 0; j < NV; j++)
    for (let i = 0; i <= NU; i++) {
      let s = 0, n = 0
      for (let dj = -R; dj <= R; dj += 1) {
        const jj = j + dj
        if (jj < 0 || jj >= NV) continue
        for (let di = -R; di <= R; di += 1) {
          s += disp[jj * W + ((i + di + NU) % NU)]
          n++
        }
      }
      blur[j * W + i] = s / n
    }
  const sample = (grid, u, v) => {
    const fi = u * NU, fj = clamp(v * NV, 0, NV - 1.001)
    const i0 = Math.floor(fi) % NU, j0 = Math.floor(fj)
    const tu = fi - Math.floor(fi), tv = fj - j0
    const g = (j, i) => grid[Math.min(NV - 1, j) * W + (i % NU)]
    return lerp(lerp(g(j0, i0), g(j0, i0 + 1), tu), lerp(g(j0 + 1, i0), g(j0 + 1, i0 + 1), tu), tv)
  }
  const TW = 2048, TH = 1024
  const atlas = new Atlas(TW, TH)
  const dark = hex('#3f2814'), mid = hex('#8a5c2c'), light = hex('#d9a75f'), pat = hex('#3a8777'), patL = hex('#79bfab')
  atlas.tile('bronze', [0, 0, TW, TH], (u, v, o) => {
    const cav = sample(disp, u, v) - sample(blur, u, v)
    const a = u * TAU
    const nx = Math.cos(a) * 1.2, nz = Math.sin(a) * 1.2, ny = v * 3
    const n = fbm3(nx * 3, ny * 3, nz * 3, 211, 5)
    const fine = fbm3(nx * 22, ny * 22, nz * 22, 212, 3)
    const ridge = smoothstep(0.0002, 0.002, cav), hollow = smoothstep(-0.0005, -0.003, cav)
    let c = cmix(mid, light, ridge * 0.85 + 0.1 * fine)
    c = cmix(c, dark, clamp(hollow * 0.75 + 0.25 * (0.5 - n)))
    const streak = perlin3(nx * 14, ny * 1.2, nz * 14, 213) * 0.5 + 0.5
    const pa = clamp(hollow * 0.55 + 0.5 * smoothstep(0.15, 0.6, n) * (0.35 + 0.65 * streak) - 0.3 * ridge - 0.14)
    c = cmix(c, cmix(pat, patL, clamp(0.5 + fine)), pa)
    o.r = c[0]
    o.g = c[1]
    o.b = c[2]
    o.metal = clamp(1 - 0.75 * pa)
    o.rough = clamp(0.3 + 0.5 * pa + 0.18 * (1 - ridge) + 0.08 * fine)
  }, 0)
  const enc = await atlas.encode({ jpegQuality: 88, mrScale: 0.5, normal: true, normalScale: 0.5 })
  const doc = buildDocument({
    name: 'BronzeBust',
    primitives: [{ geo: { positions, normals, uvs, indices }, material: atlasMaterial('BronzeBust', enc) }]
  })
  return emit(DEMO_MODELS, `${SCULPT_META.slug}.glb`, doc)
}

/** pattern(x, y) → [r, g, b] 0..255. */
async function patternPng(w, h, pattern) {
  const buf = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = pattern(x, y)
      buf[(y * w + x) * 3] = c[0]
      buf[(y * w + x) * 3 + 1] = c[1]
      buf[(y * w + x) * 3 + 2] = c[2]
    }
  return sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer()
}

function rawBox(size, centre) {
  const positions = [], normals = [], indices = []
  for (const f of BOX_FACES) {
    const start = positions.length / 3
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      for (let k = 0; k < 3; k++) positions.push(centre[k] + (f.n[k] + f.r[k] * su + f.t[k] * sv) * (size[k] / 2))
      normals.push(...f.n)
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3)
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: null, indices: new Uint16Array(indices) }
}

async function buildFixtures() {
  // untextured unit cube centred on the origin
  await emit(FIXTURE_MODELS, 'cube.glb', buildDocument({
    name: 'Cube',
    primitives: [{ geo: rawBox([1, 1, 1], [0, 0, 0]), material: { name: 'CubeMaterial', baseColorFactor: [0.8, 0.3, 0.2, 1], metallic: 0, roughness: 0.6 } }]
  }))

  // 2 x 2 m plane, 64 x 64 checker
  const checker = await patternPng(64, 64, (x, y) => (((x >> 3) + (y >> 3)) % 2 === 0 ? [236, 236, 240] : [124, 92, 255]))
  await emit(FIXTURE_MODELS, 'textured-plane.glb', buildDocument({
    name: 'TexturedPlane',
    primitives: [{
      geo: {
        positions: new Float32Array([-1, 0, 1, 1, 0, 1, 1, 0, -1, -1, 0, -1]),
        normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
        uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
        indices: new Uint16Array([0, 1, 2, 0, 2, 3])
      },
      material: { name: 'Checker', metallic: 0, roughness: 0.8, doubleSided: true, baseColor: { png: checker, name: 'Checker_BaseColor' } }
    }]
  }))
}

// Same ids as AssetCategory (src/shared/domain/asset.ts) and AssetTypeId (src/shared/domain/preset.ts).
const CATEGORIES = new Set(['character', 'vehicle', 'creature', 'building', 'furniture', 'prop', 'weapon', 'clothing', 'machine', 'food', 'nature', 'abstract'])
/** Closest asset type per model, the demo provider also matches on the chosen preset. */
const ASSET_TYPES = {
  'wooden-crate': 'prop_medium', barrel: 'prop_medium', sword: 'weapon', shield: 'weapon', chair: 'furniture', table: 'furniture', tree: 'foliage', rock: 'prop_large',
  cottage: 'building', rocket: 'vehicle', donut: 'food', gear: 'prop_small', 'knot-sculpture': 'prop_medium', robot: 'character_humanoid', 'wizard-hat': 'clothing_accessory',
  chick: 'creature_quadruped', 'sculpt-highpoly': 'prop_medium'
}

async function buildDemoModels() {
  const rows = []
  for (const { meta, build } of DEMO) {
    if (ONLY && !ONLY.has(meta.slug)) continue
    const built = await build()
    const skinned = !!built.skeleton
    const geo = built.model.build({ ground: !skinned, skinned })
    const enc = await built.atlas.encode({ normal: true, ...(built.encode ?? {}) })
    const material = atlasMaterial(built.model.name, enc)
    const doc = buildDocument({ name: built.model.name, primitives: [{ geo, material }], skeleton: built.skeleton ?? null, animations: built.animations ?? [] })
    const row = await emit(DEMO_MODELS, `${meta.slug}.glb`, doc)
    rows.push({ meta, row })
  }
  return rows
}

const catalogRow = (meta, row, tier) => ({
  slug: meta.slug,
  file: `models/${meta.slug}.glb`,
  name: meta.name,
  category: meta.category,
  assetType: ASSET_TYPES[meta.slug] ?? null,
  keywords: meta.keywords,
  tier,
  triangles: row.triangles,
  vertices: row.vertices,
  rigged: row.skins > 0,
  joints: row.joints,
  animations: row.animations.map((a) => a.name),
  size: row.size,
  bounds: row.bounds,
  bytes: row.bytes,
  textures: row.textures.map((t) => ({ name: t.name, mime: t.mime, width: t.width, height: t.height }))
})

function printTable(rows) {
  const head = ['file', 'tris', 'verts', 'prims', 'mats', 'tex', 'skin', 'anim', 'KB', 'E/W/I/H']
  const body = rows.map((r) => [
    r.file, String(r.triangles), String(r.vertices), String(r.primitives), String(r.materials), String(r.textures.length), r.skins ? `${r.joints}j` : '-',
    String(r.animations.length), (r.bytes / 1024).toFixed(0), `${r.validation.errors}/${r.validation.warnings}/${r.validation.infos}/${r.validation.hints}`
  ])
  const w = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)))
  const line = (cells) => cells.map((c, i) => (i === 0 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ')
  console.log(line(head))
  console.log(w.map((n) => '-'.repeat(n)).join('  '))
  for (const b of body) console.log(line(b))
}

async function main() {
  const t0 = performance.now()
  const slugs = [...DEMO.map((d) => d.meta.slug), SCULPT_META.slug]
  const unknown = [...(ONLY ?? [])].filter((name) => !slugs.includes(name))
  if (unknown.length) throw new Error(`--only: unknown model ${unknown.join(', ')}`)
  console.log('Building demo models …')
  const demoRows = await buildDemoModels()
  let sculptRow = null
  if (!ONLY || ONLY.has(SCULPT_META.slug)) {
    console.log('Building high-poly sculpt …')
    sculptRow = await buildSculpt()
  }
  if (!ONLY) {
    console.log('Building test fixtures …')
    await buildFixtures()
  }
  console.log('')
  printTable(reports)
  console.log('')

  // size budget of the demo library
  const problems = []
  for (const { meta, row } of demoRows) {
    if (row.triangles < 300 || row.triangles > 6000) problems.push(`${meta.slug}: ${row.triangles} triangles is outside 300–6,000`)
    if (Math.abs(row.bounds.min[1]) > 1e-3) problems.push(`${meta.slug}: bottom is at y = ${row.bounds.min[1]}, expected 0`)
    const cx = (row.bounds.min[0] + row.bounds.max[0]) / 2, cz = (row.bounds.min[2] + row.bounds.max[2]) / 2
    if (Math.abs(cx) > 0.02 * row.size[0] + 1e-3 || Math.abs(cz) > 0.02 * row.size[2] + 1e-3) problems.push(`${meta.slug}: not centred (${cx.toFixed(3)}, ${cz.toFixed(3)})`)
    if (row.materials !== 1) problems.push(`${meta.slug}: ${row.materials} materials`)
    if (!CATEGORIES.has(meta.category)) problems.push(`${meta.slug}: unknown category ${meta.category}`)
  }
  if (sculptRow && sculptRow.triangles !== 250000) problems.push(`sculpt: ${sculptRow.triangles} triangles, expected 250,000`)
  if (problems.length) {
    for (const p of problems) console.error('PROBLEM', p)
    process.exitCode = 1
  }

  if (!ONLY) {
    const catalog = {
      schema: 1,
      generator: 'scripts/make-fixtures.mjs',
      models: [...demoRows.map(({ meta, row }) => catalogRow(meta, row, 'lowpoly')), catalogRow(SCULPT_META, sculptRow, 'highpoly')]
    }
    await writeFile(join(DEMO_DIR, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n')
    console.log(`catalog  → ${relative(ROOT, join(DEMO_DIR, 'catalog.json'))} (${catalog.models.length} models)`)
  }
  const total = reports.reduce((n, r) => n + r.bytes, 0)
  console.log(`${reports.length} GLB written, ${(total / 1048576).toFixed(1)} MB, ${((performance.now() - t0) / 1000).toFixed(1)} s`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
