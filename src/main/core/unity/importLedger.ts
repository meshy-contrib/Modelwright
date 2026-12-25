// Import commands an editor may still carry out. A delivery folder with an open row is not rewritten.
// A row ends with an answer, a goodbye or new session of the editor, or a released project lock.
// Sends of earlier versions have no command id and use `legacy:<delivery id>`.

import type { AckRequest, BridgeCommand } from '@shared/bridge/protocol'
import path from 'node:path'
import type { Db } from '../../db/types'
import { physicalProjectKey } from './paths'

export function commandFolder(manifestPath: string): string {
  return path.posix.dirname(manifestPath.replace(/\\/g, '/')).toLowerCase()
}

export interface LedgerRow {
  commandId: string
  deliveryId: string
  sessionId: string
  /** Editors started after this moment cannot have the command. */
  since: string
}

export interface ImportLedger {
  handed(command: BridgeCommand, projectPath: string, sessionId: string): void
  answered(ack: AckRequest): boolean
  heldByEarlierVersion(deliveryId: string, projectPath: string, manifestPath: string, sinceIso: string): void
  adoptEarlierVersion(projectPath: string, sessionId: string): void
  release(rows: readonly LedgerRow[]): void
  markChecked(deliveryId: string, outcome: string): void
  isChecked(deliveryId: string): boolean
  knows(commandId: string): boolean
  heldIn(projectPath: string, folder: string): LedgerRow[]
  openIn(projectPath: string): LedgerRow[]
  /** Ends the rows of all other sessions, except the ids in `keep` (still queued). */
  releaseOtherSessions(projectPath: string, liveSession: string | null, keep: readonly string[]): LedgerRow[]
  /** The session said goodbye; ends rows of earlier versions too. */
  releaseSession(projectPath: string, sessionId: string): LedgerRow[]
  answers(): Array<{ commandId: string; ack: AckRequest }>
  forget(commandId: string): void
  forgetAnswered(deliveryId: string): void
}

export function createImportLedger(db: Db): ImportLedger {
  const nowIso = (): string => new Date().toISOString()
  const rowsOf = (rows: Array<{ command_id: string; delivery_id: string; session_id: string; created_at: string }>): LedgerRow[] =>
    rows.map((row) => ({ commandId: row.command_id, deliveryId: row.delivery_id, sessionId: row.session_id, since: row.created_at }))

  return {
    handed(command, projectPath, sessionId) {
      const at = nowIso()
      db.run(
        `INSERT INTO import_commands (command_id, delivery_id, project_key, folder, session_id, state, ack, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'handed', NULL, ?, ?)
         ON CONFLICT(command_id) DO UPDATE SET session_id = excluded.session_id, updated_at = excluded.updated_at
         WHERE import_commands.state = 'handed'`,
        command.id,
        command.deliveryId ?? '',
        physicalProjectKey(projectPath),
        commandFolder(command.manifestPath ?? ''),
        sessionId,
        at,
        at
      )
    },

    heldByEarlierVersion(deliveryId, projectPath, manifestPath, sinceIso) {
      const at = nowIso()
      db.run(
        `INSERT OR IGNORE INTO import_commands (command_id, delivery_id, project_key, folder, session_id, state, ack, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', 'handed', NULL, ?, ?)`,
        `legacy:${deliveryId}`,
        deliveryId,
        physicalProjectKey(projectPath),
        commandFolder(manifestPath),
        sinceIso,
        at
      )
    },

    adoptEarlierVersion(projectPath, sessionId) {
      db.run(`UPDATE import_commands SET session_id = ? WHERE project_key = ? AND session_id = '' AND state = 'handed'`, sessionId, physicalProjectKey(projectPath))
    },

    release(rows) {
      for (const row of rows) {
        const gone = db.run(`DELETE FROM import_commands WHERE command_id = ? AND session_id = ? AND state = 'handed'`, row.commandId, row.sessionId)
        if (Number(gone.changes) > 0 && row.commandId.startsWith('legacy:')) this.markChecked(row.deliveryId, 'ended')
      }
    },

    markChecked(deliveryId, outcome) {
      db.run('INSERT OR IGNORE INTO import_legacy_checked (delivery_id, outcome, at) VALUES (?, ?, ?)', deliveryId, outcome, nowIso())
    },

    isChecked(deliveryId) {
      return db.get('SELECT 1 AS found FROM import_legacy_checked WHERE delivery_id = ?', deliveryId) !== undefined
    },

    answered(ack) {
      const result = db.run(
        `UPDATE import_commands SET state = 'answered', ack = ?, updated_at = ? WHERE state = 'handed' AND (command_id = ? OR command_id = ?)`,
        JSON.stringify(ack),
        nowIso(),
        ack.commandId,
        `legacy:${ack.deliveryId}`
      )
      if (Number(result.changes) === 0) return false
      this.markChecked(ack.deliveryId, 'answered')
      return true
    },

    knows(commandId) {
      return db.get('SELECT 1 AS found FROM import_commands WHERE command_id = ?', commandId) !== undefined
    },

    heldIn(projectPath, folder) {
      return rowsOf(
        db.all(
          `SELECT command_id, delivery_id, session_id, created_at FROM import_commands WHERE project_key = ? AND folder = ? AND state = 'handed'`,
          physicalProjectKey(projectPath),
          folder.toLowerCase()
        )
      )
    },

    openIn(projectPath) {
      return rowsOf(db.all(`SELECT command_id, delivery_id, session_id, created_at FROM import_commands WHERE project_key = ? AND state = 'handed'`, physicalProjectKey(projectPath)))
    },

    releaseOtherSessions(projectPath, liveSession, keep) {
      const released: LedgerRow[] = []
      for (const row of this.openIn(projectPath)) {
        if (row.sessionId === liveSession || keep.includes(row.commandId)) continue
        if (row.sessionId === '' && liveSession !== null) continue
        this.release([row])
        released.push(row)
      }
      return released
    },

    releaseSession(projectPath, sessionId) {
      const rows = this.openIn(projectPath).filter((row) => row.sessionId === sessionId || row.sessionId === '')
      this.release(rows)
      return rows
    },

    answers() {
      const out: Array<{ commandId: string; ack: AckRequest }> = []
      for (const row of db.all<{ command_id: string; ack: string | null }>(`SELECT command_id, ack FROM import_commands WHERE state = 'answered'`)) {
        try {
          out.push({ commandId: row.command_id, ack: JSON.parse(row.ack ?? '') as AckRequest })
        } catch {
          db.run('DELETE FROM import_commands WHERE command_id = ?', row.command_id)
        }
      }
      return out
    },

    forget(commandId) {
      db.run('DELETE FROM import_commands WHERE command_id = ?', commandId)
    },

    forgetAnswered(deliveryId) {
      db.run(`DELETE FROM import_commands WHERE delivery_id = ? AND state = 'answered'`, deliveryId)
    }
  }
}
