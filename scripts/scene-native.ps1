param([string]$Evidence='.cache/m3-evidence',[Parameter(Mandatory)][string]$Seed)
$ErrorActionPreference='Stop'
if(Get-Process -Name codepivot-workbench -ErrorAction SilentlyContinue){throw '已有 CodePivot 实例，未启动隔离验收'}
$out=Join-Path (Join-Path (Get-Location) $Evidence) ('scene-native-'+[guid]::NewGuid().ToString('N'))
$data=Join-Path $out '测试 数据'
$null=New-Item -ItemType Directory -Path (Join-Path $data 'db')
$db=Join-Path $data 'db/codepivot.db'
Copy-Item -LiteralPath $Seed -Destination $db
# 只在独立副本中清除合成资源与清单，避免本阶段误启动种子中的无关测试程序。
& node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.exec('DELETE FROM resources; DELETE FROM entries;');d.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('preferences',JSON.stringify({theme:'light',accent:'blue',compact:false,reducedMotion:false,highContrast:false,shortcut:'Alt+Space',lastPage:'home'}));d.close();" $db
if($LASTEXITCODE -ne 0){throw '独立副本准备失败'}
$fixtureA=Join-Path $out 'M3-FixtureA.exe'
$fixtureB=Join-Path $out 'M3-FixtureB.exe'
$source=@'
using System;
using System.IO;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.InteropServices;
class SceneFixture {
 [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int show);
 [STAThread] static void Main(string[] args) {
  string name=Path.GetFileNameWithoutExtension(Application.ExecutablePath);
  File.AppendAllText(Application.ExecutablePath+".launches", DateTime.UtcNow.ToString("O")+"|"+String.Join("|",args)+Environment.NewLine);
  if(args.Length>0 && args[0]=="--no-window") { System.Threading.Thread.Sleep(5000); return; }
  Application.EnableVisualStyles();
  Form form=new Form(); form.Text=name; form.StartPosition=FormStartPosition.Manual;
  form.Location=new Point(name.EndsWith("A")?80:730,100); form.Size=new Size(540,380);
  Label text=new Label(); text.Text="CodePivot M3 synthetic fixture. No user content."; text.Dock=DockStyle.Fill;
  form.Shown+=(sender,eventArgs)=>form.BeginInvoke(new Action(()=>ShowWindow(form.Handle,5)));
  form.Controls.Add(text); Application.Run(form);
 }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Windows.Forms,System.Drawing -OutputAssembly $fixtureA -OutputType WindowsApplication
Copy-Item -LiteralPath $fixtureA -Destination $fixtureB
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class SceneWindow {
 delegate bool EnumCallback(IntPtr h,IntPtr data);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback,IntPtr data);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint process);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,System.Text.StringBuilder text,int length);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int show);
 public static IntPtr HandleFor(int process) {
  IntPtr result=IntPtr.Zero;
  EnumWindows((h,data)=>{uint pid;GetWindowThreadProcessId(h,out pid);if(pid==process){var text=new System.Text.StringBuilder(256);GetWindowText(h,text,256);if(text.ToString().StartsWith("M3-Fixture") || text.ToString()=="CodePivot / 码枢"){result=h;return false;}}return true;},IntPtr.Zero);
  return result;
 }
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int v,bool repaint);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect rect);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr a,IntPtr b);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
function Find-SceneControl([string]$Name,[string]$Type='') {
 for($i=0;$i -lt 50;$i++) {
  $all=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  $found=$all | Where-Object { $_.Current.Name -eq $Name -and (!$Type -or $_.Current.ControlType.ProgrammaticName -eq "ControlType.$Type") } | Sort-Object @{Expression={if($_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button){0}else{1}}} | Select-Object -First 1
  if($found){return $found}
  Start-Sleep -Milliseconds 100
 }
 throw "未找到可见控件 $Name $Type"
}
function Invoke-SceneControl([string]$Name) {
 $control=Find-SceneControl $Name 'Button'
 $control.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
 Start-Sleep -Milliseconds 220
}
function Set-SceneValue([string]$Name,[string]$Value) {
 $control=Find-SceneControl $Name 'Edit'
 $control.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
 Start-Sleep -Milliseconds 150
}
function Read-SceneData {
 $value=& node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});const r=d.prepare('SELECT id,name,payload FROM entries WHERE kind=? ORDER BY id DESC').all('workspace');console.log(JSON.stringify(r.map(x=>({...x,payload:JSON.parse(Buffer.from(x.payload).toString())}))));d.close();" $db
 if($LASTEXITCODE -ne 0){throw '读取独立场景失败'}
 return ($value | ConvertFrom-Json)
}
function Read-SceneRect($Process) {
 $Process.Refresh()
 $rect=[SceneWindow+Rect]::new()
 $handle=[SceneWindow]::HandleFor($Process.Id)
 if(![SceneWindow]::GetWindowRect($handle,[ref]$rect)){throw "读取测试窗口矩形失败，PID=$($Process.Id)，HWND=$handle"}
 return @($rect.Left,$rect.Top,($rect.Right-$rect.Left),($rect.Bottom-$rect.Top))
}
function Assert-SceneRect($Process,$Expected) {
 $actual=Read-SceneRect $Process
 for($i=0;$i -lt 4;$i++){if([Math]::Abs($actual[$i]-$Expected[$i]) -gt 24){throw "测试窗口未恢复 $actual / $Expected"}}
}
function Wait-SceneResult([string]$Text='任务结束') {
 $null=Find-SceneControl $Text
}
function Save-SceneImage([string]$Name) {
 $rect=$script:root.Current.BoundingRectangle
 $bitmap=[System.Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
 $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
 try{$graphics.CopyFromScreen([int]$rect.X,[int]$rect.Y,0,0,$bitmap.Size);$bitmap.Save((Join-Path $out $Name),[System.Drawing.Imaging.ImageFormat]::Png)}finally{$graphics.Dispose();$bitmap.Dispose()}
}
$fixtureProcesses=@()
$app=$null
$beforeData=$env:CODEPIVOT_DATA_DIR
$env:CODEPIVOT_DATA_DIR=$data
try {
 $a=Start-Process -FilePath $fixtureA -WindowStyle Hidden -PassThru
 $b=Start-Process -FilePath $fixtureB -WindowStyle Hidden -PassThru
 $fixtureProcesses+=@($a,$b)
 for($i=0;$i -lt 100;$i++){Start-Sleep -Milliseconds 150;$handleA=[SceneWindow]::HandleFor($a.Id);$handleB=[SceneWindow]::HandleFor($b.Id);if($handleA -ne [IntPtr]::Zero -and $handleB -ne [IntPtr]::Zero){break}}
 $null=[SceneWindow]::ShowWindowAsync($handleA,5)
 $null=[SceneWindow]::ShowWindowAsync($handleB,5)
 Start-Sleep -Milliseconds 400
 $a.Refresh();$b.Refresh()
 $null=[SceneWindow]::MoveWindow($handleA,70,100,540,380,$true)
 $null=[SceneWindow]::MoveWindow($handleB,690,120,540,380,$true)
 $expectedA=Read-SceneRect $a
 $expectedB=Read-SceneRect $b
 $app=Start-Process -FilePath (Join-Path (Get-Location) 'src-tauri/target/release/codepivot-workbench.exe') -WindowStyle Hidden -PassThru
 for($i=0;$i -lt 100;$i++){Start-Sleep -Milliseconds 150;$handleApp=[SceneWindow]::HandleFor($app.Id);if($handleApp -ne [IntPtr]::Zero){break}}
 if($handleApp -eq [IntPtr]::Zero){throw '隔离应用未显示'}
 $null=[SceneWindow]::ShowWindowAsync($handleApp,5)
 $script:root=[System.Windows.Automation.AutomationElement]::FromHandle($handleApp)
 $null=[SceneWindow]::MoveWindow($handleApp,10,10,1280,720,$true)
 Write-Output "EVIDENCE $out"
 Write-Output "DPI $([SceneWindow]::GetDpiForWindow($handleApp))"
 Invoke-SceneControl '从当前桌面捕获'
 $null=Find-SceneControl '选择要保存的窗口'
 $all=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::CheckBox))
 $checks=@($all | Where-Object {$_.Current.Name -like 'M3-Fixture*' -and !$_.Current.IsOffscreen})
 if($checks.Count -ne 2){throw "捕获预览没有两个合成窗口，数量 $($checks.Count)"}
 foreach($check in $checks){$check.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()}
 Invoke-SceneControl '使用选中窗口（2/30）'
 Set-SceneValue '场景名称' '原生桌面测试'
 Invoke-SceneControl '保存'
 $saved=@(Read-SceneData)[0]
 if($saved.payload.version -ne 1 -or $saved.payload.items.Count -ne 2){throw '快照没有持久化'}
 foreach($item in $saved.payload.items){if($item.exe -notin @($fixtureA,$fixtureB)){throw '快照包含非测试程序，验收停止'}}
 Write-Output 'PASS 原生主动捕获两个合成窗口，预览选择与版本化快照持久化，不保存其他桌面条目'
 $null=[SceneWindow]::MoveWindow($handleA,200,350,400,260,$true)
 $null=[SceneWindow]::MoveWindow($handleB,800,330,400,260,$true)
 $countA=@(Get-Content -LiteralPath ($fixtureA+'.launches')).Count
 $countB=@(Get-Content -LiteralPath ($fixtureB+'.launches')).Count
 Invoke-SceneControl '仅整理场景 原生桌面测试'
 Wait-SceneResult
 Assert-SceneRect $a $expectedA
 Assert-SceneRect $b $expectedB
 if(@(Get-Content -LiteralPath ($fixtureA+'.launches')).Count -ne $countA -or @(Get-Content -LiteralPath ($fixtureB+'.launches')).Count -ne $countB){throw '仅整理启动了新进程'}
 Save-SceneImage 'arrange-native.png'
 Invoke-SceneControl '关闭'
 Write-Output 'PASS 原生打乱后仅整理，两项位置恢复，启动日志无增加'
 $null=$b.CloseMainWindow();$null=$b.WaitForExit(5000)
 Invoke-SceneControl '原生桌面测试 桌面快照 · 2 项'
 $null=Find-SceneControl '确认恢复场景 · 原生桌面测试'
 Invoke-SceneControl '确认恢复'
 Wait-SceneResult
 $newB=Get-Process | Where-Object {try{$_.Path -eq $fixtureB -and !$_.HasExited}catch{$false}} | Select-Object -First 1
 if(!$newB){throw '关闭的合成应用没有恢复'}
 $fixtureProcesses+=$newB
 Assert-SceneRect $a $expectedA
 Assert-SceneRect $newB $expectedB
 if(@(Get-Content -LiteralPath ($fixtureA+'.launches')).Count -ne $countA -or @(Get-Content -LiteralPath ($fixtureB+'.launches')).Count -ne $countB+1){throw '恢复启动次数不符'}
 Save-SceneImage 'restore-native.png'
 Invoke-SceneControl '关闭'
 Write-Output 'PASS 原生关闭 B 后恢复只启动一次缺失应用，A 未重复启动，布局恢复'
 $duplicate=Start-Process -FilePath $fixtureA -WindowStyle Hidden -PassThru
 $fixtureProcesses+=$duplicate
 Start-Sleep -Milliseconds 600
 $null=[SceneWindow]::MoveWindow($handleA,240,360,400,260,$true)
 $beforeAmbiguous=Read-SceneRect $a
 Invoke-SceneControl '仅整理场景 原生桌面测试'
 Wait-SceneResult
 $null=Find-SceneControl '需要手动选择，同一应用存在多个无法区分的窗口'
 Assert-SceneRect $a $beforeAmbiguous
 Invoke-SceneControl '关闭'
 $null=$duplicate.CloseMainWindow();$null=$duplicate.WaitForExit(5000)
 Write-Output 'PASS 原生同应用同标题多窗口歧义跳过，没有随意移动'
 # 两个现有窗口唯一匹配，不会启动程序，用于验证记住当前清单的确认状态。
 Invoke-SceneControl '原生桌面测试 桌面快照 · 2 项'
 (Find-SceneControl '以后启动此场景不再重复确认，清单变化后重新确认' 'CheckBox').GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
 Invoke-SceneControl '确认恢复'
 Wait-SceneResult
 Invoke-SceneControl '关闭'
 if(!(@(Read-SceneData)[0].payload.confirmedPlan)){throw '记住确认未保存'}
 Invoke-SceneControl '原生桌面测试 桌面快照 · 2 项'
 Wait-SceneResult
 Invoke-SceneControl '关闭'
 Write-Output 'PASS 原生记住当前清单后再次恢复无需确认，已有窗口不重复启动'
 $originalPayload=Join-Path $out 'original-snapshot.json'
 & node -e "const fs=require('node:fs');const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);const r=d.prepare('SELECT id,payload FROM entries WHERE kind=?').get('workspace');fs.writeFileSync(process.argv[2],Buffer.from(r.payload));const s=JSON.parse(Buffer.from(r.payload).toString());s.items.forEach(x=>{x.layout.monitor.name='missing-monitor';x.layout.rect.x=-90000;x.layout.rect.y=-90000;});d.prepare('UPDATE entries SET payload=? WHERE id=?').run(Buffer.from(JSON.stringify(s)),r.id);d.close();" $db $originalPayload
 Invoke-SceneControl '仅整理场景 原生桌面测试'
 Wait-SceneResult
 $primary=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
 foreach($process in @($a,$newB)){$rect=Read-SceneRect $process;if($rect[0] -lt $primary.Left -or $rect[1] -lt $primary.Top -or $rect[0]+$rect[2] -gt $primary.Right+24 -or $rect[1]+$rect[3] -gt $primary.Bottom+24){throw '缺失显示器映射后测试窗口仍在工作区外'}}
 Invoke-SceneControl '关闭'
 Write-Output 'PASS 原生模拟不存在显示器和屏幕外坐标，两个窗口限制到主屏工作区'
 $other=[System.Windows.Forms.Screen]::AllScreens | Where-Object {!$_.Primary} | Select-Object -First 1
 if($other){
  $work=$other.WorkingArea
  $expectedOther=@(($work.Left+40),($work.Top+60),540,380)
  & node -e "const fs=require('node:fs');const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);const r=d.prepare('SELECT id FROM entries WHERE kind=?').get('workspace');const s=JSON.parse(fs.readFileSync(process.argv[2]));const a=s.items.find(x=>x.title==='M3-FixtureA');a.layout.monitor={name:process.argv[3],work:{x:Number(process.argv[4]),y:Number(process.argv[5]),width:Number(process.argv[6]),height:Number(process.argv[7])},dpi:96,primary:false};a.layout.rect={x:Number(process.argv[8]),y:Number(process.argv[9]),width:540,height:380};d.prepare('UPDATE entries SET payload=? WHERE id=?').run(Buffer.from(JSON.stringify(s)),r.id);d.close();" $db $originalPayload $other.DeviceName $work.Left $work.Top $work.Width $work.Height $expectedOther[0] $expectedOther[1]
  if($LASTEXITCODE -ne 0){throw '跨屏测试数据写入失败'}
  Invoke-SceneControl '仅整理场景 原生桌面测试'
  Wait-SceneResult
  Assert-SceneRect $a $expectedOther
  Invoke-SceneControl '关闭'
  Write-Output "PASS 原生跨屏整理，目标 $($other.DeviceName)，测试窗口 DPI $([SceneWindow]::GetDpiForWindow($handleA))"
 } else {Write-Output 'UNTESTED 原生跨屏，本机没有第二显示器'}
 & node -e "const fs=require('node:fs');const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.prepare('UPDATE entries SET payload=? WHERE kind=?').run(fs.readFileSync(process.argv[2]),'workspace');d.close();" $db $originalPayload
 # 后续用独立副本中的参数制造不显示窗口的受控进程，验证总超时和取消。
 & node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);const r=d.prepare('SELECT id,payload FROM entries WHERE kind=?').get('workspace');const s=JSON.parse(Buffer.from(r.payload).toString());s.confirmedPlan=null;s.timeoutMs=2000;s.items.forEach(x=>{x.behavior='alwaysLaunch';x.timeoutMs=1000;x.args=['--no-window'];});d.prepare('UPDATE entries SET payload=? WHERE id=?').run(Buffer.from(JSON.stringify(s)),r.id);d.close();" $db
 Invoke-SceneControl '原生桌面测试 桌面快照 · 2 项'
 Invoke-SceneControl '确认恢复'
 Wait-SceneResult
 Save-SceneImage 'timeout-native.png'
 $null=Find-SceneControl '已启动，窗口未出现或任务已取消，不再重复启动'
 Invoke-SceneControl '关闭'
 Write-Output 'PASS 原生受控程序不显示窗口时逐项超时，没有反复重启'
 Start-Sleep -Seconds 6
 & node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);const r=d.prepare('SELECT id,payload FROM entries WHERE kind=?').get('workspace');const s=JSON.parse(Buffer.from(r.payload).toString());s.confirmedPlan=null;s.timeoutMs=30000;s.items.forEach(x=>x.timeoutMs=15000);d.prepare('UPDATE entries SET payload=? WHERE id=?').run(Buffer.from(JSON.stringify(s)),r.id);d.close();" $db
 $beforeCancelA=@(Get-Content -LiteralPath ($fixtureA+'.launches')).Count
 $beforeCancelB=@(Get-Content -LiteralPath ($fixtureB+'.launches')).Count
 Invoke-SceneControl '原生桌面测试 桌面快照 · 2 项'
 Invoke-SceneControl '确认恢复'
 for($i=0;$i -lt 50;$i++){if((@(Get-Content -LiteralPath ($fixtureA+'.launches')).Count-$beforeCancelA)+(@(Get-Content -LiteralPath ($fixtureB+'.launches')).Count-$beforeCancelB) -ge 1){break};Start-Sleep -Milliseconds 50}
 Invoke-SceneControl '取消后续任务'
 Wait-SceneResult '已取消，已启动和移动的窗口保留'
 $afterCancelA=@(Get-Content -LiteralPath ($fixtureA+'.launches')).Count
 $afterCancelB=@(Get-Content -LiteralPath ($fixtureB+'.launches')).Count
 if(($afterCancelA-$beforeCancelA)+($afterCancelB-$beforeCancelB) -ne 1){throw '取消后仍启动了后续项'}
 Save-SceneImage 'cancel-native.png'
 Invoke-SceneControl '关闭'
 Write-Output 'PASS 原生取消后续任务，仅第一个受控进程启动，未强制终止应用'
 Write-Output 'PASS M3 原生专项验收完成'
} catch {
 Write-Output ('STACK '+[string]$_.ScriptStackTrace)
 if($script:root){
  $taskDialog=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Window)) | Where-Object {$_.Current.Name -like '场景进度*'} | Select-Object -First 1
  if($taskDialog){$taskDialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Text)) | ForEach-Object {Write-Output ('TASK '+$_.Current.Name)}}
 }
 throw
} finally {
 # 测试清理只正常关闭本次路径下的合成窗口。无窗口夹具五秒后自行退出。
 foreach($process in $fixtureProcesses){try{if(!$process.HasExited){$handle=[SceneWindow]::HandleFor($process.Id);if($handle -ne [IntPtr]::Zero){$null=[SceneWindow]::PostMessage($handle,16,[IntPtr]::Zero,[IntPtr]::Zero)};$null=$process.WaitForExit(6000)}}catch{}}
 if($app -and !$app.HasExited){$app.Kill();$app.WaitForExit()}
 $env:CODEPIVOT_DATA_DIR=$beforeData
}
