param([string]$Evidence='.cache/m2-evidence',[Parameter(Mandatory)][string]$Seed,[ValidateSet('light','dark')][string]$Theme='light',[switch]$VisualOnly)
$ErrorActionPreference='Stop'
if(Get-Process -Name codepivot-workbench -ErrorAction SilentlyContinue){throw '已有实例，隔离验收未启动'}
$out=Join-Path (Join-Path (Get-Location) $Evidence) ('command-native-'+[guid]::NewGuid().ToString('N'))
$data=Join-Path $out '测试 数据'
$null=New-Item -ItemType Directory -Path (Join-Path $data 'db')
$database=Join-Path $data 'db/codepivot.db'
Copy-Item -LiteralPath $Seed -Destination $database
$probe=Join-Path $out '键盘 探针.mjs'
$log=Join-Path $out 'launches.jsonl'
@'
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
appendFileSync(fileURLToPath(new URL('./launches.jsonl', import.meta.url)), JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()})+'\n');
'@ | Set-Content -LiteralPath $probe -Encoding UTF8
& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);const row=db.prepare('SELECT payload FROM resources LIMIT 1').get();const r={...JSON.parse(row.payload),id:11,kind:'command',title:'键盘探针',target:process.execPath,program:'',terminal:'',site:'',args:[process.argv[2],'中文 参数',''],cwd:process.argv[3],favorite:false,uses:0};db.prepare('INSERT INTO resources(id,payload) VALUES(?,?)').run(11,JSON.stringify(r));db.prepare('INSERT INTO entries(name,kind,payload) VALUES(?,?,?)').run('键盘场景','workspace',Buffer.from('[11]'));db.close();" $database $probe $out
if($LASTEXITCODE -ne 0){throw '准备隔离测试数据失败'}
& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);const prefs={theme:process.argv[2],accent:'blue',compact:false,reducedMotion:false,highContrast:false,shortcut:'Alt+Space',lastPage:'home'};db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('preferences',JSON.stringify(prefs));db.close();" $database $Theme
if($LASTEXITCODE -ne 0){throw '准备隔离主题设置失败'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class CommandWindow {
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int v,bool repaint);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint process);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 public static void Focus(IntPtr h) {
  uint process;
  uint other=GetWindowThreadProcessId(GetForegroundWindow(),out process);
  uint current=GetCurrentThreadId();
  bool attached=other!=current && AttachThreadInput(current,other,true);
  try { SetForegroundWindow(h); } finally { if(attached) AttachThreadInput(current,other,false); }
 }
}
'@
$shell=New-Object -ComObject WScript.Shell
function Find-CommandControl([string]$Name,[System.Windows.Automation.AutomationElement]$Scope=$script:root){
 $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Name)
 for($i=0;$i -lt 40;$i++){
  $control=$Scope.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition) | Where-Object {!$_.Current.IsOffscreen} | Sort-Object @{Expression={if($_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Button,[System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)){0}else{1}}} | Select-Object -First 1
  if($control){return $control}
  Start-Sleep -Milliseconds 100
 }
 throw "未找到可见控件 $Name"
}
function Set-CommandQuery([string]$Value){
 $control=Find-CommandControl '搜索资源、场景与动作'
 $control.SetFocus()
 $pattern=$null
 if($control.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)){$pattern.SetValue($Value)}
 else{
  $edit=$control.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Edit))
  if(!$edit){throw '搜索框不支持输入'}
  $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
 }
 Start-Sleep -Milliseconds 200
}
function Open-CommandPanel([string]$Query=''){
 [CommandWindow]::Focus($app.MainWindowHandle)
 $null=$shell.AppActivate($app.Id)
 (Find-CommandControl '设置').SetFocus()
 Start-Sleep -Milliseconds 300
 if([CommandWindow]::GetForegroundWindow() -ne $app.MainWindowHandle){throw '前台窗口被切换，已停止发送按键'}
 $shell.SendKeys('^k')
 Start-Sleep -Milliseconds 250
 try{$control=Find-CommandControl '搜索资源、场景与动作'}catch{
  [CommandWindow]::Focus($app.MainWindowHandle)
  Start-Sleep -Milliseconds 300
  $shell.SendKeys('^k')
  $control=Find-CommandControl '搜索资源、场景与动作'
 }
 $focused=[System.Windows.Automation.AutomationElement]::FocusedElement
 # aria-activedescendant 会把辅助功能焦点指向选中结果，后续真实 Enter 验证键盘接收方。
 Write-Output "UIA_FOCUS $($focused.Current.ControlType.ProgrammaticName)"
 Set-CommandQuery $Query
}
function Invoke-CommandControl([string]$Name){
 $control=Find-CommandControl $Name
 $pattern=$null
 if($control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke()}
 else{
  $rect=$control.Current.BoundingRectangle
  $null=[CommandWindow]::SetCursorPos([int]($rect.X+$rect.Width/2),[int]($rect.Y+$rect.Height/2))
  [CommandWindow]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
  [CommandWindow]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
 }
 Start-Sleep -Milliseconds 200
}
function Save-CommandScreenshot([string]$Name){
 $rect=$script:root.Current.BoundingRectangle
 $bitmap=[System.Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
 $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
 try{$graphics.CopyFromScreen([int]$rect.X,[int]$rect.Y,0,0,$bitmap.Size);$bitmap.Save((Join-Path $out $Name),[System.Drawing.Imaging.ImageFormat]::Png)}
 finally{$graphics.Dispose();$bitmap.Dispose()}
}
function Read-CommandProbe {
 if(!(Test-Path -LiteralPath $log)){return @()}
 return @(Get-Content -LiteralPath $log -Encoding UTF8 | ForEach-Object {$_ | ConvertFrom-Json})
}
$beforeData=$env:CODEPIVOT_DATA_DIR
$env:CODEPIVOT_DATA_DIR=$data
$exe=Join-Path (Get-Location) 'src-tauri/target/release/codepivot-workbench.exe'
$app=Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
Write-Output "EVIDENCE $out"
try{
 for($i=0;$i -lt 60;$i++){Start-Sleep -Milliseconds 150;$app.Refresh();if($app.MainWindowTitle -eq 'CodePivot / 码枢'){break}}
 if(!$app.MainWindowHandle){throw '测试窗口未出现'}
 $script:root=[System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
 $null=[CommandWindow]::MoveWindow($app.MainWindowHandle,20,20,1280,720,$true)
 $null=Find-CommandControl '设置'
 Write-Output "DPI $([CommandWindow]::GetDpiForWindow($app.MainWindowHandle))"
 if($VisualOnly){
  foreach($size in @(@(1280,720),@(960,640),@(1920,1080))){
   $null=[CommandWindow]::MoveWindow($app.MainWindowHandle,0,0,$size[0],$size[1],$true)
   $search=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)) | Where-Object {$_.Current.Name -like '搜索资源、场景与动作*'} | Select-Object -First 1
   if(!$search){throw '未找到顶栏搜索按钮'}
   $search.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
   Set-CommandQuery '>磁盘'
   Start-Sleep -Milliseconds 500
   Save-CommandScreenshot "command-$Theme-$($size[0]).png"
   Invoke-CommandControl '关闭命令面板'
  }
  $saved=& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});console.log(JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get('preferences').value).theme);db.close()" $database
  if($saved -ne $Theme){throw '主题不符'}
  Write-Output "PASS 原生 $Theme 主题三种窗口尺寸截图，采用隔离预置主题与 UIA 按钮打开面板"
  return
 }
 Open-CommandPanel '>设置'
 $shell.SendKeys('{ENTER}')
 $null=Find-CommandControl '外观与显示'
 Write-Output 'PASS 原生 Ctrl+K 唤起、输入框焦点、> 设置与 Enter 页面导航'
 Open-CommandPanel '键盘探针'
 $shell.SendKeys('%{ENTER}')
 $null=Find-CommandControl '可用动作'
 Save-CommandScreenshot "actions-$Theme-1280.png"
 $shell.SendKeys('{ESC}')
 $null=Find-CommandControl '搜索结果'
 $shell.SendKeys('{ESC}')
 Start-Sleep -Milliseconds 200
 $visiblePanel=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,'命令面板')) | Where-Object {!$_.Current.IsOffscreen}
 if($visiblePanel){throw '第二次 Esc 后面板仍打开'}
 Write-Output 'PASS 原生 Alt+Enter 动作子菜单与 Esc 分层关闭'
 Open-CommandPanel '键盘探针'
 foreach($keys in @('%{ENTER}','{DOWN}','{DOWN}','{DOWN}','{ENTER}')){$shell.SendKeys($keys);Start-Sleep -Milliseconds 180}
 Start-Sleep -Milliseconds 400
 $favorite=& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});console.log(JSON.parse(db.prepare('SELECT payload FROM resources WHERE id=11').get().payload).favorite);db.close()" $database
 if($LASTEXITCODE -ne 0 -or $favorite -ne 'true'){throw '键盘收藏未写入隔离数据库'}
 Write-Output 'PASS 原生动作方向键与 Enter 收藏，SQLite 已持久化'
 Open-CommandPanel '键盘探针'
 foreach($keys in @('%{ENTER}','{DOWN}','{DOWN}','{DOWN}','{DOWN}','{ENTER}')){$shell.SendKeys($keys);Start-Sleep -Milliseconds 180}
 $null=Find-CommandControl '编辑入口'
 $null=Find-CommandControl '名称'
 Start-Sleep -Milliseconds 500
 Invoke-CommandControl '取消'
 Open-CommandPanel '键盘场景'
 $shell.SendKeys('%{ENTER}')
 $null=Find-CommandControl '可用动作'
 $shell.SendKeys('{DOWN}')
 Start-Sleep -Milliseconds 200
 $shell.SendKeys('{ENTER}')
 $null=Find-CommandControl '管理场景'
 if((Find-CommandControl '场景名称').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -ne '键盘场景'){throw '场景编辑选错记录'}
 Start-Sleep -Milliseconds 350
 Invoke-CommandControl '取消'
 Write-Output 'PASS 原生键盘打开资源编辑与指定场景编辑'
 Open-CommandPanel '键盘探针'
 $shell.SendKeys('{ENTER}')
 for($i=0;$i -lt 60;$i++){if(@(Read-CommandProbe).Count -ge 1){break};Start-Sleep -Milliseconds 100}
 $events=@(Read-CommandProbe)
 if($events.Count -ne 1){throw '默认 Enter 未执行探针或重复启动'}
 if(($events[0].args | ConvertTo-Json -Compress) -ne (@('中文 参数','') | ConvertTo-Json -Compress)){throw '中文参数或空参数未保留'}
 if($events[0].cwd -ne $out){throw '工作目录未保留'}
 Write-Output 'PASS 原生默认 Enter 真实启动 Node 探针，中文、空字符串参数与工作目录正确'
 Open-CommandPanel '键盘场景'
 $shell.SendKeys('{ENTER}')
 Start-Sleep -Milliseconds 500
 $shell.SendKeys('{ENTER}')
 for($i=0;$i -lt 60;$i++){if(@(Read-CommandProbe).Count -ge 2){break};Start-Sleep -Milliseconds 100}
 if(@(Read-CommandProbe).Count -ne 2){throw '原生场景启动未完成或重复启动'}
 Write-Output 'PASS 原生场景确认后依旧清单启动并只执行一次'
 Open-CommandPanel '>磁盘'
 Save-CommandScreenshot "commands-$Theme-1280.png"
 $shell.SendKeys('{ESC}')
 $null=[CommandWindow]::MoveWindow($app.MainWindowHandle,20,20,960,640,$true)
 Open-CommandPanel '键盘探针'
 Save-CommandScreenshot "command-$Theme-960.png"
 $shell.SendKeys('{ESC}')
 $null=[CommandWindow]::MoveWindow($app.MainWindowHandle,20,20,1920,1080,$true)
 Open-CommandPanel '>设置'
 Save-CommandScreenshot "commands-$Theme-1920.png"
 $shell.SendKeys('{ESC}')
 $savedTheme=& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});console.log(JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get('preferences').value).theme);db.close()" $database
 if($LASTEXITCODE -ne 0 -or $savedTheme -ne $Theme){throw '隔离主题数据与预期不符'}
 Write-Output "PASS 原生 $Theme 主题与 1280×720、960×640、1920×1080 命令面板"
 $shell.SendKeys('% ')
 $null=Find-CommandControl '搜索资源、场景与动作'
 Save-CommandScreenshot 'global-shortcut.png'
 $shell.SendKeys('{ESC}')
 Write-Output 'PASS 原生 Alt+Space 全局快捷键唤起'
 $version=& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});console.log(db.prepare('PRAGMA user_version').get().user_version);db.close()" $database
 Write-Output "DB_VERSION $version"
 Write-Output 'PASS M2 原生专项验收完成'
}catch{
 Save-CommandScreenshot 'failure.png'
 throw
}finally{
 if(!$app.HasExited){$app.Kill();$app.WaitForExit()}
 $env:CODEPIVOT_DATA_DIR=$beforeData
}
