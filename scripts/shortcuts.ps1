# Create or remove Windows Desktop & Start Menu shortcuts for Kei Desktop & Kei Studio suite.
# Supports bilingual descriptions (-Lang zh-CN | ja; defaults to data/ui-locale.json or system UI language).
param(
    [switch]$Remove,
    [ValidateSet('', 'zh-CN', 'ja')]
    [string]$Lang = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = Join-Path $root 'runtime\node\node.exe'
$icons = Join-Path $root 'app\assets\icons'
$desktop = [Environment]::GetFolderPath('Desktop')
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Kei'

if (-not $Lang) {
    $localeFile = Join-Path $root 'data\ui-locale.json'
    if (Test-Path $localeFile) {
        try {
            $j = Get-Content $localeFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($j.locale -eq 'zh-CN' -or $j.locale -eq 'ja') { $Lang = $j.locale }
        } catch {}
    }
}
if (-not $Lang) {
    $ui = [System.Globalization.CultureInfo]::CurrentUICulture.Name
    if ($ui -like 'zh*') { $Lang = 'zh-CN' } else { $Lang = 'ja' }
}
$isZh = ($Lang -eq 'zh-CN')

$items = @(
    @{ Name = 'Kei Desktop'; Script = 'scripts\launch.mjs'; Tool = '';       Icon = 'kei-desktop.ico'; NoteJa = 'ケイと過ごす・作業する';         NoteZh = '与 Kei 共度桌面日常与协作' },
    @{ Name = 'Kei Studio';  Script = 'scripts\studio.mjs'; Tool = 'home';   Icon = 'kei-studio.ico';  NoteJa = 'キャラクター・部屋・見た目をつくる'; NoteZh = '角色、房间与画面一体化创作台' },
    @{ Name = 'Kei Model';   Script = 'scripts\studio.mjs'; Tool = 'model';  Icon = 'kei-model.ico';   NoteJa = 'キャラクターとモーションを合わせる'; NoteZh = '调整角色模型、道具与动作' },
    @{ Name = 'Kei Scene';   Script = 'scripts\studio.mjs'; Tool = 'scene';  Icon = 'kei-scene.ico';   NoteJa = '部屋と演出・マークをつなぐ';     NoteZh = '编排房间舞台、互动与 3D 标注' },
    @{ Name = 'Kei Render';  Script = 'scripts\studio.mjs'; Tool = 'render'; Icon = 'kei-render.ico';  NoteJa = '光影と見た目を整える';           NoteZh = '调校灯光、滤镜与渲染画质' },
    @{ Name = 'Kei Agent';   Script = 'scripts\studio.mjs'; Tool = 'agent';  Icon = 'kei-agent.ico';   NoteJa = 'AI と一緒に部屋や演出をつくる';   NoteZh = '连接 AI 智能体协同创作与返工' }
)

if (-not (Test-Path $node)) {
    if ($isZh) {
        Write-Host "未找到 runtime\node\node.exe，请在 KeiDesktop 目录内运行此脚本。"
    } else {
        Write-Host "runtime\node\node.exe が見つかりません。KeiDesktop フォルダの中から実行してください。"
    }
    exit 2
}

if (-not $Remove) { New-Item -ItemType Directory -Force -Path $menu | Out-Null }
$shell = New-Object -ComObject WScript.Shell
foreach ($place in @($desktop, $menu)) {
    foreach ($item in $items) {
        $link = Join-Path $place ($item.Name + '.lnk')
        if ($Remove) {
            if (Test-Path $link) {
                Remove-Item $link
                Write-Host ($(if ($isZh) { "已移除：$link" } else { "消しました：$link" }))
            }
            continue
        }
        $s = $shell.CreateShortcut($link)
        $s.TargetPath = $node
        $s.Arguments = ('"' + (Join-Path $root $item.Script) + '" ' + $item.Tool).Trim()
        $s.WorkingDirectory = $root
        $s.IconLocation = (Join-Path $icons $item.Icon) + ',0'
        $s.Description = if ($isZh) { $item.NoteZh } else { $item.NoteJa }
        $s.WindowStyle = 7
        $s.Save()
        Write-Host ($(if ($isZh) { "已创建：$link" } else { "作りました：$link" }))
    }
}
if ($Remove -and (Test-Path $menu) -and -not (Get-ChildItem $menu)) { Remove-Item $menu }
