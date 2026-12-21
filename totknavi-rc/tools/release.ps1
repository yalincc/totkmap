<#
.SYNOPSIS
    totknavi-rc 一键构建 → 白名单打包 → 生成更新清单 → 哈希自检脚本。

.DESCRIPTION
    从架构上消灭三类常见发版踩坑：
      1. 改了 exe 忘了重生成更新清单（manifest.json / files/<sha256> / build 指纹）
      2. cp * 全拷把 status.json / log / manual_marks.json / profiles / .update 混进发布包
      3. 手动核对哈希遗漏或 GUI 误用 go build 丢图标

.EXAMPLE
    .\release.ps1 -Version v4.0.0-rc1
    .\release.ps1 -Version v4.0.0-rc1 -MapVersion V2.9.4 -WithMap -SyncSite
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,

    [string]$MapVersion = "",
    [switch]$WithMap,
    [switch]$SyncSite,
    [switch]$SkipBuild,
    [string]$DocsFrom = ""
)

$ErrorActionPreference = "Stop"

$rcDir   = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$repoDir = (Resolve-Path (Join-Path $rcDir "..")).Path
$relDir  = Join-Path $repoDir "release"
$coreDir = Join-Path $rcDir "core"
New-Item -ItemType Directory -Path $relDir -Force | Out-Null

# 核对 Git 分支口径（TOTKmap 主分支为 master）
$branch = (& git -C $repoDir rev-parse --abbrev-ref HEAD 2>$null).Trim()
if ($branch -and $branch -ne "master") {
    Write-Warning "当前 Git 分支为 '$branch'（TOTKmap 发布主分支为 master，请注意核对后再推送）"
}

Write-Host "=== [1/6] 校验版本号一致性 ($Version) ===" -ForegroundColor Cyan
$appGo = Get-Content (Join-Path $rcDir "app.go") -Raw -Encoding UTF8
$verGo = Get-Content (Join-Path $coreDir "version.go") -Raw -Encoding UTF8
if ($appGo -notmatch "const appVersion = `"$([regex]::Escape($Version))`"") {
    throw "totknavi-rc/app.go 中的 appVersion 与 -Version ($Version) 不一致，请先同步！"
}
if ($verGo -notmatch "const CoreVersion = `"$([regex]::Escape($Version))`"") {
    throw "totknavi-rc/core/version.go 中的 CoreVersion 与 -Version ($Version) 不一致，请先同步！"
}

if (-not $SkipBuild) {
    Write-Host "=== [2/6] 编译 totknavi-core.exe 与 totknavi.exe ===" -ForegroundColor Cyan
    Push-Location $coreDir
    try {
        & go test ./...
        if ($LASTEXITCODE -ne 0) { throw "core 单测失败" }
        & go build -trimpath -ldflags "-s -w" -o (Join-Path $coreDir "totknavi-core.exe") .
        if ($LASTEXITCODE -ne 0) { throw "core 编译失败" }
    } finally { Pop-Location }

    Push-Location $rcDir
    try {
        & go test ./...
        if ($LASTEXITCODE -ne 0) { throw "gui 单测失败" }
        & wails build -skipbindings
        if ($LASTEXITCODE -ne 0) { throw "wails build 失败（禁止用 go build 替代）" }
    } finally { Pop-Location }
} else {
    Write-Host "=== [2/6] 跳过编译（-SkipBuild） ===" -ForegroundColor Yellow
}

$coreExe = Join-Path $coreDir "totknavi-core.exe"
$guiExe  = Join-Path $rcDir "build\bin\totknavi.exe"
if (-not (Test-Path $coreExe)) { throw "找不到 $coreExe" }
if (-not (Test-Path $guiExe))  { throw "找不到 $guiExe" }

# 统一 PE 资源硬性检测：确保 totknavi.exe 完整包含图标/版本/清单（防 go build 误编丢图标）
$peCheckScript = @"
import struct, sys

REQUIRED = {3: "RT_ICON", 14: "RT_GROUP_ICON", 16: "RT_VERSION", 24: "RT_MANIFEST"}

def check_pe(path):
    data = open(path, "rb").read()
    if data[:2] != b"MZ":
        raise SystemExit(f"不是有效 PE 文件: {path}")
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe_off:pe_off+4] != b"PE\0\0":
        raise SystemExit(f"PE 头无效: {path}")
    num_sec = struct.unpack_from("<H", data, pe_off+6)[0]
    opt_size = struct.unpack_from("<H", data, pe_off+20)[0]
    opt_off = pe_off + 24
    magic = struct.unpack_from("<H", data, opt_off)[0]
    rsrc_rva, rsrc_sz = struct.unpack_from("<II", data, opt_off + (112 if magic == 0x20B else 96) + 2*8)
    if rsrc_rva == 0 or rsrc_sz == 0:
        raise SystemExit(f"PE CHECK FAIL: {path} missing .rsrc section (icon lost! rebuild with wails build)")
    sec_off = opt_off + opt_size
    rsrc_file = None
    for i in range(num_sec):
        s = sec_off + i*40
        vsize, vaddr, rsize, rptr = struct.unpack_from("<IIII", data, s+8)
        if vaddr <= rsrc_rva < vaddr + max(vsize, rsize):
            rsrc_file = rptr + (rsrc_rva - vaddr)
            break
    if rsrc_file is None:
        raise SystemExit(f"PE CHECK FAIL: {path} .rsrc RVA invalid")
    n_named, n_id = struct.unpack_from("<HH", data, rsrc_file + 12)
    types = {struct.unpack_from("<II", data, rsrc_file + 16 + i*8)[0] for i in range(n_named + n_id)}
    missing = [name for tid, name in REQUIRED.items() if tid not in types]
    if missing:
        raise SystemExit(f"PE CHECK FAIL: {path} missing {', '.join(missing)} (rebuild with wails build)")
    print(f"PE ICON OK: {path} (size={len(data)}, rsrc={rsrc_sz}B, types={sorted(types)})")

check_pe(sys.argv[1])
"@

$peCheckScript | & python - $guiExe
if ($LASTEXITCODE -ne 0) { throw "totknavi.exe 图标/资源检测未通过，已中止发布流程！" }

Write-Host "=== [3/6] 白名单组装干净发布目录（禁止 cp *） ===" -ForegroundColor Cyan
$stageDir = Join-Path $relDir "TOTKNavi-$Version-stage"
if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
New-Item -ItemType Directory -Path (Join-Path $stageDir "data") -Force | Out-Null

Copy-Item $guiExe  (Join-Path $stageDir "totknavi.exe")
Copy-Item $coreExe (Join-Path $stageDir "totknavi-core.exe")
Copy-Item (Join-Path $coreDir "data\shrine_entrances.json") (Join-Path $stageDir "data\shrine_entrances.json")
Get-ChildItem -Path $coreDir -Filter "xnavi-mirror*.apk" -File -ErrorAction SilentlyContinue | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $stageDir $_.Name)
}

# 默认打包 2 份官方 L1 配置单（1.2.1 与 1.4.3），开箱即用无需联网同步
$profIdx = Join-Path $repoDir "app\profiles\index.json"
if (Test-Path $profIdx) {
    $profDir = Join-Path $stageDir "profiles"
    New-Item -ItemType Directory -Path $profDir -Force | Out-Null
    $extractProfiles = @"
import json, os, sys
idx = json.load(open(sys.argv[1], encoding="utf-8"))
out_dir = sys.argv[2]
picked = {}
for p in idx.get("profiles", []):
    gv = str(p.get("gameVersion", "")).strip()
    if gv in ("1.2.1", "1.4.3") and gv not in picked:
        picked[gv] = p
for gv in ("1.2.1", "1.4.3"):
    if gv in picked:
        dst = os.path.join(out_dir, f"builtin-{gv}.json")
        with open(dst, "w", encoding="utf-8", newline="\n") as f:
            json.dump(picked[gv], f, ensure_ascii=False, indent=2)
            f.write("\n")
print("bundled L1 profiles:", sorted(picked.keys()))
"@
    $extractProfiles | & python - $profIdx $profDir
    if ($LASTEXITCODE -ne 0) { throw "抽取内置 L1 配置单失败" }
}

$docWhitelist = @("README.txt", "TROUBLESHOOTING.md")
foreach ($doc in $docWhitelist) {
    $rcDoc = Join-Path $rcDir "docs\$doc"
    $src = if (Test-Path $rcDoc) { $rcDoc } elseif ($DocsFrom) { Join-Path $DocsFrom $doc } else { "" }
    if ($src -and (Test-Path $src)) {
        Copy-Item $src (Join-Path $stageDir $doc)
    } else {
        # 包内文档缺失直接失败：静默缺文档会让用户拿到没有使用说明的包
        throw "未找到包内文档 $doc（应放在 totknavi-rc\docs\，或用 -DocsFrom 指定来源目录）"
    }
}

Write-Host "=== [4/6] 打包 ZIP ===" -ForegroundColor Cyan
$navZip = Join-Path $relDir "TOTKNavi-$Version.zip"
$pkgZip = Join-Path $relDir "TOTKNavi-$Version-TOTKmap-package.zip"

$packScript = @"
import os, sys, zipfile

stage, nav_zip, pkg_zip, app_dir, with_map = sys.argv[1:6]
with_map = (with_map == "1")
STORED = (".webp", ".png", ".jpg", ".jpeg", ".zip", ".webm", ".mp3", ".apk")

def add_dir(z, root, prefix=""):
    count = 0
    for dp, dns, fns in os.walk(root):
        dns.sort()
        for fn in sorted(fns):
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            arc = (prefix + "/" + rel) if prefix else rel
            ext = os.path.splitext(fn)[1].lower()
            ct = zipfile.ZIP_STORED if ext in STORED else zipfile.ZIP_DEFLATED
            z.write(full, arc, compress_type=ct)
            count += 1
    return count

with zipfile.ZipFile(nav_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    n = add_dir(z, stage)
print(f"nav zip -> {nav_zip} ({n} files, {os.path.getsize(nav_zip)/1048576:.2f} MB)")

if with_map:
    n2 = 0
    with zipfile.ZipFile(pkg_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        n2 += add_dir(z, stage)
        for dp, dns, fns in os.walk(app_dir):
            rel_dir = os.path.relpath(dp, app_dir).replace(os.sep, "/")
            if rel_dir == ".":
                dns[:] = sorted(d for d in dns if d not in ("update", ".git") and not d.startswith("_bak"))
            else:
                dns[:] = sorted(d for d in dns if not d.startswith("_bak"))
            for fn in sorted(fns):
                if fn in (".DS_Store", "Thumbs.db", ".gitattributes") or ".bak" in fn:
                    continue
                full = os.path.join(dp, fn)
                rel = os.path.relpath(full, app_dir).replace(os.sep, "/")
                ext = os.path.splitext(fn)[1].lower()
                ct = zipfile.ZIP_STORED if ext in STORED else zipfile.ZIP_DEFLATED
                z.write(full, "app/" + rel, compress_type=ct)
                n2 += 1
    print(f"pkg zip -> {pkg_zip} ({n2} files, {os.path.getsize(pkg_zip)/1048576:.2f} MB)")
"@

$withMapFlag = if ($WithMap) { "1" } else { "0" }
$packScript | & python - $stageDir $navZip $pkgZip (Join-Path $repoDir "app") $withMapFlag
if ($LASTEXITCODE -ne 0) { throw "打包 ZIP 失败" }

Write-Host "=== [5/6] 生成更新清单（自动提取 CHANGELOG 摘要 + build 指纹） ===" -ForegroundColor Cyan
$updOut = Join-Path $relDir "update"
$genArgs = @(
    (Join-Path $PSScriptRoot "gen_manifest.py"),
    "--nav-dir", $stageDir,
    "--nav-version", $Version,
    "--nav-notes-from-changelog", (Join-Path $repoDir "CHANGELOG.md"),
    "--nav-program", "TOTKnavi",
    "--out", $updOut
)
if ($MapVersion) {
    $genArgs += @(
        "--map-dir", (Join-Path $repoDir "app"),
        "--map-version", $MapVersion,
        "--map-notes-from-changelog", (Join-Path $repoDir "CHANGELOG.md"),
        "--map-program", "TOTKmap",
        "--map-url-mode", "path"
    )
}
$tilesZipPath = Join-Path $repoDir "app\update\tiles.zip"
if (Test-Path $tilesZipPath) {
    $genArgs += @(
        "--tiles-zip", $tilesZipPath,
        "--tiles-version", "v1",
        "--tiles-url", "https://totk.yalin.site/update/tiles.zip"
    )
}
& python @genArgs
if ($LASTEXITCODE -ne 0) { throw "生成清单失败" }

if ($SyncSite) {
    Write-Host "=== 同步清单与 blob 到 app/update/ ===" -ForegroundColor Cyan
    $siteUpd   = Join-Path $repoDir "app\update"
    $siteFiles = Join-Path $siteUpd "files"
    New-Item -ItemType Directory -Path $siteFiles -Force | Out-Null
    Copy-Item (Join-Path $updOut "manifest.json") (Join-Path $siteUpd "manifest.json") -Force
    Get-ChildItem (Join-Path $updOut "files") -File | ForEach-Object {
        Copy-Item $_.FullName (Join-Path $siteFiles $_.Name) -Force
    }
}

Write-Host "=== [6/6] 自动自检（ZIP 完整性 + 禁止运行期垃圾 + PE 图标资源 + 清单/blob/exe 哈希一致） ===" -ForegroundColor Cyan
$verifyScript = @"
import hashlib, json, os, struct, sys, zipfile

upd_dir, stage_dir, nav_zip, pkg_zip, with_map = sys.argv[1:6]
with_map = (with_map == "1")
FORBIDDEN = ("status.json", "chain_cache", ".log", ".update/", "app/update/", "manual_marks.json", "profiles/local-")
REQUIRED_RSRC = {3: "RT_ICON", 14: "RT_GROUP_ICON", 16: "RT_VERSION", 24: "RT_MANIFEST"}

def check_pe_bytes(data, label):
    if data[:2] != b"MZ":
        raise SystemExit(f"INVALID PE: {label}")
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    num_sec = struct.unpack_from("<H", data, pe_off+6)[0]
    opt_size = struct.unpack_from("<H", data, pe_off+20)[0]
    opt_off = pe_off + 24
    magic = struct.unpack_from("<H", data, opt_off)[0]
    rsrc_rva, rsrc_sz = struct.unpack_from("<II", data, opt_off + (112 if magic == 0x20B else 96) + 2*8)
    if rsrc_rva == 0 or rsrc_sz == 0:
        raise SystemExit(f"PE CHECK FAIL: {label} missing .rsrc section")
    sec_off = opt_off + opt_size
    rsrc_file = None
    for i in range(num_sec):
        s = sec_off + i*40
        vsize, vaddr, rsize, rptr = struct.unpack_from("<IIII", data, s+8)
        if vaddr <= rsrc_rva < vaddr + max(vsize, rsize):
            rsrc_file = rptr + (rsrc_rva - vaddr)
            break
    if rsrc_file is None:
        raise SystemExit(f"PE CHECK FAIL: {label} .rsrc RVA invalid")
    n_named, n_id = struct.unpack_from("<HH", data, rsrc_file + 12)
    types = {struct.unpack_from("<II", data, rsrc_file + 16 + i*8)[0] for i in range(n_named + n_id)}
    missing = [name for tid, name in REQUIRED_RSRC.items() if tid not in types]
    if missing:
        raise SystemExit(f"PE CHECK FAIL: {label} missing {', '.join(missing)}")

def check_zip(zp):
    with zipfile.ZipFile(zp, "r") as z:
        bad = z.testzip()
        if bad is not None:
            raise SystemExit(f"ZIP CORRUPT: {zp} -> {bad}")
        for name in z.namelist():
            low = name.lower()
            for pat in FORBIDDEN:
                if pat in low:
                    raise SystemExit(f"ZIP FORBIDDEN FILE: {zp} -> {name}")
        check_pe_bytes(z.read("totknavi.exe"), f"{os.path.basename(zp)}:totknavi.exe")
    print(f"ZIP & ICON OK: {os.path.basename(zp)}")

check_zip(nav_zip)
if with_map:
    check_zip(pkg_zip)

man = json.load(open(os.path.join(upd_dir, "manifest.json"), encoding="utf-8"))
for e in man["nav"]["files"]:
    bp = os.path.join(upd_dir, "files", e["h"])
    sp = os.path.join(stage_dir, *e["p"].split("/"))
    for tag, p in (("blob", bp), ("stage", sp)):
        if not os.path.isfile(p):
            raise SystemExit(f"MISSING {tag}: {p}")
        data = open(p, "rb").read()
        h = hashlib.sha256(data).hexdigest()
        s = len(data)
        if h != e["h"] or s != e["s"]:
            raise SystemExit(f"HASH/SIZE MISMATCH ({tag}): {e['p']} got={h[:8]}/{s} want={e['h'][:8]}/{e['s']}")
        if e["p"] == "totknavi.exe":
            check_pe_bytes(data, f"{tag}:totknavi.exe")
print(f"MANIFEST & ICON OK: nav={man['nav']['version']} build={man['nav'].get('build')} files={man['nav']['count']} notes={len(man['nav'].get('notes', []))}")
"@

$verifyScript | & python - $updOut $stageDir $navZip $pkgZip $withMapFlag
if ($LASTEXITCODE -ne 0) { throw "发布产物自检未通过！" }

# 同步一份最新 exe 到本地测试目录 release\TOTKNavi-Debug（若未运行占用）
$debugDir = Join-Path $relDir "TOTKNavi-Debug"
if (Test-Path $debugDir) {
    try {
        Copy-Item $guiExe  (Join-Path $debugDir "totknavi.exe") -Force
        Copy-Item $coreExe (Join-Path $debugDir "totknavi-core.exe") -Force
        Write-Host "已同步最新 exe 到测试目录：$debugDir" -ForegroundColor Green
    } catch {
        Write-Warning "同步到 $debugDir 跳过（可能正在运行中）：$_"
    }
}

Write-Host "`n全部完成！产物位于 $relDir，清单位于 $updOut" -ForegroundColor Green
