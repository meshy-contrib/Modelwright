#!/usr/bin/env node
// Fetches the background-removal model (U²-Net-P, Apache-2.0) and copies the onnxruntime-web runtime files.
//
//   node scripts/fetch-models.mjs            download or verify the model, copy the runtime
//   node scripts/fetch-models.mjs --check    verify only, exit 1 when anything is missing or different
//
// Behind a proxy:  NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://host:port
// Mirror:          M3D_U2NETP_URL=https://…/u2netp.onnx

import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MODELS_DIR = join(ROOT, 'src', 'renderer', 'public', 'models')
const ORT_DIR = join(ROOT, 'src', 'renderer', 'public', 'vendor', 'ort')
const ORT_PKG = join(ROOT, 'node_modules', 'onnxruntime-web')
const CHECK_ONLY = process.argv.includes('--check')

const MODEL = {
  file: 'u2netp.onnx',
  title: 'U²-Net-P (u2netp) salient object detection',
  url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
  bytes: 4574861,
  md5: '8e83ca70e441ab06c318d82300c84806',
  license: 'Apache-2.0',
  upstream: 'https://github.com/xuebinqin/U-2-Net',
  input: '1 × 3 × 320 × 320 float32, RGB, (x / 255 - mean) / std with mean (0.485, 0.456, 0.406) and std (0.229, 0.224, 0.225)',
  output: 'seven 1 × 1 × 320 × 320 saliency maps, the first is the fused mask'
}

const rel = (p) => relative(ROOT, p).replaceAll('\\', '/')
/** null when the file is missing. */
const read = (p) => readFile(p).catch(() => null)
const isModel = (buf) => buf.length === MODEL.bytes && createHash('md5').update(buf).digest('hex') === MODEL.md5

async function fetchModel() {
  const dest = join(MODELS_DIR, MODEL.file)
  const present = await read(dest)
  if (present !== null && isModel(present)) {
    console.log(`model ${MODEL.file}: up to date`)
    return
  }
  if (CHECK_ONLY) throw new Error(`${rel(dest)} is ${present === null ? 'missing' : 'not the expected file'}`)
  const url = process.env.M3D_U2NETP_URL || MODEL.url
  if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
    console.warn('HTTPS_PROXY ignored, NODE_USE_ENV_PROXY=1 is not set')
  }
  let res
  try {
    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(300000), headers: { 'user-agent': 'modelwright-fetch-models' } })
  } catch (e) {
    throw new Error(`download of ${url} failed: ${e instanceof Error ? e.message : String(e)}${e?.cause ? ` (${e.cause.code ?? e.cause.message ?? e.cause})` : ''}`)
  }
  if (!res.ok) throw new Error(`download of ${url} failed: HTTP ${res.status} ${res.statusText}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (!isModel(buf)) throw new Error(`the file downloaded from ${url} is not the expected model`)
  await mkdir(MODELS_DIR, { recursive: true })
  const part = `${dest}.part`
  await writeFile(part, buf)
  await rename(part, dest)
  console.log(`model ${MODEL.file}: downloaded`)
}

async function writeModelLicenses() {
  const text = `# Bundled models

Written by \`node scripts/fetch-models.mjs\`.

## ${MODEL.file}

${MODEL.title}, ${MODEL.license}

- Source: ${MODEL.url}
  (ONNX export distributed with the rembg project, https://github.com/danielgatis/rembg, unmodified)
- Original work: "U²-Net: Going Deeper with Nested U-Structure for Salient Object Detection", Xuebin Qin, Zichen Zhang,
  Chenyang Huang, Masood Dehghan, Osmar R. Zaiane and Martin Jagersand, Pattern Recognition 106 (2020), 107404.
  Code and weights: ${MODEL.upstream}
- License: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0
- Input: ${MODEL.input}
- Output: ${MODEL.output}
`
  await writeFile(join(MODELS_DIR, 'LICENSES.md'), text)
  console.log('model LICENSES.md: written')
}

/** Runtime files that the "./webgpu" export of the installed package loads. */
async function ortRuntimeFiles() {
  const pkg = JSON.parse(await readFile(join(ORT_PKG, 'package.json'), 'utf8'))
  const exp = pkg.exports?.['./webgpu']?.import
  const entries = typeof exp === 'string' ? [exp] : Object.values(exp ?? {})
  if (entries.length === 0) throw new Error('onnxruntime-web: no "./webgpu" import export found')
  const dist = join(ORT_PKG, 'dist')
  const present = new Set(await readdir(dist))
  const names = new Set()
  const scan = async (file) => {
    const src = await readFile(file, 'utf8')
    for (const m of src.matchAll(/ort-wasm[A-Za-z0-9.-]*\.(?:mjs|wasm)/g)) {
      const name = m[0]
      if (names.has(name)) continue
      if (!present.has(name)) throw new Error(`onnxruntime-web: ${rel(file)} refers to ${name}, which is not in dist/`)
      names.add(name)
      if (name.endsWith('.mjs')) await scan(join(dist, name))
    }
  }
  for (const e of entries) await scan(join(ORT_PKG, e))
  if (![...names].some((n) => n.endsWith('.wasm')) || ![...names].some((n) => n.endsWith('.mjs'))) {
    throw new Error(`onnxruntime-web: unexpected runtime file set [${[...names].join(', ')}]`)
  }
  return { version: pkg.version, license: pkg.license, names: [...names].sort(), dist }
}

async function vendorOrt() {
  const { version, license, names, dist } = await ortRuntimeFiles()
  if (!CHECK_ONLY) await mkdir(ORT_DIR, { recursive: true })
  const rows = []
  for (const name of names) {
    const src = await readFile(join(dist, name))
    const dest = join(ORT_DIR, name)
    const present = await read(dest)
    const same = present !== null && present.equals(src)
    if (!same) {
      if (CHECK_ONLY) throw new Error(`${rel(dest)} ${present === null ? 'is missing' : 'differs from the installed package'}`)
      await writeFile(dest, src)
    }
    rows.push(`| \`${name}\` | ${src.length} |`)
    console.log(`ort ${name}: ${same ? 'up to date' : 'copied'}`)
  }
  // leftovers of another build flavour or version
  for (const f of await readdir(ORT_DIR)) {
    if (/^ort[-.].*\.(mjs|wasm|js)$/.test(f) && !names.includes(f)) {
      if (CHECK_ONLY) throw new Error(`${rel(join(ORT_DIR, f))} belongs to another version`)
      await rm(join(ORT_DIR, f))
      console.log(`ort ${f}: removed`)
    }
  }
  if (CHECK_ONLY) return
  await writeFile(
    join(ORT_DIR, 'README.md'),
    `# onnxruntime-web runtime files

Copied by \`node scripts/fetch-models.mjs\` from \`node_modules/onnxruntime-web/dist\` (version ${version}, license ${license},
https://github.com/microsoft/onnxruntime). Run the script again after changing the package version.

| File | Bytes |
|---|---:|
${rows.join('\n')}
`
  )
  console.log('ort README.md: written')
}

async function main() {
  await fetchModel()
  if (!CHECK_ONLY) await writeModelLicenses()
  await vendorOrt()
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(1)
})
