# Compiles the plugin against the Unity API stubs, without Unity.
#   powershell -ExecutionPolicy Bypass -File unity\tools\check-compile.ps1 [-Csc <csc.exe>] [-ReferenceAssemblies <folder>]
# Needs Roslyn csc.exe (Visual Studio or Build Tools, 2019 / 2022), the .NET Framework 4.7.2 targeting pack and Node.
param(
  [string]$Csc = $env:M3D_CSC,
  [string]$ReferenceAssemblies = "${env:ProgramFiles(x86)}\Reference Assemblies\Microsoft\Framework\.NETFramework\v4.7.2"
)
$ErrorActionPreference = 'Stop'

function Stop-Check([string]$message) {
  [Console]::Error.WriteLine($message)
  exit 1
}

$pkg = Join-Path (Split-Path -Parent $PSScriptRoot) 'com.modelwright.bridge'
$out = Join-Path $PSScriptRoot '_build'

if (-not $Csc) {
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  if (Test-Path -LiteralPath $vswhere) {
    $Csc = & $vswhere -products * -prerelease -sort -find 'MSBuild\**\Bin\Roslyn\csc.exe' | Select-Object -First 1
  }
}
if (-not $Csc -or -not (Test-Path -LiteralPath $Csc)) {
  Stop-Check 'csc.exe not found. Install Build Tools for Visual Studio 2022 (".NET desktop build tools") or pass -Csc.'
}
$refs = @('mscorlib.dll', 'System.dll', 'System.Core.dll', 'System.Net.Http.dll' | ForEach-Object {
  $file = Join-Path $ReferenceAssemblies $_
  if (-not (Test-Path -LiteralPath $file)) { Stop-Check "$file not found. Install the .NET Framework 4.7.2 targeting pack or pass -ReferenceAssemblies." }
  "-r:$file"
})
New-Item -ItemType Directory -Force $out | Out-Null
Write-Host "csc: $Csc"

# the stubs get the same defines as the plugin
$stubs = Join-Path $PSScriptRoot 'stubs\UnityApiStubs.cs'
$editor = @(Get-ChildItem (Join-Path $pkg 'Editor') -Recurse -Filter *.cs | ForEach-Object { $_.FullName })
$runtime = @(Get-ChildItem (Join-Path $pkg 'Runtime') -Recurse -Filter *.cs | ForEach-Object { $_.FullName })
$defineSets = [ordered]@{
  'Unity 2022.3'                 = 'UNITY_EDITOR;UNITY_2022_3_OR_NEWER'
  'Tuanjie 1.x'                  = 'UNITY_EDITOR;UNITY_2022_3_OR_NEWER;TUANJIE_1;TUANJIE_1_1_OR_NEWER'
  'Unity 6000.0 / 6.1'           = 'UNITY_EDITOR;UNITY_2022_3_OR_NEWER;UNITY_6000_0_OR_NEWER'
  'Unity 6000.2+'                = 'UNITY_EDITOR;UNITY_2022_3_OR_NEWER;UNITY_6000_0_OR_NEWER;UNITY_6000_2_OR_NEWER;UNITY_6000_3_OR_NEWER'
  'Unity 6000.2+ / Input System' = 'UNITY_EDITOR;UNITY_2022_3_OR_NEWER;UNITY_6000_0_OR_NEWER;UNITY_6000_2_OR_NEWER;UNITY_6000_3_OR_NEWER;ENABLE_INPUT_SYSTEM;MODELWRIGHT_INPUT_SYSTEM'
}
$common = @('-nologo', '-noconfig', '-nostdlib', '-langversion:9.0', '-t:library') + $refs
foreach ($name in $defineSets.Keys) {
  $define = "-define:$($defineSets[$name])"
  & $Csc $common $define "-out:$out\UnityApiStubs.dll" $stubs
  if ($LASTEXITCODE -ne 0) { Stop-Check "FAILED  stubs [$name]" }
  & $Csc $common $define -warn:4 -warnaserror "-r:$out\UnityApiStubs.dll" "-out:$out\Modelwright.Bridge.Runtime.dll" $runtime
  if ($LASTEXITCODE -ne 0) { Stop-Check "FAILED  runtime [$name]" }
  & $Csc $common $define -warn:4 -warnaserror "-r:$out\UnityApiStubs.dll" "-r:$out\Modelwright.Bridge.Runtime.dll" "-out:$out\Modelwright.Bridge.Editor.dll" $editor
  if ($LASTEXITCODE -ne 0) { Stop-Check "FAILED  editor [$name]" }
  Write-Host "OK  $name"
}

# API removed in Unity 6000.5, import callbacks that re-import the whole project, compile-time pipeline references
$banned = 'GetInstanceID\(', 'InstanceIDToObject', 'activeInstanceID', 'instanceIDs', 'FindObjectsOfType', 'FindObjectOfType',
          'FindObjectsSortMode', 'FindObjectsByType', 'FindFirstObjectByType', 'FindAnyObjectByType',
          'OnPreprocessModel', 'OnPostprocessModel', 'OnPreprocessTexture', 'OnPostprocessTexture', 'OnPostprocessMaterial',
          'OnPreprocessAnimation', 'OnPostprocessAnimation', 'OnPostprocessMeshHierarchy', 'OnAssignMaterialModel',
          'OnPreprocessMaterialDescription', 'OnPostprocessGameObjectWithUserProperties', 'OnPostprocessSprites', 'OnPostprocessCubemap',
          '^\s*using\s+GLTFast', '^\s*using\s+UnityEngine\.Rendering\.(Universal|HighDefinition)', '^\s*using\s+UnityEditor\.Rendering'
$hits = @(Select-String -Path ($editor + $runtime) -Pattern $banned) + @(Select-String -Path $runtime -Pattern 'UnityEditor') |
  Where-Object { $_.Line -notmatch '^\s*//' }
if ($hits) {
  $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  Stop-Check 'FAILED  banned API'
}
Write-Host 'OK  banned API'

& node (Join-Path $PSScriptRoot 'gen-package-files.mjs') --check
if ($LASTEXITCODE -ne 0) { Stop-Check 'FAILED  package files' }
Write-Host 'OK  all checks'
