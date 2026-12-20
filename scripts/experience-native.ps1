param([Parameter(Mandatory)][string]$Evidence,[string]$Seed)
$ErrorActionPreference='Stop'
if(Get-Process -Name codepivot-workbench -ErrorAction SilentlyContinue){throw '已有实例，停止测试'}
if(!$Seed){
 $seedOutput=& node scripts/experience.mjs $Evidence --seed-only
 if($LASTEXITCODE -ne 0){throw '创建旧版测试数据失败'}
 $Seed=($seedOutput | Where-Object {$_ -like 'SEED *'} | Select-Object -Last 1).Substring(5)
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ExperienceWindow {
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int v,bool repaint);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
}
'@
$out=Join-Path $Evidence ('experience-native-'+[guid]::NewGuid().ToString('N'))
$data=Join-Path $out '测试 数据'
$null=New-Item -ItemType Directory -Path (Join-Path $data 'db')
Copy-Item -LiteralPath $Seed -Destination (Join-Path $data 'db/codepivot.db')
$env:CODEPIVOT_DATA_DIR=$data
$exe=Join-Path (Get-Location) 'src-tauri/target/release/codepivot-workbench.exe'
Write-Output "证据目录 $out"
function Find-ExperienceControl([string]$Name,[System.Windows.Automation.AutomationElement]$Scope=$script:root){
 $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Name)
 for($i=0;$i -lt 30;$i++){
 $control=$Scope.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition) | Where-Object {!$_.Current.IsOffscreen} | Sort-Object {if($_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Button,[System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)){0}else{1}} | Select-Object -First 1
  if($control){return $control}
  Start-Sleep -Milliseconds 100
 }
 throw "未找到控件 $Name"
}
function Invoke-ExperienceControl([string]$Name,[System.Windows.Automation.AutomationElement]$Scope=$script:root){
 $control=Find-ExperienceControl $Name $Scope
 if(!$control.Current.IsEnabled){throw "控件不可用 $Name"}
 $scroll=$null
 if($control.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView();Start-Sleep -Milliseconds 100}
 if($Name -like '更多操作 *' -or $Name -eq '编辑'){
  $point=$control.GetClickablePoint()
  $null=[ExperienceWindow]::SetCursorPos([int]$point.X,[int]$point.Y)
  [ExperienceWindow]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
  [ExperienceWindow]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 450
  return
 }
 $control.SetFocus()
 $pattern=$null
 if($control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke()}
 elseif($control.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)){$pattern.Expand()}
 elseif($control.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)){$pattern.Toggle()}
 else{throw "控件没有可执行模式 $Name"}
 Start-Sleep -Milliseconds 450
}
function Read-ExperienceResources {
 $json=& node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});console.log(JSON.stringify(db.prepare('SELECT id,payload,website_order FROM resources').all().map(r=>({...JSON.parse(r.payload),id:r.id,websiteOrder:r.website_order}))));db.close()" (Join-Path $data 'db/codepivot.db')
 if($LASTEXITCODE -ne 0){throw '读取测试数据库失败'}
 return ($json | ConvertFrom-Json)
}
function Save-ExperienceScreenshot([string]$Name){
 $rect=$script:root.Current.BoundingRectangle
 $bitmap=[System.Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
 $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
 try{
  $graphics.CopyFromScreen([int]$rect.X,[int]$rect.Y,0,0,$bitmap.Size)
  $bitmap.Save((Join-Path $out $Name),[System.Drawing.Imaging.ImageFormat]::Png)
 }finally{$graphics.Dispose();$bitmap.Dispose()}
}
function Assert-ExperienceVisible([string]$Name){
 $control=Find-ExperienceControl $Name
 $rect=$control.Current.BoundingRectangle
 $window=$script:root.Current.BoundingRectangle
 if($control.Current.IsOffscreen -or $rect.Width -le 0 -or $rect.X -lt $window.X -or $rect.Y -lt $window.Y -or $rect.Right -gt $window.Right -or $rect.Bottom -gt $window.Bottom){throw "控件不在窗口内 $Name"}
}
$expectedOrder=@()
foreach($restart in @($false,$true)){
 $app=Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
 try{
  for($i=0;$i -lt 50;$i++){
   Start-Sleep -Milliseconds 150
   $app.Refresh()
   if($app.MainWindowTitle -eq 'CodePivot / 码枢'){break}
  }
  if(!$app.MainWindowHandle){throw '未找到测试窗口'}
  $script:root=[System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
  $null=Find-ExperienceControl '设置'
  Write-Output "窗口 DPI $([ExperienceWindow]::GetDpiForWindow($app.MainWindowHandle))"
  if($restart){
   $null=Find-ExperienceControl '深色'
   Invoke-ExperienceControl '网站导航'
   $actual=@(Read-ExperienceResources | Where-Object kind -eq 'web' | Sort-Object websiteOrder | ForEach-Object id)
   if(($actual -join ',') -ne ($expectedOrder -join ',')){throw '重启顺序不一致'}
   Invoke-ExperienceControl '工作台'
   $null=Find-ExperienceControl '编辑工作区 工作区已编辑'
   Write-Output 'PASS 原生重启恢复网站顺序、设置页和工作区'
   continue
  }
  $before=@(Read-ExperienceResources)
  if($before.Count -ne 10){throw '迁移记录数量错误'}
  Invoke-ExperienceControl '工作台'
  $null=Find-ExperienceControl '编辑工作区 旧工作区'
  Save-ExperienceScreenshot 'home.png'
  foreach($entry in @(
   @{Nav='工具与 Agent';Title='旧工具';Add='＋ 添加工具 / Agent';Fields=@('名称','目标路径','分类')},
   @{Nav='工具与 Agent';Title='旧 Agent';Add='＋ 添加工具 / Agent';Fields=@('名称','目标路径','分类')},
   @{Nav='网站导航';Title='网站 A';Add='＋ 添加网站';Fields=@('名称','网址','浏览器','分类')},
   @{Nav='项目';Title='旧项目';Add='＋ 添加项目';Fields=@('名称','目标路径')}
  )){
   Invoke-ExperienceControl $entry.Nav
   Invoke-ExperienceControl $entry.Add
   $dialog=Find-ExperienceControl '添加入口'
   $controls=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $fields=@($controls | Where-Object {$_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)})
   if($fields.Count -ne $entry.Fields.Count){throw "新增字段数错误 $($entry.Title) $($fields.Count)"}
   foreach($field in $entry.Fields){$null=Find-ExperienceControl $field $dialog}
   Assert-ExperienceVisible '保存'
   Invoke-ExperienceControl '取消' $dialog
   Invoke-ExperienceControl ('更多操作 '+$entry.Title)
   $summary=Find-ExperienceControl ('更多操作 '+$entry.Title)
   $menu=[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($summary)
   Write-Output "验证编辑菜单 $($entry.Title)"
   Invoke-ExperienceControl '编辑' $menu
   $dialog=Find-ExperienceControl '编辑入口'
   $controls=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $fields=@($controls | Where-Object {$_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)})
   if($fields.Count -ne $entry.Fields.Count){throw "编辑字段数错误 $($entry.Title)"}
   $name=Find-ExperienceControl '名称' $dialog
   $name.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($entry.Title+' 已编辑')
   Invoke-ExperienceControl '保存' $dialog
   $after=@(Read-ExperienceResources)
   $value=$after | Where-Object title -eq ($entry.Title+' 已编辑')
   if(!$value){throw '编辑保存未完成'}
   $original=$before | Where-Object id -eq $value.id
   foreach($key in @('tags','aliases','note','subcategory','sortOrder','favorite','createdAt','args','cwd','terminal','site')){
    if((ConvertTo-Json -Compress -InputObject $value.$key) -ne (ConvertTo-Json -Compress -InputObject $original.$key)){throw "隐藏字段丢失 $key"}
   }
   if($value.kind -eq 'project' -and ($value.program -ne $original.program -or $value.category -ne $original.category)){throw '项目旧配置丢失'}
  }
  Write-Output 'PASS 原生新增编辑表单字段及旧资源隐藏字段保留'
  Invoke-ExperienceControl '网站导航'
  if((Find-ExperienceControl '上移 网站 C').Current.IsEnabled){throw '第一项上移未禁用'}
  if((Find-ExperienceControl '下移 网站 A 已编辑').Current.IsEnabled){throw '末项下移未禁用'}
  Invoke-ExperienceControl '下移 网站 C'
  $ordered=@(Read-ExperienceResources | Where-Object kind -eq 'web' | Sort-Object websiteOrder)
  if((($ordered | Where-Object category -eq '资料' | ForEach-Object title) -join ',') -ne '网站 B,网站 C,网站 A 已编辑'){throw '网站移动顺序错误'}
  $expectedOrder=@($ordered | ForEach-Object id)
  Write-Output 'PASS 原生网站分类内移动、边界状态和数据库持久化'
  Invoke-ExperienceControl '工具与 Agent'
  Save-ExperienceScreenshot 'tools-light.png'
  Invoke-ExperienceControl '紧凑列表'
  Invoke-ExperienceControl '工作台'
  Invoke-ExperienceControl '编辑工作区 旧工作区'
  $dialog=Find-ExperienceControl '管理工作区'
  (Find-ExperienceControl '工作区名称' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('工作区已编辑')
  Invoke-ExperienceControl '保存' $dialog
  Invoke-ExperienceControl '保险箱'
  Invoke-ExperienceControl '普通片段'
  $null=Find-ExperienceControl '旧片段'
  Write-Output 'PASS 原生旧工作区编辑和保险箱独立入口'
  Invoke-ExperienceControl '项目'
  Invoke-ExperienceControl '＋ 添加项目'
  $dialog=Find-ExperienceControl '添加入口'
  $project=(New-Item -ItemType Directory -Path (Join-Path $out '无 IDE 中文 项目')).FullName
  (Find-ExperienceControl '名称' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('无配置项目')
  (Find-ExperienceControl '目标路径' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($project)
  Invoke-ExperienceControl '保存' $dialog
  $projectButton=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Where-Object {$_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.Name -like '无配置项目 *'} | Select-Object -First 1
  if(!$projectButton){throw '新项目未显示'}
  $projectButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  $shell=New-Object -ComObject Shell.Application
  $opened=$false
  for($i=0;$i -lt 30 -and !$opened;$i++){
   Start-Sleep -Milliseconds 200
   foreach($window in $shell.Windows()){
    try{if($window.Document.Folder.Self.Path -eq $project){$opened=$true;$window.Quit()}}catch{}
   }
  }
  if(!$opened){throw '无 IDE 项目没有打开测试目录'}
  Write-Output 'PASS 无 IDE 项目单击后实际打开资源管理器目录'
  foreach($theme in @('浅色','深色')){
   Invoke-ExperienceControl '设置'
   Invoke-ExperienceControl $theme
   foreach($size in @(@(1280,720),@(1920,1080),@(960,640))){
    $null=[ExperienceWindow]::MoveWindow($app.MainWindowHandle,0,0,$size[0],$size[1],$true)
    Start-Sleep -Milliseconds 400
    Invoke-ExperienceControl '网站导航'
    Assert-ExperienceVisible '设置'
    Assert-ExperienceVisible '上移 其他网站'
    Invoke-ExperienceControl '＋ 添加网站'
    Assert-ExperienceVisible '保存'
    Assert-ExperienceVisible '取消'
    Save-ExperienceScreenshot ("web-$theme-$($size[0]).png")
    Invoke-ExperienceControl '取消'
   }
  }
  Write-Output 'PASS 原生浅深主题、三种窗口尺寸、设置入口及表单操作可见'
  Invoke-ExperienceControl '设置'
 }catch{Save-ExperienceScreenshot 'failure.png'; throw}finally{if(!$app.HasExited){$app.Kill();$app.WaitForExit()}}
 Start-Sleep -Milliseconds 600
}
Write-Output "PASS 原生体验验收完成 $out"
