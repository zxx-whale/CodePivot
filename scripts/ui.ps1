param([Parameter(Mandatory)][string]$Evidence)
$ErrorActionPreference='Stop'
if(Get-Process -Name codepivot-workbench -ErrorAction SilentlyContinue){throw '已有实例，停止测试'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$dir=Join-Path $Evidence ("ui-"+[guid]::NewGuid().ToString("N"))
$env:CODEPIVOT_DATA_DIR=(New-Item -ItemType Directory -Path "$dir/测试 数据").FullName
function Find-AppElement([string]$Label){
 $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Label)
 for($i=0;$i -lt 20;$i++){
 $control=$root.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$condition)
 if($control){return $control}
 Start-Sleep -Milliseconds 250
 }
 throw "码枢中未找到 $Label"
}
foreach($n in 1,2){
$app=Start-Process -FilePath 'install/codepivot-workbench.exe' -WindowStyle Hidden -PassThru
try{
for($i=0;$i -lt 50;$i++){Start-Sleep -Milliseconds 200;$app.Refresh();if($app.MainWindowTitle -eq 'CodePivot / 码枢'){break}}
if($app.MainWindowTitle -ne 'CodePivot / 码枢'){throw '未找到主窗口'}
$root=[System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
if($n -eq 1){
$btn=Find-AppElement '设置'
Write-Output "设置按钮 $($btn.Current.ControlType.ProgrammaticName)"
$btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
$dark=Find-AppElement '深色'
Start-Sleep -Milliseconds 400
Write-Output "深色按钮 $($dark.Current.ControlType.ProgrammaticName)"
if($dark.GetCurrentPropertyValue([System.Windows.Automation.AutomationElement]::IsTogglePatternAvailableProperty)){$dark.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()}else{$dark.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()}
$null=Find-AppElement '设置已保存'
Write-Output 'PASS 原生设置页面和保存反馈'
}else{
$null=Find-AppElement '深色'
Write-Output 'PASS 原生重启恢复设置页'
}
Start-Sleep -Milliseconds 600
}finally{if(!$app.HasExited){$app.Kill();$app.WaitForExit()}}
}
node --input-type=module -e "import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(process.argv[1],{readOnly:true});const p=JSON.parse(db.prepare('select value from settings where key=?').get('preferences').value);if(p.theme!=='dark'||p.lastPage!=='settings')throw Error('偏好未持久化');console.log('PASS SQLite 深色主题和上次页面');db.close()" "$env:CODEPIVOT_DATA_DIR/db/codepivot.db"
exit $LASTEXITCODE
