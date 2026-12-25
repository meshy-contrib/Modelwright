import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { sameProject } from './paths'

interface EditorProcessInfo {
  pid: number
  name: string
  commandLine: string
}

export interface EditorProcessProbe {
  list(): Promise<EditorProcessInfo[]>
  activate(pid: number): Promise<boolean>
  /** Process start in ms since the epoch, null = unknown. */
  startedAt?(pid: number): Promise<number | null>
}

/** Asset import workers and `-batchmode` editors run on the same project path without a window or the plugin. */
export function isSecondaryEditor(commandLine: string): boolean {
  return /(^|\s)-batchmode(\s|$)/i.test(commandLine) || /-name\s+AssetImportWorker\d+/i.test(commandLine)
}

export function projectPathArg(commandLine: string): string | null {
  const m = /(?:^|\s)-projectpath\s+(?:"([^"]+)"|(\S+))/i.exec(commandLine)
  if (m === null) return null
  return m[1] ?? m[2] ?? null
}

export function findEditorProcess(processes: readonly EditorProcessInfo[], projectPath: string): EditorProcessInfo | null {
  for (const p of processes) {
    if (isSecondaryEditor(p.commandLine)) continue
    const arg = projectPathArg(p.commandLine)
    if (arg !== null && sameProject(arg, projectPath)) return p
  }
  return null
}

/** Full path in the system folder, a bare `powershell.exe` is searched along PATH. */
function systemPowerShell(): string | null {
  const root = process.env['SystemRoot'] ?? process.env['windir']
  if (root === undefined || !/^[A-Za-z]:[\\/]/.test(root)) return null
  const exe = path.win32.join(path.win32.normalize(root), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(exe) ? exe : null
}

function runPowerShell(script: string, timeoutMs: number): Promise<string | null> {
  const powershell = systemPowerShell()
  if (powershell === null) return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => resolve(error === null ? stdout : null)
    )
  })
}

/** JSON of `Select-Object ProcessId,Name,CommandLine | ConvertTo-Json`: one object or an array. */
export function parseProcessListJson(text: string): EditorProcessInfo[] {
  const trimmed = text.trim()
  if (trimmed.length === 0) return []
  let json: unknown
  try {
    json = JSON.parse(trimmed)
  } catch {
    return []
  }
  const rows = Array.isArray(json) ? json : [json]
  const out: EditorProcessInfo[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as { ProcessId?: unknown; Name?: unknown; CommandLine?: unknown }
    if (typeof r.ProcessId !== 'number') continue
    out.push({
      pid: r.ProcessId,
      name: typeof r.Name === 'string' ? r.Name : '',
      // null for processes of another user or elevation level
      commandLine: typeof r.CommandLine === 'string' ? r.CommandLine : ''
    })
  }
  return out
}

/** WMI for the process list, WScript.Shell.AppActivate for focus. Finds nothing outside Windows. */
export function createEditorProcessProbe(): EditorProcessProbe {
  if (process.platform !== 'win32') {
    return { list: () => Promise.resolve([]), activate: () => Promise.resolve(false) }
  }
  return {
    async startedAt(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return null
      const out = await runPowerShell(
        `$ErrorActionPreference = "Stop"; $p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($null -ne $p) { $p.CreationDate.ToUniversalTime().ToString("o") }`,
        8000
      )
      const at = out === null ? Number.NaN : Date.parse(out.trim())
      return Number.isFinite(at) ? at : null
    },
    async list() {
      const out = await runPowerShell(
        '$ErrorActionPreference = "Stop"; ' +
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
          "$p = @(Get-CimInstance Win32_Process -Filter \"name='Unity.exe' or name='Tuanjie.exe'\" | Select-Object ProcessId,Name,CommandLine); " +
          'if ($p.Count -gt 0) { ConvertTo-Json -InputObject $p -Compress }',
        8000
      )
      return out === null ? [] : parseProcessListJson(out)
    },
    async activate(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return false
      const out = await runPowerShell(`(New-Object -ComObject WScript.Shell).AppActivate(${pid})`, 5000)
      return out !== null && /true/i.test(out)
    }
  }
}
