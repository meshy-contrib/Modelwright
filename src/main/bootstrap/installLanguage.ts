// The interactive NSIS installer writes the picked language to `resources\install-language.txt`.
// A file newer than the last one applied switches the app's language once.

import { readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isLocale, localeOfTag } from '@shared/common'
import type { Locale } from '@shared/common'

export const INSTALL_LANGUAGE_FILE = 'install-language.txt'
const INSTALL_LANGUAGE_APPLIED = 'install-language.applied'

export interface InstallLanguage {
  locale: Locale
  stamp: string
}

/** The file holds a locale ("ja") or an NSIS language id ("1041"). */
export function readInstallLanguage(file: string): InstallLanguage | null {
  try {
    const raw = readFileSync(file, 'utf8').replace(/^﻿/, '').trim()
    if (raw === '' || raw.length > 16) return null
    const locale = isLocale(raw) ? raw : /^(\d{4}|[a-z]{2}([-_][A-Za-z]{2,4})*)$/.test(raw) ? localeOfTag(raw) : null
    if (locale === null) return null
    return { locale, stamp: String(Math.round(statSync(file).mtimeMs)) }
  } catch {
    return null
  }
}

function installLanguagePending(dataDir: string, found: InstallLanguage): boolean {
  try {
    return readFileSync(path.join(dataDir, INSTALL_LANGUAGE_APPLIED), 'utf8').trim() !== found.stamp
  } catch {
    return true
  }
}

/** `deferred`: settings file unreadable, the next start tries again. `none`: applied before. */
export async function applyInstallLanguage(
  settings: { patch(patch: { language: Locale }): Promise<unknown> },
  dataDir: string,
  found: InstallLanguage
): Promise<{ outcome: 'applied' | 'none' } | { outcome: 'deferred'; error: unknown }> {
  if (!installLanguagePending(dataDir, found)) return { outcome: 'none' }
  try {
    await settings.patch({ language: found.locale })
  } catch (error) {
    return { outcome: 'deferred', error }
  }
  markInstallLanguageApplied(dataDir, found)
  return { outcome: 'applied' }
}

function markInstallLanguageApplied(dataDir: string, found: InstallLanguage): void {
  try {
    writeFileSync(path.join(dataDir, INSTALL_LANGUAGE_APPLIED), found.stamp)
  } catch {
    // data folder not writable
  }
}
