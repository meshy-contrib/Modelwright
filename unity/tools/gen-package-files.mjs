// Writes the .meta files of unity/com.modelwright.bridge and checks the package (GUIDs, asmdefs, versions).
// Usage:  node unity/tools/gen-package-files.mjs [--check]
//   --check  validate only, exit code 1 when a .meta is missing or differs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '..', 'com.modelwright.bridge');
const checkOnly = process.argv.includes('--check');

/** Projects refer to the files by GUID: an existing .meta keeps its own, a new file gets a random one. */
const guidOf = (metaText) => /^guid: ([0-9a-f]{32})$/m.exec(metaText ?? '')?.[1] ?? crypto.randomUUID().replaceAll('-', '');
const tail = '  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n';

function meta(rel, isDir, guid) {
  const ext = path.extname(rel).toLowerCase();
  let body = `fileFormatVersion: 2\nguid: ${guid}\n`;
  if (isDir) body += 'folderAsset: yes\nDefaultImporter:\n' + tail;
  else if (ext === '.cs') body += 'MonoImporter:\n  externalObjects: {}\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: 0\n  icon: {instanceID: 0}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n';
  else if (ext === '.asmdef') body += 'AssemblyDefinitionImporter:\n' + tail;
  else if (path.basename(rel) === 'package.json') body += 'PackageManifestImporter:\n' + tail;
  else body += 'TextScriptImporter:\n' + tail;
  return body;
}

let bad = 0;
const problem = (...a) => { bad++; console.log('PROBLEM', ...a); };

// 1. metas
let written = 0;
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.endsWith('.meta')) continue;
    if (e.name.startsWith('.') || e.name.endsWith('~')) { problem('hidden entry in the package:', path.join(dir, e.name)); continue; }
    const full = path.join(dir, e.name);
    const rel = path.relative(pkg, full);
    const have = fs.existsSync(full + '.meta') ? fs.readFileSync(full + '.meta', 'utf8') : null;
    const want = meta(rel, e.isDirectory(), guidOf(have));
    if (have !== want) {
      if (checkOnly) problem(have === null ? 'missing .meta' : 'stale .meta', rel);
      else { fs.writeFileSync(full + '.meta', want); written++; }
    }
    files.push(rel.split(path.sep).join('/') + (e.isDirectory() ? '/' : ''));
    if (e.isDirectory()) walk(full);
  }
})(pkg);

// 2. validation
const seen = new Map();
(function check(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) check(full);
    if (e.name.endsWith('.meta')) {
      const target = full.slice(0, -5);
      if (!fs.existsSync(target)) {
        if (checkOnly) problem('orphan .meta', full); else { fs.rmSync(full); console.log('removed orphan', full); }
        continue;
      }
      const t = fs.readFileSync(full, 'utf8');
      const m = /^guid: ([0-9a-f]{32})$/m.exec(t);
      if (!m || !t.startsWith('fileFormatVersion: 2\n') || t.includes('\r')) { problem('bad .meta', full); continue; }
      if (seen.has(m[1])) problem('duplicate GUID', full, seen.get(m[1]));
      seen.set(m[1], full);
    } else if (!fs.existsSync(full + '.meta')) problem('no .meta for', full);
  }
})(pkg);

// 3. package rules
const manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
const asmdef = JSON.parse(fs.readFileSync(path.join(pkg, 'Editor', 'Modelwright.Bridge.Editor.asmdef'), 'utf8'));
const rtAsmdef = JSON.parse(fs.readFileSync(path.join(pkg, 'Runtime', 'Modelwright.Bridge.Runtime.asmdef'), 'utf8'));
const core = fs.readFileSync(path.join(pkg, 'Editor', 'Core', 'BridgeCore.cs'), 'utf8');
if (manifest.name !== 'com.modelwright.bridge') problem('package.json: name');
if (manifest.unity !== '2022.3') problem('package.json: "unity" must be "2022.3"');
for (const dep of Object.keys(manifest.dependencies ?? {}))
  if (!dep.startsWith('com.unity.modules.')) problem('package.json: only built-in module dependencies are allowed, found', dep);
if (!core.includes(`PluginVersion = "${manifest.version}"`)) problem('BridgeConstants.PluginVersion differs from package.json version', manifest.version);
if (JSON.stringify(asmdef.references ?? []) !== '["Modelwright.Bridge.Runtime"]') problem('editor asmdef: the only reference allowed is Modelwright.Bridge.Runtime');
if (JSON.stringify(asmdef.includePlatforms) !== '["Editor"]') problem('editor asmdef: includePlatforms must be ["Editor"]');
if (rtAsmdef.name !== 'Modelwright.Bridge.Runtime') problem('runtime asmdef: name');
// the runtime assembly may reference the Input System, which its version define makes optional
{
  const refs = rtAsmdef.references ?? [];
  const guarded = (rtAsmdef.versionDefines ?? []).some((d) => d.name === 'com.unity.inputsystem' && d.define === 'MODELWRIGHT_INPUT_SYSTEM');
  if (refs.some((r) => r !== 'Unity.InputSystem')) problem('runtime asmdef: the only reference allowed is the optional Unity.InputSystem');
  if (refs.includes('Unity.InputSystem') && !guarded) problem('runtime asmdef: Unity.InputSystem needs the com.unity.inputsystem version define MODELWRIGHT_INPUT_SYSTEM');
}
if ((rtAsmdef.includePlatforms ?? []).length !== 0) problem('runtime asmdef: includePlatforms must stay empty (every platform)');
// a released version keeps its contents: the app's installer skips a package of the same version
{
  const shipped = JSON.parse(fs.readFileSync(path.join(here, 'shipped-plugin-versions.json'), 'utf8'));
  if (typeof shipped[manifest.version] === 'string') {
    const all = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full); else all.push(path.relative(pkg, full).split(path.sep).join('/'));
      }
    })(pkg);
    all.sort();
    const text = all.map((rel) => crypto.createHash('sha256').update(fs.readFileSync(path.join(pkg, rel))).digest('hex') + '  ' + rel).join('\n') + '\n';
    const now = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
    if (now !== shipped[manifest.version]) problem(`version ${manifest.version} is already released, raise the version in package.json and BridgeCore.cs`);
  }
}
for (const f of files) if (f.endsWith('.cs') && /[^\x00-\x7F]/.test(f)) problem('non-ASCII file name', f);
for (const f of files.filter(x => x.endsWith('.cs'))) {
  const text = fs.readFileSync(path.join(pkg, f), 'utf8');
  if (text.charCodeAt(0) === 0xFEFF) problem('BOM in', f);
  if (text.includes('\r')) problem('CRLF in', f);
}

console.log(`package ${manifest.name} ${manifest.version} (unity ${manifest.unity})`);
for (const f of files) console.log('  ' + f);
console.log(`entries: ${files.length}, metas ${checkOnly ? 'checked' : 'written'}: ${checkOnly ? seen.size : written}, guids: ${seen.size}, problems: ${bad}`);
process.exit(bad ? 1 : 0);
