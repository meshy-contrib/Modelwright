import { readFile } from 'node:fs/promises'
import { validateBytes } from 'gltf-validator'
import { SIDE_FILE_MAX_BYTES, classifySideUri, lookUpSideFile } from '@main/core/mesh/sideFiles'

export interface ValidatorSummary {
  errors: number
  errorCodes: string[]
  /** False when the last pass still hit the issue limit. */
  codesComplete: boolean
}

const ISSUES_PER_PASS = 200
const MAX_PASSES = 8

async function sideFileBytes(baseDir: string, uri: string): Promise<Uint8Array> {
  const ref = classifySideUri(uri)
  if (ref.kind !== 'file') throw new Error('the resource is not a file in the model folder')
  const found = await lookUpSideFile(baseDir, ref.relative)
  if (found.status !== 'ok' || found.bytes > SIDE_FILE_MAX_BYTES) throw new Error('the resource is not available')
  const data = await readFile(found.realPath)
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}

/**
 * `baseDir` resolves the external files of a .gltf. The validator stops after 200 issues, so files with more are run
 * again with the known codes ignored until a pass completes. A validator crash is reported as one error.
 */
export async function validateModel(bytes: Uint8Array, isGlb: boolean, baseDir: string | null): Promise<ValidatorSummary> {
  try {
    const seen = new Set<string>()
    const codes = new Set<string>()
    let errors = 0
    for (let pass = 1; ; pass += 1) {
      const report = await validateBytes(bytes, {
        format: isGlb ? 'glb' : 'gltf',
        maxIssues: ISSUES_PER_PASS,
        ignoredIssues: [...seen],
        writeTimestamp: false,
        externalResourceFunction: async (uri: string) => {
          if (baseDir === null) throw new Error('no external resources')
          return sideFileBytes(baseDir, uri)
        }
      })
      errors += report.issues.numErrors
      const before = seen.size
      for (const message of report.issues.messages) {
        seen.add(message.code)
        if (message.severity === 0) codes.add(message.code)
      }
      const done = !report.issues.truncated
      if (done || pass >= MAX_PASSES || seen.size === before) return { errors, errorCodes: [...codes].sort(), codesComplete: done }
    }
  } catch {
    return { errors: 1, errorCodes: ['VALIDATOR_FAILED'], codesComplete: true }
  }
}
