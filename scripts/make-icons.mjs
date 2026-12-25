#!/usr/bin/env node
// Draws build/icon.png, build/icon.ico and resources/brand/icon-256.png from resources/brand/mark.svg.
//
//   node scripts/make-icons.mjs
//
// Every size is rasterised from vector; small sizes get a tighter layout.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MARK = join(ROOT, 'resources', 'brand', 'mark.svg')
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

async function loadMark() {
  const src = await readFile(MARK, 'utf8')
  const viewBox = /viewBox="([^"]+)"/.exec(src)?.[1]
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(src)?.[1]
  if (!viewBox || !inner) throw new Error('mark.svg: could not find the viewBox / contents')
  const [, , w, h] = viewBox.split(/\s+/).map(Number)
  return { viewBox, inner, aspect: w / h }
}

function iconSvg(mark, size) {
  const small = size <= 32
  const margin = small ? 0 : size <= 64 ? 24 : 52
  const tile = 1024 - margin * 2
  const radius = tile * (small ? 0.2 : 0.225)
  const markSize = tile * (size <= 16 ? 0.8 : small ? 0.74 : size <= 64 ? 0.68 : 0.64)
  const mx = (1024 - markSize) / 2
  const my = (1024 - markSize) / 2 + tile * 0.004
  // more contrast between the faces at small sizes
  let inner = mark.inner
  if (small) inner = inner.replace('opacity=".72"', 'opacity=".84"').replace('opacity=".46"', 'opacity=".62"')
  const edge = small ? '' : `<rect x="${margin + 3}" y="${margin + 3}" width="${tile - 6}" height="${tile - 6}" rx="${radius - 3}" fill="none" stroke="url(#edge)" stroke-width="6"/>`
  const glow = small ? '' : `<ellipse cx="512" cy="${512 + tile * 0.02}" rx="${tile * 0.46}" ry="${tile * 0.42}" fill="url(#glow)"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1d2029"/>
      <stop offset="1" stop-color="#0b0c0f"/>
    </linearGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="0.5" stop-color="#ffffff" stop-opacity="0.03"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0.3"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#7C5CFF" stop-opacity="0.3"/>
      <stop offset="0.6" stop-color="#4c6fff" stop-opacity="0.08"/>
      <stop offset="1" stop-color="#22D3EE" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="clip"><rect x="${margin}" y="${margin}" width="${tile}" height="${tile}" rx="${radius}"/></clipPath>
  </defs>
  <rect x="${margin}" y="${margin}" width="${tile}" height="${tile}" rx="${radius}" fill="url(#tile)"/>
  <g clip-path="url(#clip)">${glow}</g>
  ${edge}
  <svg x="${mx}" y="${my}" width="${markSize}" height="${markSize / mark.aspect}" viewBox="${mark.viewBox}">${inner}</svg>
</svg>`
}

const renderPng = (mark, size) => sharp(Buffer.from(iconSvg(mark, size))).resize(size, size).png({ compressionLevel: 9 }).toBuffer()

/** ICONDIR + ICONDIRENTRY[] + PNG data. */
function buildIco(images) {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, i) => {
    const e = 6 + i * 16
    header.writeUInt8(size >= 256 ? 0 : size, e) // width (0 = 256)
    header.writeUInt8(size >= 256 ? 0 : size, e + 1) // height
    header.writeUInt8(0, e + 2) // palette size
    header.writeUInt8(0, e + 3) // reserved
    header.writeUInt16LE(1, e + 4) // colour planes
    header.writeUInt16LE(32, e + 6) // bits per pixel
    header.writeUInt32LE(png.length, e + 8)
    header.writeUInt32LE(offset, e + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map((i) => i.png)])
}

async function main() {
  const mark = await loadMark()
  await mkdir(join(ROOT, 'build'), { recursive: true })
  const out = (p, buf) => writeFile(p, buf).then(() => console.log(`icon ${relative(ROOT, p).replaceAll('\\', '/')}: written`))

  await out(join(ROOT, 'build', 'icon.png'), await renderPng(mark, 1024))
  await out(join(ROOT, 'resources', 'brand', 'icon-256.png'), await renderPng(mark, 256))

  const images = []
  for (const size of ICO_SIZES) images.push({ size, png: await renderPng(mark, size) })
  await out(join(ROOT, 'build', 'icon.ico'), buildIco(images))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
