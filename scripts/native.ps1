param([Parameter(Mandatory)][string]$Evidence,[string]$Exe='src-tauri/target/release/codepivot-workbench.exe')
$ErrorActionPreference='Stop'
if(Get-Process -Name codepivot-workbench -ErrorAction SilentlyContinue){throw '已有实例，停止测试'}
$dir=Join-Path $Evidence ("native-"+[guid]::NewGuid().ToString("N"))
$env:CODEPIVOT_DATA_DIR=(New-Item -ItemType Directory -Path "$dir/空白 数据").FullName
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class WindowTest{[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr hwnd);[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr hwnd,uint msg,IntPtr wp,IntPtr lp);}'
$app=Start-Process -FilePath $Exe -PassThru -WindowStyle Hidden
try{
for($i=0;$i -lt 50;$i++){Start-Sleep -Milliseconds 200;$app.Refresh();if($app.MainWindowTitle -eq "CodePivot / 码枢"){break}}
if($app.MainWindowTitle -ne 'CodePivot / 码枢'){throw "没有码枢主窗口 $($app.MainWindowTitle)"}
$hwnd=$app.MainWindowHandle
if(!(Test-Path "$env:CODEPIVOT_DATA_DIR/db/codepivot.db")){throw '数据库缺失'}
Write-Output "PASS 窗口和独立数据库 $dir"
[void][WindowTest]::PostMessage($hwnd,16,0,0)
Start-Sleep -Seconds 1
if($app.HasExited -or [WindowTest]::IsWindowVisible($hwnd)){throw '未隐藏'}
Write-Output 'PASS 关闭隐藏'
$second=Start-Process -FilePath $Exe -PassThru -WindowStyle Hidden
try{
if(!$second.WaitForExit(6000)){throw '第二个实例未退出'}
for($i=0;$i -lt 50;$i++){Start-Sleep -Milliseconds 150;$app.Refresh();if([WindowTest]::IsWindowVisible($hwnd)){break}}
Write-Output "第二实例退出码 $($second.ExitCode)"
if($app.HasExited -or ![WindowTest]::IsWindowVisible($hwnd)){throw '未恢复'}
Write-Output 'PASS 单实例并恢复窗口'
}finally{if(!$second.HasExited){$second.Kill()}}
}finally{if(!$app.HasExited){$app.Kill();$app.WaitForExit()}}
