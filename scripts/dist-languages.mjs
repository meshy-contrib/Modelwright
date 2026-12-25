// Builds the English and Japanese installers from the app that `npm run dist` packaged:
//   node scripts/dist-languages.mjs    ->  dist/Modelwright-Setup-<version>-x64-en.exe and …-x64-ja.exe
// They differ from the Chinese one in the language of the first page (MW_INSTALLER_LANG in build/installer.nsh).
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const unpacked = path.join(root, 'dist', 'win-unpacked')
if (!existsSync(path.join(unpacked, 'resources', 'app.asar'))) {
  console.error('dist/win-unpacked is missing: run `npm run dist` first')
  process.exit(1)
}

const LANGUAGES = [
  { code: 'en', lcid: '1033' },
  { code: 'ja', lcid: '1041' }
]

function run(command, args, env) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env }, stdio: 'inherit', shell: false })
    child.on('exit', (code) => resolve(code ?? 1))
  })
}

const builder = path.join(root, 'node_modules', 'electron-builder', 'cli.js')
for (const { code, lcid } of LANGUAGES) {
  const out = path.join(root, 'dist', `lang-${code}`)
  rmSync(out, { recursive: true, force: true })
  const name = `Modelwright-Setup-${version}-x64-${code}.exe`
  const exit = await run(
    process.execPath,
    [builder, '--win', 'nsis', '--x64', '--publish', 'never', '--prepackaged', unpacked, `-c.directories.output=${out}`, `-c.nsis.artifactName=${name}`],
    { MW_INSTALLER_LANG: lcid }
  )
  if (exit !== 0) {
    console.error(`the ${code} installer failed (exit ${exit})`)
    process.exit(1)
  }
  const built = path.join(out, name)
  if (!existsSync(built) || statSync(built).size === 0) {
    console.error(`the ${code} installer was not written: ${built}`)
    process.exit(1)
  }
  copyFileSync(built, path.join(root, 'dist', name))
  console.log(`installer ${name}: built`)
  rmSync(out, { recursive: true, force: true })
}
