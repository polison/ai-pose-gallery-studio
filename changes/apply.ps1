# apply.ps1 -- ai-pose-gallery-studio 自包含打补丁
#
# 用法:
#   powershell -ExecutionPolicy Bypass -File apply.ps1                    # 目标 = 同级 ..\ai-pose-gallery-zh
#   powershell -ExecutionPolicy Bypass -File apply.ps1 -Repo D:\path\repo  # 指定目标仓库
#   ... -Build       # 应用后跑 vite 构建(需要目标机有 pnpm/node)
#   ... -CopyDist    # 应用后把本机(运行脚本这台)的 dist 拷给目标(目标无 pnpm 时用)
#
# 步骤: 1) files\ 新文件按相对路径拷入
#       2) git apply patch;不干净(已应用/上游漂移/无 git)则 files-modified\ 全量覆盖兜底
#       3) 可选构建 / 拷 dist
param(
  [string]$Repo = '',
  [switch]$Build,
  [switch]$CopyDist
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$pluginDir = Split-Path $root -Parent

if (-not $Repo) { $Repo = Join-Path $pluginDir '..\ai-pose-gallery-zh' }
$Repo = [IO.Path]::GetFullPath($Repo)

if (-not (Test-Path (Join-Path $Repo 'src\services\aiShared.ts'))) {
  Write-Host "[apply] 目标仓库无效(找不到 src\services\aiShared.ts): $Repo" -ForegroundColor Red
  exit 1
}
Write-Host "[apply] 目标仓库: $Repo"

function Copy-Tree([string]$SrcDir, [string]$DstRoot) {
  $SrcDir = [IO.Path]::GetFullPath($SrcDir)
  foreach ($f in (Get-ChildItem $SrcDir -Recurse -File)) {
    $rel = $f.FullName.Substring($SrcDir.Length).TrimStart('\')
    $dst = Join-Path $DstRoot $rel
    $dstDir = Split-Path $dst -Parent
    if (-not (Test-Path $dstDir)) { New-Item -ItemType Directory -Path $dstDir -Force | Out-Null }
    Copy-Item $f.FullName $dst -Force
  }
}

Write-Host '[apply] 1/3 新文件: files\ -> 仓库'
Copy-Tree (Join-Path $root 'files') $Repo

Write-Host '[apply] 2/3 原文件改动: 先 git apply,不干净则全量覆盖兜底'
$patch = Join-Path $root '2026-12-30-character-studio-comfyui.patch'
$applied = $false
Push-Location $Repo
try {
  $null = git apply --check $patch 2>&1
  if ($LASTEXITCODE -eq 0) {
    git apply $patch
    if ($LASTEXITCODE -eq 0) { $applied = $true }
  }
} finally { Pop-Location }
if ($applied) {
  Write-Host '[apply] git apply 成功' -ForegroundColor Green
} else {
  Write-Host '[apply] patch 未干净应用(已应用过/上游漂移/无 git) -> files-modified\ 全量覆盖' -ForegroundColor Yellow
  Copy-Tree (Join-Path $root 'files-modified') $Repo
}

if ($Build) {
  Write-Host '[apply] 3/3 构建: pnpm exec vite build -c vite.studio.config.ts'
  Push-Location $Repo
  try { pnpm exec vite build -c vite.studio.config.ts } finally { Pop-Location }
}

if ($CopyDist) {
  $localDist = [IO.Path]::GetFullPath((Join-Path $pluginDir '..\ai-pose-gallery-zh\dist'))
  if (Test-Path $localDist) {
    $dstDist = Join-Path $Repo 'dist'
    if (-not (Test-Path $dstDist)) { New-Item -ItemType Directory -Path $dstDist -Force | Out-Null }
    Write-Host "[apply] 拷 dist: $localDist -> $dstDist"
    Copy-Item (Join-Path $localDist '*') $dstDist -Recurse -Force
  } else {
    Write-Host "[apply] 本机 dist 不存在,跳过: $localDist" -ForegroundColor Yellow
  }
}

Write-Host '[apply] 完成。验证: 目标仓库搜 qwen21_local_3img(aiShared) / SaveImage 保留逻辑(characterSheetComfy)'
