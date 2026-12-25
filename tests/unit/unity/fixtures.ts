// Fixture Unity / Tuanjie projects in temp directories.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const created: string[] = []

export function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `m3d-${prefix}-`))
  created.push(dir)
  return dir
}

export function cleanupTempDirs(): void {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

export function write(file: string, text: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** Tuanjie 1.x writes an opaque Base64 token where Unity has 32 hex characters. */
export const TUANJIE_OPAQUE_GUID = 'XXsY5nz7AnlSwICSvool7+1Vf7qL69FQuk4ZRf3f/jRh27pbB6JJaNg='

export interface ProjectOptions {
  /** e.g. "2022.3.62f3" */
  version: string
  tuanjieVersion?: string
  pluginVersion?: string
}

export function createProject(root: string, name: string, options: ProjectOptions): string {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'Assets'), { recursive: true })

  const versionLines = [`m_EditorVersion: ${options.version}`, `m_EditorVersionWithRevision: ${options.version} (4d1c4dc33c81)`]
  if (options.tuanjieVersion !== undefined) versionLines.push(`m_TuanjieEditorVersion: ${options.tuanjieVersion}`)
  write(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'), versionLines.join('\n') + '\n')
  write(path.join(dir, 'Packages', 'manifest.json'), JSON.stringify({ dependencies: { 'com.unity.modules.physics': '1.0.0' } }, null, 2) + '\n')
  write(
    path.join(dir, 'ProjectSettings', 'GraphicsSettings.asset'),
    '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!30 &1\nGraphicsSettings:\n  m_ObjectHideFlags: 0\n  serializedVersion: 14\n  m_CustomRenderPipeline: {fileID: 0}\n  m_TransparencySortMode: 0\n'
  )
  if (options.pluginVersion !== undefined) installFakePlugin(dir, options.pluginVersion)
  return dir
}

export function installFakePlugin(projectDir: string, version: string): void {
  const pkg = path.join(projectDir, 'Packages', 'com.modelwright.bridge')
  write(path.join(pkg, 'package.json'), JSON.stringify({ name: 'com.modelwright.bridge', version, unity: '2022.3' }, null, 2) + '\n')
  write(path.join(pkg, 'Editor', 'Old.cs'), `// plugin ${version}\n`)
}

/** Fingerprint of the installFakePlugin package, registered as shipped. Upgrades replace shipped packages only. */
export function fakePluginFingerprint(version: string): string {
  const sha = (text: string): string => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
  const files: Array<[string, string]> = [
    ['Editor/Old.cs', `// plugin ${version}\n`],
    ['package.json', JSON.stringify({ name: 'com.modelwright.bridge', version, unity: '2022.3' }, null, 2) + '\n']
  ]
  return sha(files.map(([rel, text]) => `${sha(text)}  ${rel}\n`).join(''))
}

export function createBundledPlugin(root: string, version: string): string {
  const dir = path.join(root, 'bundled', 'com.modelwright.bridge')
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'com.modelwright.bridge', version, unity: '2022.3' }, null, 2) + '\n')
  write(path.join(dir, 'package.json.meta'), 'fileFormatVersion: 2\nguid: c378ed784c4931afc7da593462f52030\n')
  write(path.join(dir, 'Editor', 'Core', 'BridgeClient.cs'), `// bundled ${version}\n`)
  write(path.join(dir, 'Editor', 'Core', 'BridgeClient.cs.meta'), 'fileFormatVersion: 2\nguid: 0123456789abcdef0123456789abcdef\n')
  write(path.join(dir, 'Editor', 'Modelwright.Bridge.Editor.asmdef'), '{ "name": "Modelwright.Bridge.Editor" }\n')
  return dir
}

/**
 * Holds a file open from another process, so it can be read but not replaced. Windows only.
 * Resolves with the release function.
 */
export async function holdOpen(file: string): Promise<() => Promise<void>> {
  const holder = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `$f = [System.IO.File]::Open('${file.replace(/'/g, "''")}', 'Open', 'Read', 'Read'); Write-Output 'locked'; Start-Sleep -Seconds 120`],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
  )
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('lock holder did not start')), 15_000)
    holder.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('locked')) {
        clearTimeout(timer)
        resolve()
      }
    })
    holder.once('exit', () => reject(new Error('lock holder exited early')))
  })
  return async () => {
    holder.removeAllListeners('exit')
    const closed = new Promise((resolve) => holder.once('close', resolve))
    holder.kill()
    await closed
  }
}

export function listFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (abs: string, rel: string): void => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel.length > 0 ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(abs, e.name), r)
      else out.push(r)
    }
  }
  if (fs.existsSync(dir)) walk(dir, '')
  return out.sort()
}

