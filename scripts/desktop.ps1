param([ValidateSet('dev','build','check','test','fmt','clippy','format')][string]$Action='dev')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
foreach($key in 'CARGO_HOME','RUSTUP_HOME'){
 $value=[Environment]::GetEnvironmentVariable($key,'User')
 if($value){[Environment]::SetEnvironmentVariable($key,$value,'Process')}
}
$env:RUSTUP_AUTO_INSTALL='0'
$env:CODEPIVOT_DATA_DIR=Join-Path $root 'data'
$env:CODEPIVOT_DEV='1'
$env:CARGO_TARGET_DIR=Join-Path $root 'src-tauri\target'
$env:TAURI_BUNDLER_CACHE_DIR=Join-Path $root '.cache\tauri'
$x86=[Environment]::GetFolderPath('ProgramFilesX86')
$vswhere=Join-Path $x86 'Microsoft Visual Studio\Installer\vswhere.exe'
$buildTools=$null
if(Test-Path -LiteralPath $vswhere){$buildTools=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath}
if(!$buildTools){
 $candidate=Join-Path $x86 'Microsoft Visual Studio\2022\BuildTools'
 if(Test-Path -LiteralPath "$candidate\Common7\Tools\VsDevCmd.bat"){$buildTools=$candidate}
}
if($buildTools){
 $versions=Get-ChildItem -LiteralPath "$buildTools\VC\Tools\MSVC" -Directory | Sort-Object Name -Descending
 $msvc=$versions | Where-Object {Test-Path -LiteralPath (Join-Path $_.FullName 'bin\Hostx64\x64\link.exe')} | Select-Object -First 1
 if($msvc){
  $env:PATH="$($msvc.FullName)\bin\Hostx64\x64;$env:PATH"
  $env:LIB="$($msvc.FullName)\lib\x64;$env:LIB"
  $env:INCLUDE="$($msvc.FullName)\include;$env:INCLUDE"
 }
}
$sdkCandidates=@()
foreach($key in 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows Kits\Installed Roots','HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots'){
 $value=(Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue).KitsRoot10
 if($value){$sdkCandidates+=$value}
}
$sdkFound=$false
foreach($sdk in $sdkCandidates){
 if(!(Test-Path -LiteralPath "$sdk\Lib")){continue}
 $versions=Get-ChildItem -LiteralPath "$sdk\Lib" -Directory | Sort-Object Name -Descending
 foreach($version in $versions){
  $v=$version.Name
  if((Test-Path -LiteralPath "$sdk\Lib\$v\um\x64\kernel32.lib") -and (Test-Path -LiteralPath "$sdk\Lib\$v\ucrt\x64\ucrt.lib")){
   $env:LIB="$sdk\Lib\$v\um\x64;$sdk\Lib\$v\ucrt\x64;$env:LIB"
   $env:INCLUDE="$sdk\Include\$v\um;$sdk\Include\$v\ucrt;$sdk\Include\$v\shared;$env:INCLUDE"
   $env:PATH="$sdk\bin\$v\x64;$env:PATH"
   $env:WindowsSdkDir=$sdk
   $env:WindowsSDKVersion="$v\"
   $sdkFound=$true
   break
  }
 }
 if($sdkFound){break}
}
switch($Action){
 'dev' { & pnpm.cmd --store-dir .cache/pnpm-store exec tauri dev }
 'build' { & pnpm.cmd --store-dir .cache/pnpm-store exec tauri build --no-bundle }
 'fmt' { & cargo.exe fmt --manifest-path src-tauri/Cargo.toml --check }
 'format' { & cargo.exe fmt --manifest-path src-tauri/Cargo.toml }
 'clippy' { & cargo.exe clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings }
 'check' { & cargo.exe check --manifest-path src-tauri/Cargo.toml }
 'test' { & cargo.exe test --manifest-path src-tauri/Cargo.toml }
}
exit $LASTEXITCODE
