// Copies the Draco and Basis (KTX2) decoders of the `three` package to src/renderer/public/vendor.
//
//   node scripts/copy-three-decoders.mjs            copy
//   node scripts/copy-three-decoders.mjs --check    exit 1 when something is missing or stale
//
// basis_transcoder.js is patched: its Emscripten glue uses `new Function(...)`, which the app's CSP forbids. The
// closures below are what Emscripten emits with -sDYNAMIC_EXECUTION=0.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const libs = join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs')
const vendor = join(root, 'src', 'renderer', 'public', 'vendor')

/** Replaces the text from `start` up to `end` with `replacement`. */
function replaceSpan(source, start, end, replacement, what) {
  const from = source.indexOf(start)
  const to = from < 0 ? -1 : source.indexOf(end, from)
  if (from < 0 || to < 0 || source.indexOf(start, from + 1) >= 0) {
    throw new Error(`basis_transcoder.js: cannot find ${what}, update patchBasisTranscoder()`)
  }
  return source.slice(0, from) + replacement + source.slice(to)
}

// check the argument count, convert `this` and the arguments to wire types, call, run destructors, convert back
const CRAFT_INVOKER = `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc,isAsync){
var argCount=argTypes.length;
if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;
var needsDestructorStack=usesDestructorStack(argTypes);
var returns=argTypes[0].name!=="void";
var expectedArgCount=argCount-2;
var invokerFn=function(...args){
if(args.length!==expectedArgCount){throwBindingError("function "+humanName+" called with "+args.length+" arguments, expected "+expectedArgCount)}
var destructors=needsDestructorStack?[]:null;
var invokerArgs=[cppTargetFunc];
var wired=new Array(expectedArgCount);
var thisWired;
if(isClassMethodFunc){thisWired=argTypes[1]["toWireType"](destructors,this);invokerArgs.push(thisWired)}
for(var i=0;i<expectedArgCount;++i){wired[i]=argTypes[i+2]["toWireType"](destructors,args[i]);invokerArgs.push(wired[i])}
var rv=cppInvokerFunc(...invokerArgs);
if(needsDestructorStack){runDestructors(destructors)}
else{
for(var j=isClassMethodFunc?1:2;j<argTypes.length;++j){
if(argTypes[j].destructorFunction!==null){argTypes[j].destructorFunction(j===1?thisWired:wired[j-2])}
}
}
if(returns){return argTypes[0]["fromWireType"](rv)}
};
return createNamedFunction(humanName,invokerFn)}`

// kind 0 = method call on `obj`, 1 = constructor, else a plain call whose first argument is `this`
const EMVAL_METHOD_CALLER = `var __emval_get_method_caller=(argCount,argTypes,kind)=>{
var types=emval_lookupTypes(argCount,argTypes);var retType=types.shift();argCount--;
var invokerFunction=function(obj,func,destructorsRef,args){
var offset=0;var argv=[];
for(var i=0;i<argCount;++i){argv.push(types[i].readValueFromPointer(args+offset));offset+=types[i]["argPackAdvance"]}
var rv=kind===1?reflectConstruct(func,argv):kind===0?func.apply(obj,argv):func.call(...argv);
if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}
};
var functionName=\`methodCaller<(\${types.map(t=>t.name).join(", ")}) => \${retType.name}>\`;
return emval_addMethodCaller(createNamedFunction(functionName,invokerFunction))};`

const PATCH_BANNER =
  '/* Modelwright: patched by scripts/copy-three-decoders.mjs, embind works without `new Function`. */\n'

function patchBasisTranscoder(source) {
  let out = source
  out = replaceSpan(out, 'function craftInvokerFunction(', 'var __embind_register_class_constructor=', CRAFT_INVOKER, 'craftInvokerFunction()')
  out = replaceSpan(out, 'var __emval_get_method_caller=', 'var __emval_get_module_property=', EMVAL_METHOD_CALLER, '__emval_get_method_caller()')
  const calls = out.match(/newFunc\(/g) ?? []
  if (calls.length !== 1 || !out.includes('function newFunc(')) {
    throw new Error('basis_transcoder.js: newFunc is still called after the patch')
  }
  if (/\beval\(|new Function\(/.test(out)) throw new Error('basis_transcoder.js: eval / new Function found after the patch')
  return PATCH_BANNER + out
}

/** [source folder under three/examples/jsm/libs, target folder under public/vendor, files, text patches] */
const SETS = [
  // GLTFLoader needs the `gltf` build of Draco. Its WebIDL glue runs under the CSP unpatched.
  ['draco/gltf', 'draco', ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'], {}],
  ['basis', 'basis', ['basis_transcoder.js', 'basis_transcoder.wasm'], { 'basis_transcoder.js': patchBasisTranscoder }]
]

function main() {
  const check = process.argv.includes('--check')
  let stale = 0

  for (const [from, to, files, patches] of SETS) {
    const srcDir = join(libs, ...from.split('/'))
    const dstDir = join(vendor, to)
    if (!check) mkdirSync(dstDir, { recursive: true })
    for (const file of files) {
      const src = join(srcDir, file)
      const dst = join(dstDir, file)
      if (!existsSync(src)) {
        console.error(`missing in three package: ${src}`)
        process.exit(1)
      }
      const patch = patches[file]
      const wanted = patch ? Buffer.from(patch(readFileSync(src, 'utf8')), 'utf8') : readFileSync(src)
      const same = existsSync(dst) && readFileSync(dst).equals(wanted)
      if (!same && check) stale++
      else if (!same) writeFileSync(dst, wanted)
      console.log(`decoder ${file}: ${same ? 'up to date' : check ? 'missing or stale' : 'copied'}`)
    }
  }
  if (stale > 0) process.exit(1)
}

main()
