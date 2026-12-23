param([string]$Evidence='.cache/m4-evidence')
$ErrorActionPreference='Stop'
if(Get-Process -Name codepivot-workbench -ErrorAction SilentlyContinue){throw '已有实例，隔离验收未启动'}
$out=Join-Path (Join-Path (Get-Location) $Evidence) ('safety-native-'+[guid]::NewGuid().ToString('N'))
$data=Join-Path $out '测试 数据'
$null=New-Item -ItemType Directory -Path (Join-Path $data 'db')
$database=Join-Path $data 'db/codepivot.db'
& node scripts/safety-seed.cjs $database
if($LASTEXITCODE -ne 0){throw '准备合成数据库失败'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class SafetyWindow {
 public delegate bool ChildCallback(IntPtr h,IntPtr param);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h,ChildCallback callback,IntPtr param);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,System.Text.StringBuilder name,int count);
 public static IntPtr Child(IntPtr parent,int id,string type) {
  IntPtr result=IntPtr.Zero;
  EnumChildWindows(parent,(h,p)=>{var name=new System.Text.StringBuilder(256);GetClassName(h,name,256);if(GetDlgCtrlID(h)==id && name.ToString()==type){result=h;return false;}return true;},IntPtr.Zero);
  return result;
 }
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int v,bool repaint);
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint message,IntPtr w,string value);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint process);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
 public static void Focus(IntPtr h) {
  uint process;
  uint other=GetWindowThreadProcessId(GetForegroundWindow(),out process);
  uint current=GetCurrentThreadId();
  bool attached=other!=current && AttachThreadInput(current,other,true);
  try { SetForegroundWindow(h); } finally { if(attached) AttachThreadInput(current,other,false); }
 }
}
'@
function Find-SafetyControl([string]$Name,[System.Windows.Automation.AutomationElement]$Scope=$script:root){
 $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Name)
 for($i=0;$i -lt 60;$i++){
  $control=$Scope.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition) | Sort-Object @{Expression={if($_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button){0}else{1}}} | Select-Object -First 1
  if($control){return $control}
  Start-Sleep -Milliseconds 100
 }
 throw "未找到控件 $Name"
}
function Invoke-SafetyControl([string]$Name){
 $control=Find-SafetyControl $Name
 $pattern=$null
 if($control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke()}
 elseif($control.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)){$pattern.Expand()}
 else{throw "控件不能执行 $Name"}
 Start-Sleep -Milliseconds 300
}
function Save-SafetyImage([string]$Name){
 $rect=$script:root.Current.BoundingRectangle
 $bitmap=[System.Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
 $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
 try{$dc=$graphics.GetHdc();try{$ok=[SafetyWindow]::PrintWindow($script:safetyApp.MainWindowHandle,$dc,2);if(!$ok){throw '仅应用窗口截图失败'}}finally{$graphics.ReleaseHdc($dc)};$bitmap.Save((Join-Path $out $Name),[System.Drawing.Imaging.ImageFormat]::Png)}
 finally{$graphics.Dispose();$bitmap.Dispose()}
}
function Click-SafetyControl([string]$Name){
 $control=Find-SafetyControl $Name
 $rect=$control.Current.BoundingRectangle
 if($control.Current.IsOffscreen -or $rect.Width -lt 1){throw '测试控件不可见，未发送鼠标事件'}
 $control.SetFocus()
 if([SafetyWindow]::GetForegroundWindow() -ne $script:safetyApp.MainWindowHandle){throw '前台窗口不符，未发送按键'}
 $shell=New-Object -ComObject WScript.Shell
 $shell.SendKeys(' ')
 Start-Sleep -Milliseconds 350
}
$beforeData=$env:CODEPIVOT_DATA_DIR
$exe=Join-Path (Get-Location) 'src-tauri/target/release/codepivot-workbench.exe'
$script:safetyApp=$null
function Start-SafetyApp([string]$Directory){
 $env:CODEPIVOT_DATA_DIR=$Directory
 $script:safetyApp=Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
 for($i=0;$i -lt 80;$i++){Start-Sleep -Milliseconds 150;$script:safetyApp.Refresh();if($script:safetyApp.MainWindowTitle -eq 'CodePivot / 码枢'){break}}
 if(!$script:safetyApp.MainWindowHandle){throw '测试窗口未出现'}
 $script:root=[System.Windows.Automation.AutomationElement]::FromHandle($script:safetyApp.MainWindowHandle)
 $null=[SafetyWindow]::MoveWindow($script:safetyApp.MainWindowHandle,20,20,1280,900,$true)
 $null=Find-SafetyControl '设置'
}
function Stop-SafetyApp {
 # 只结束本脚本创建的隔离实例，不触碰原有进程。
 if($script:safetyApp -and !$script:safetyApp.HasExited){$script:safetyApp.Kill();$script:safetyApp.WaitForExit()}
}
try {
 Write-Output "EVIDENCE $out"
 Start-SafetyApp $data
 Invoke-SafetyControl '设置'
 $null=Find-SafetyControl 'v0.2.0'
 $backups=@(Get-ChildItem -LiteralPath (Join-Path $data 'backups') -Filter 'before-v4-*.db')
 if($backups.Count -ne 1){throw '未创建旧版迁移备份'}
 Start-Sleep -Milliseconds 500
 $shown=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Where-Object {$_.Current.Name.EndsWith($backups[0].Name)}
 if(!$shown){throw '迁移备份位置未显示'}
 Write-Output 'PASS 原生显示 0.2.0、数据库 v4 和真实迁移备份位置'
 Invoke-SafetyControl '检查失效路径和失效场景项'
 $null=Find-SafetyControl '发现 3 个问题。暂不可访问的磁盘也会列出，请核对后处理。'
 Invoke-SafetyControl '全选场景问题'
 Invoke-SafetyControl '移除选中场景项（2）'
 Invoke-SafetyControl '取消批量移除'
 $null=Find-SafetyControl '发现 3 个问题。暂不可访问的磁盘也会列出，请核对后处理。'
 Invoke-SafetyControl '移除选中场景项（2）'
 Invoke-SafetyControl '确认移除场景项'
 $null=Find-SafetyControl '发现 1 个问题。暂不可访问的磁盘也会列出，请核对后处理。'
 Save-SafetyImage 'integrity-native.png'
 Write-Output 'PASS 原生检查三项问题，批量清理两种失效场景格式，资源保留'
 Invoke-SafetyControl '资源管理'
 [SafetyWindow]::Focus($script:safetyApp.MainWindowHandle)
 Start-Sleep -Milliseconds 500
 Click-SafetyControl '更多操作 合成删除入口'
 Save-SafetyImage 'menu-native.png'
 if([SafetyWindow]::GetForegroundWindow() -ne $script:safetyApp.MainWindowHandle){throw '前台窗口不符，未发送按键'}
 $keyboard=New-Object -ComObject WScript.Shell
 # 从当前已聚焦的 summary 按 Tab 到已核对名称的移除按钮，全程不设置菜单内部焦点。
 for($i=0;$i -lt 10;$i++){
  if([SafetyWindow]::GetForegroundWindow() -ne $script:safetyApp.MainWindowHandle){throw '前台窗口不符，未发送按键'}
  $keyboard.SendKeys('{TAB}')
  Start-Sleep -Milliseconds 80
  if([System.Windows.Automation.AutomationElement]::FocusedElement.Current.Name -eq '移除入口'){break}
 }
 if([System.Windows.Automation.AutomationElement]::FocusedElement.Current.Name -ne '移除入口'){throw '未聚焦移除入口，未执行删除'}
 $keyboard.SendKeys(' ')
 Start-Sleep -Milliseconds 400
 Save-SafetyImage 'after-delete-click.png'
 $null=Find-SafetyControl '移除资源「合成删除入口」'
 $count=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Where-Object {$_.Current.Name -eq '2'}
 if(!$count){throw '引用计数不是两个场景'}
 Save-SafetyImage 'delete-native.png'
 Invoke-SafetyControl '移除资源并清理引用'
 $null=Find-SafetyControl '已移除资源并同步处理场景引用'
 Stop-SafetyApp
 Start-SafetyApp $data
 Invoke-SafetyControl '设置'
 Invoke-SafetyControl '检查失效路径和失效场景项'
 $null=Find-SafetyControl '发现 1 个问题。暂不可访问的磁盘也会列出，请核对后处理。'
 Write-Output 'PASS 原生删除资源提示两个场景引用，清理后重启无悬空引用且空场景保留'
 Invoke-SafetyControl '立即创建完整数据库备份'
 $backup=Join-Path $out '中文 完整备份.db'
 $desktop=[System.Windows.Automation.AutomationElement]::RootElement
 $saveDialog=$null
 for($i=0;$i -lt 60;$i++){
  $saveDialog=$desktop.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$script:safetyApp.Id)) | Where-Object {$_.Current.Name -like '保存完整数据库备份*'} | Select-Object -First 1
  if($saveDialog){break};Start-Sleep -Milliseconds 100
 }
 if(!$saveDialog){throw '保存文件对话框未出现'}
 Start-Sleep -Seconds 2
 $filename=$saveDialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Where-Object {$_.Current.AutomationId -eq '1001' -and $_.Current.Name -like 'codepivot-*'} | Select-Object -First 1
 if(!$filename){throw '未找到文件名输入框'}
 [SafetyWindow]::Focus([IntPtr]$saveDialog.Current.NativeWindowHandle)
 if([SafetyWindow]::GetForegroundWindow() -ne [IntPtr]$saveDialog.Current.NativeWindowHandle){throw '保存对话框不在前台，未发送按键'}
 $dialogHandle=[IntPtr]$saveDialog.Current.NativeWindowHandle
 $filenameHandle=[SafetyWindow]::Child($dialogHandle,1001,'Edit')
 $saveHandle=[SafetyWindow]::Child($dialogHandle,1,'Button')
 if($filenameHandle -eq [IntPtr]::Zero -or $saveHandle -eq [IntPtr]::Zero){throw '未找到本应用保存对话框的原生文件名或保存控件'}
 $null=[SafetyWindow]::SendMessage($filenameHandle,12,[IntPtr]::Zero,$backup)
 $null=[SafetyWindow]::SendMessage($saveHandle,245,[IntPtr]::Zero,$null)
 $null=Find-SafetyControl ('备份已保存到 '+$backup)
 Save-SafetyImage 'backup-native.png'
 Stop-SafetyApp
 & node scripts/safety-verify.cjs $database $backup
 if($LASTEXITCODE -ne 0){throw '备份数据一致性校验失败'}
 $restore=Join-Path $out '备份验证副本'
 $null=New-Item -ItemType Directory -Path (Join-Path $restore 'db')
 Copy-Item -LiteralPath $backup -Destination (Join-Path $restore 'db/codepivot.db')
 Start-SafetyApp $restore
 Invoke-SafetyControl '设置'
 $null=Find-SafetyControl 'v0.2.0'
 Invoke-SafetyControl '检查失效路径和失效场景项'
 $null=Find-SafetyControl '发现 1 个问题。暂不可访问的磁盘也会列出，请核对后处理。'
 Save-SafetyImage 'restored-copy-native.png'
 Write-Output 'PASS 原生保存一致性备份，表内容核对通过，备份副本在独立目录真实启动'
 Write-Output 'PASS M4 原生专项验收完成'
} catch {
 Write-Output ('STACK '+[string]$_.ScriptStackTrace)
 if($script:root){$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Text)) | ForEach-Object {Write-Output ('TEST_UI '+$_.Current.Name)}}
 throw
}
finally { Stop-SafetyApp; $env:CODEPIVOT_DATA_DIR=$beforeData }
