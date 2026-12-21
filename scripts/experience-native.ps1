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
$program=Join-Path $env:SystemRoot 'System32/notepad.exe'
Write-Output "证据目录 $out"
function Find-ExperienceControl([string]$Name,[System.Windows.Automation.AutomationElement]$Scope=$script:root){
 $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Name)
 for($i=0;$i -lt 30;$i++){
 $control=$Scope.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition) | Sort-Object @{Expression={if($_.Current.IsOffscreen){1}else{0}}},@{Expression={if($_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Button,[System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)){0}else{1}}} | Select-Object -First 1
  if($control){
   if($control.Current.IsOffscreen){
    $scroll=$null
    if($control.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView()}
    elseif($control.Current.IsKeyboardFocusable){$control.SetFocus()}
    Start-Sleep -Milliseconds 150
   }
   if(!$control.Current.IsOffscreen){return $control}
  }
  Start-Sleep -Milliseconds 100
 }
 throw "未找到控件 $Name"
}
function Invoke-ExperienceControl([string]$Name,[System.Windows.Automation.AutomationElement]$Scope=$script:root){
 if($Name -eq '编辑'){
  (New-Object -ComObject WScript.Shell).SendKeys('{TAB}{TAB}{ENTER}')
  Start-Sleep -Milliseconds 450
  return
 }
 $control=Find-ExperienceControl $Name $Scope
 if(!$control.Current.IsEnabled){throw "控件不可用 $Name"}
 $scroll=$null
 if($control.Current.IsOffscreen -and $control.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView();Start-Sleep -Milliseconds 100}
 if($Name -like '更多操作 *'){
  $control.SetFocus()
  (New-Object -ComObject WScript.Shell).SendKeys(' ')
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
   Invoke-ExperienceControl '网站与资料'
   $actual=@(Read-ExperienceResources | Where-Object kind -eq 'web' | Sort-Object websiteOrder | ForEach-Object id)
   if(($actual -join ',') -ne ($expectedOrder -join ',')){throw '重启顺序不一致'}
   Invoke-ExperienceControl '工作台'
   $null=Find-ExperienceControl '编辑场景 场景已编辑'
   Write-Output 'PASS 原生重启恢复网站顺序、设置页和工作区'
   continue
  }
  $before=@(Read-ExperienceResources)
  if($before.Count -ne 10){throw '迁移记录数量错误'}
  Invoke-ExperienceControl '工作台'
  $null=Find-ExperienceControl '编辑场景 旧工作区'
  Save-ExperienceScreenshot 'home.png'
  foreach($entry in @(
   @{Nav='应用与命令';Title='旧工具';Add='＋ 添加应用与命令';Fields=@('名称','目标路径','分类')},
   @{Nav='应用与命令';Title='旧 Agent';Add='＋ 添加应用与命令';Fields=@('名称','目标路径','分类')},
   @{Nav='网站与资料';Title='网站 A';Add='＋ 添加网站';Fields=@('名称','网址','浏览器','分类')},
   @{Nav='文件与目录';Title='旧项目';Add='＋ 添加项目';Fields=@('名称','目标路径')}
  )){
   Invoke-ExperienceControl $entry.Nav
   (Find-ExperienceControl '筛选资源').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('')
   Invoke-ExperienceControl $entry.Add
   $dialog=Find-ExperienceControl '添加入口'
   $controls=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $fields=@($controls | Where-Object {!$_.Current.IsOffscreen -and $_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)})
   if($fields.Count -ne $entry.Fields.Count){throw "新增字段数错误 $($entry.Title) $($fields.Count)"}
   foreach($field in $entry.Fields){$null=Find-ExperienceControl $field $dialog}
   Assert-ExperienceVisible '保存'
   Invoke-ExperienceControl '取消' $dialog
   (Find-ExperienceControl '筛选资源').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($entry.Title)
   Start-Sleep -Milliseconds 200
   Invoke-ExperienceControl ('更多操作 '+$entry.Title)
   $summary=Find-ExperienceControl ('更多操作 '+$entry.Title)
   $menu=[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($summary)
   Write-Output "验证编辑菜单 $($entry.Title)"
   Invoke-ExperienceControl '编辑' $menu
   $dialog=Find-ExperienceControl '编辑入口'
   $controls=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $fields=@($controls | Where-Object {!$_.Current.IsOffscreen -and $_.Current.ControlType -in @([System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::ComboBox)})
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
  $projectEntry=@(Read-ExperienceResources | Where-Object kind -eq 'project' | Select-Object -First 1)[0]
  Invoke-ExperienceControl '文件与目录'
  (Find-ExperienceControl '筛选资源').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('')
  Invoke-ExperienceControl '更多操作 旧项目 已编辑'
  $summary=Find-ExperienceControl '更多操作 旧项目 已编辑'
  $menu=[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($summary)
  Invoke-ExperienceControl '编辑' $menu
  $dialog=Find-ExperienceControl '编辑入口'
  Invoke-ExperienceControl '启动设置' $dialog
  (Find-ExperienceControl 'IDE 程序路径' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($program)
  (Find-ExperienceControl '终端程序路径' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($program)
  (Find-ExperienceControl '项目常用网站' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('https://example.org/m1-project')
  Invoke-ExperienceControl '保存' $dialog
  $savedProject=@(Read-ExperienceResources | Where-Object id -eq $projectEntry.id)[0]
  if($savedProject.program -ne $program -or $savedProject.terminal -ne $program -or $savedProject.site -ne 'https://example.org/m1-project' -or $savedProject.tags -ne $projectEntry.tags){throw '项目启动设置保存或隐藏字段保留失败'}
  Invoke-ExperienceControl '应用与命令'
  (Find-ExperienceControl '筛选资源').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('旧工具')
  Invoke-ExperienceControl '更多操作 旧工具 已编辑'
  $summary=Find-ExperienceControl '更多操作 旧工具 已编辑'
  $menu=[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($summary)
  Invoke-ExperienceControl '编辑' $menu
  $dialog=Find-ExperienceControl '编辑入口'
  Invoke-ExperienceControl '启动设置' $dialog
  (Find-ExperienceControl '工作目录' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($out)
  (Find-ExperienceControl '启动参数' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue("--测试参数`ndocument.txt")
  Invoke-ExperienceControl '保存' $dialog
  $savedApp=@(Read-ExperienceResources | Where-Object title -eq '旧工具 已编辑' | Select-Object -First 1)[0]
  if($savedApp.cwd -ne $out -or ($savedApp.args -join '|') -ne '--测试参数|document.txt' -or $savedApp.tags -ne '原标签'){throw '应用启动设置保存或隐藏字段保留失败'}
  Write-Output 'PASS Rust 持久化 IDE、终端、项目网址、工作目录和独立启动参数，并保留旧隐藏字段'
  $node=(Get-Command node.exe -ErrorAction Stop).Source
  $probe=Join-Path $out '参数 探针.cjs'
  $result=Join-Path $out 'command-result.json'
  [System.IO.File]::WriteAllText($probe,"require('node:fs').writeFileSync(process.argv[2], JSON.stringify({cwd:process.cwd(),args:process.argv.slice(3)}));",[System.Text.UTF8Encoding]::new($false))
  (Find-ExperienceControl '筛选资源').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('')
  (Find-ExperienceControl '添加类型').SetFocus()
  (New-Object -ComObject WScript.Shell).SendKeys('{END}')
  Start-Sleep -Milliseconds 200
  Invoke-ExperienceControl '＋ 添加应用与命令'
  $dialog=Find-ExperienceControl '添加入口'
  (Find-ExperienceControl '名称' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('参数探针命令')
  (Find-ExperienceControl '目标路径' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($node)
  Invoke-ExperienceControl '启动设置' $dialog
  (Find-ExperienceControl '工作目录' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($out)
  (Find-ExperienceControl '启动参数' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue((@($probe,$result,'--中文参数','带 空格','') -join "`n"))
  Invoke-ExperienceControl '保存' $dialog
  $probeResource=@(Read-ExperienceResources | Where-Object title -eq '参数探针命令')[0]
  if($probeResource.kind -ne 'command'){throw '新建命令的类型错误'}
  $commandButton=Find-ExperienceControl '参数探针命令'
  if(!$commandButton){throw '未找到参数探针命令入口'}
  $commandButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  for($i=0;$i -lt 40 -and !(Test-Path -LiteralPath $result);$i++){Start-Sleep -Milliseconds 100}
  if(!(Test-Path -LiteralPath $result)){throw '命令参数探针未生成结果'}
  $actual=Get-Content -LiteralPath $result -Raw -Encoding UTF8 | ConvertFrom-Json
  if($actual.cwd -ne $out -or ($actual.args | ConvertTo-Json -Compress) -ne (@('--中文参数','带 空格','') | ConvertTo-Json -Compress)){throw '真实进程工作目录或参数边界错误'}
  Write-Output 'PASS 真实命令进程收到指定工作目录、中文参数、含空格参数及尾部空字符串参数'
  Write-Output 'PASS 原生新增编辑表单字段及旧资源隐藏字段保留'
  Invoke-ExperienceControl '网站与资料'
  (Find-ExperienceControl '筛选资源').GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('')
  if((Find-ExperienceControl '上移 网站 C').Current.IsEnabled){throw '第一项上移未禁用'}
  if((Find-ExperienceControl '下移 网站 A 已编辑').Current.IsEnabled){throw '末项下移未禁用'}
  Invoke-ExperienceControl '下移 网站 C'
  $ordered=@(Read-ExperienceResources | Where-Object kind -eq 'web' | Sort-Object websiteOrder)
  if((($ordered | Where-Object category -eq '资料' | ForEach-Object title) -join ',') -ne '网站 B,网站 C,网站 A 已编辑'){throw '网站移动顺序错误'}
  $expectedOrder=@($ordered | ForEach-Object id)
  Write-Output 'PASS 原生网站分类内移动、边界状态和数据库持久化'
  Invoke-ExperienceControl '应用与命令'
  Save-ExperienceScreenshot 'tools-light.png'
  Invoke-ExperienceControl '紧凑列表'
  Invoke-ExperienceControl '工作台'
  Invoke-ExperienceControl '编辑场景 旧工作区'
  $dialog=Find-ExperienceControl '管理场景'
  (Find-ExperienceControl '场景名称' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('场景已编辑')
  Invoke-ExperienceControl '保存' $dialog
  Invoke-ExperienceControl '片段与保险箱'
  Invoke-ExperienceControl '普通片段'
  $null=Find-ExperienceControl '旧片段'
  Write-Output 'PASS 原生旧工作区编辑和保险箱独立入口'
  Invoke-ExperienceControl '文件与目录'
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
  $ideProject=(New-Item -ItemType Directory -Path (Join-Path $out 'IDE 启动测试')).FullName
  $ideResult=Join-Path $ideProject 'ide-result.json'
  [System.IO.File]::WriteAllText((Join-Path $ideProject 'index.js'),"import('node:fs').then(({writeFileSync})=>writeFileSync('ide-result.json',JSON.stringify({cwd:process.cwd()})));",[System.Text.UTF8Encoding]::new($false))
  Invoke-ExperienceControl '＋ 添加项目'
  $dialog=Find-ExperienceControl '添加入口'
  (Find-ExperienceControl '名称' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('启动配置项目')
  (Find-ExperienceControl '目标路径' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($ideProject)
  Invoke-ExperienceControl '启动设置' $dialog
  (Find-ExperienceControl 'IDE 程序路径' $dialog).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($node)
  Invoke-ExperienceControl '保存' $dialog
  $projectButton=$script:root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Where-Object {$_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.Name -like '启动配置项目 *'} | Select-Object -First 1
  if(!$projectButton){throw '未找到已配置测试程序的项目入口'}
  $projectButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  for($i=0;$i -lt 40 -and !(Test-Path -LiteralPath $ideResult);$i++){Start-Sleep -Milliseconds 100}
  if(!(Test-Path -LiteralPath $ideResult)){throw '项目未实际启动配置的测试程序'}
  $ideActual=Get-Content -LiteralPath $ideResult -Raw -Encoding UTF8 | ConvertFrom-Json
  if($ideActual.cwd -ne $ideProject){throw '项目测试程序未在项目目录启动'}
  Write-Output 'PASS 项目启动配置实际执行隔离 Node 测试程序，未使用真实 IDE'
  foreach($theme in @('浅色','深色')){
   Invoke-ExperienceControl '设置'
   Invoke-ExperienceControl $theme
   foreach($size in @(@(1280,720),@(1920,1080),@(960,640))){
    $null=[ExperienceWindow]::MoveWindow($app.MainWindowHandle,0,0,$size[0],$size[1],$true)
    Start-Sleep -Milliseconds 400
    Invoke-ExperienceControl '网站与资料'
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
