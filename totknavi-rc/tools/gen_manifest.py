#!/usr/bin/env python3
"""gen_manifest.py — 生成更新清单（manifest.json）并收集文件。

给 xnavi 的增量更新用：把「程序本体」和「离线地图」各扫一遍，按内容哈希命名
文件并输出清单。客户端只下载本地缺的/哈希不一致的文件，所以**没变的文件不用
重新上传**——内容寻址（files/<sha256>）天然去重。

用法：
  python gen_manifest.py \
      --nav-dir  ../../RELEASE/xnavi-v4.0.1 --nav-version v4.0.1 \
      --map-dir  ../../RELEASE/botwmap-v1.8.1 --map-version v1.8.1 \
      --out      ./out/update \
      --base-url https://botw.yalin.site/update/files/

产物（上传 --out 整个目录即可）：
  out/update/manifest.json
  out/update/files/<sha256>         内容寻址的二进制/CSS/JS…

只生成，不发布；发布仍按铁律「版本号发布那刻才定」。
"""

import argparse
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import zipfile
import time

# 运行期产物：绝不能进清单，否则每次启动都"有更新"
NAV_SKIP_FILES = {
    "status.json", "map_config.json", "totknavi-core-out.log",
    "totknavi.exe.new", "totknavi.exe.old", "update-source.txt",
    "map_dir.txt", "manual_marks.json", "pc_profile_local.json",
    "coords.txt", "save_dir.txt", "save_dirs.json", ".shared_l1_hash",
}
NAV_SKIP_DIRS = {"app", ".update", "diagnostics", "backup", "profiles"}
NAV_SKIP_PREFIX = ("known_", "chain_cache", "totknavi-diag-")
NAV_SKIP_SUFFIX = (".log", ".err", ".tmp")

MAP_SKIP_FILES = {".DS_Store", "Thumbs.db", ".gitattributes"}
MAP_SKIP_SUFFIX = (".tmp",)
# 瓦片位于 tiles_obj/（7530 个 webp，随整合包分发），update/ 是站点更新目录，均不进地图文件级清单
MAP_SKIP_DIRS = {"tiles_obj", "update"}
MAP_TEXT_EXTS = (".js", ".css", ".html", ".json", ".txt", ".md", ".svg")


def git_tracked_relpaths(root):
    """若 root 位于 git 仓库内，返回相对于 root 的已入库文件 posix 集合；否则返回 None。"""
    try:
        r = subprocess.run(
            ["git", "-C", root, "ls-files", "."],
            capture_output=True, text=True, encoding="utf-8", check=True,
        )
        items = {ln.strip().replace("\\", "/") for ln in r.stdout.splitlines() if ln.strip()}
        return items if items else None
    except Exception:
        return None


def notes_from_changelog(path, program, version):
    """从 CHANGELOG 抽某个版本的「摘要」块（兼容 ## [TOTKnavi vX] 与 ## TOTKMAP VX & TOTKNavi vY 两种写法）。"""
    if not path or not program or not version:
        return []
    ver = version.strip().lower()
    ver_bare = ver[1:] if ver.startswith("v") else ver
    prog_low = program.strip().lower()
    lines = io.open(path, encoding="utf-8").read().splitlines()
    start = None
    for i, ln in enumerate(lines):
        if not ln.startswith("## "):
            continue
        low = ln.lower()
        if prog_low in low and (("v" + ver_bare) in low or ver_bare in low):
            start = i
            break
    if start is None:
        return []
    # 如果该节内有多个「> **摘要（... · <program> ...）**」块，优先定位到匹配 program 的那一块
    block_start = start + 1
    for j in range(start + 1, len(lines)):
        if lines[j].startswith("## "):
            break
        t = lines[j].strip().lower()
        if t.startswith(">") and "摘要" in t and prog_low in t:
            block_start = j + 1
            break
    out = []
    for ln in lines[block_start:]:
        if ln.startswith("## "):
            break
        t = ln.strip()
        if t.startswith(">"):
            body = t.lstrip(">").strip()
            if body.startswith("- "):
                out.append(body[2:].strip())
            continue
        if out:
            break
    return out


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def skip_nav(name, is_dir):
    if is_dir:
        return name in NAV_SKIP_DIRS
    if name in NAV_SKIP_FILES:
        return True
    if name.startswith(NAV_SKIP_PREFIX):
        return True
    return name.endswith(NAV_SKIP_SUFFIX)


def skip_map(name, is_dir):
    if is_dir:
        return name in MAP_SKIP_DIRS or name.startswith("_bak")
    if name in MAP_SKIP_FILES or ".bak" in name:
        return True
    return name.endswith(MAP_SKIP_SUFFIX)


def collect(root, skip, git_only=False, check_lf=False):
    """返回 [(相对路径 posix, 绝对路径, 大小)]，按路径排序保证清单稳定。"""
    out = []
    root = os.path.abspath(root)
    tracked = git_tracked_relpaths(root) if git_only else None
    skipped_untracked = 0
    crlf_bad = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not skip(d, True))
        for fn in sorted(filenames):
            if skip(fn, False):
                continue
            full = os.path.join(dirpath, fn)
            if not os.path.isfile(full):
                continue
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            if tracked is not None and rel not in tracked:
                skipped_untracked += 1
                continue
            if check_lf and fn.lower().endswith(MAP_TEXT_EXTS):
                with open(full, "rb") as f:
                    if b"\r\n" in f.read():
                        crlf_bad.append(rel)
            out.append((rel, full, os.path.getsize(full)))
    if skipped_untracked:
        print(f"  [guard] skipped {skipped_untracked} untracked local file(s) in {root}", file=sys.stderr)
    if crlf_bad:
        sample = ", ".join(crlf_bad[:5])
        raise SystemExit(
            f"[FATAL] 检测到 {len(crlf_bad)} 个地图文本文件含 CRLF（与线上 LF 字节不符），请先统一转为 LF：{sample}"
        )
    out.sort(key=lambda x: x[0])
    return out


def build_section(root, version, skip, files_dir, notes, copy_blobs=True, git_only=False, check_lf=False):
    entries, copied = [], 0
    for rel, full, size in collect(root, skip, git_only=git_only, check_lf=check_lf):
        h = sha256_of(full)
        if copy_blobs:
            dst = os.path.join(files_dir, h)
            if not os.path.exists(dst):
                shutil.copy2(full, dst)
                copied += 1
        entries.append({"p": rel, "h": h, "s": size})
    total = sum(e["s"] for e in entries)
    # build = 内容指纹：所有文件哈希排序后拼起来再 sha256，取前 8 位。
    # 版本号给人看（发布那刻才定），build 给机器比对——同版本内容变了也能识别，
    # 界面显示 v4.0.0-rc1 (build a1b2c3d4 → e5f6a7b8)，不再是 rc1 → rc1。
    digest = hashlib.sha256("".join(sorted(e["h"] for e in entries)).encode()).hexdigest()[:8]
    return {
        "version": version,
        "build": digest,
        "notes": notes,
        "files": entries,
        "count": len(entries),
        "bytes": total,
    }, copied


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nav-dir")
    ap.add_argument("--nav-version")
    ap.add_argument("--nav-notes-file")
    ap.add_argument("--nav-notes-from-changelog", help="从 CHANGELOG 抽该版本摘要当公告")
    ap.add_argument("--nav-program", default="TOTKnavi", help="CHANGELOG 里的程序名")
    ap.add_argument("--map-dir")
    ap.add_argument("--map-version")
    ap.add_argument("--map-notes-file")
    ap.add_argument("--map-notes-from-changelog")
    ap.add_argument("--map-program", default="TOTKmap")
    ap.add_argument("--tiles-zip", help="瓦片整包 zip（pack_tiles.py 的产物）")
    ap.add_argument("--tiles-version")
    ap.add_argument("--tiles-url", help="zip 的下载地址（GitHub Release / 网盘直链）")
    ap.add_argument("--out", required=True)
    ap.add_argument("--base-url", default="https://totk.yalin.site/update/files/", help="导航 blob 基址（内容寻址）")
    ap.add_argument("--map-files-url", default="https://totk.yalin.site/", help="地图文件基址（在线地图站点根，app/ 已部署于此）")
    ap.add_argument("--map-url-mode", default="path", choices=["path", "hash"], help="path=用相对路径直接取站点文件；hash=内容寻址到 files/<sha>")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()

    if not a.nav_dir and not a.map_dir and not a.tiles_zip:
        print("至少要给 --nav-dir / --map-dir / --tiles-zip 之一", file=sys.stderr)
        return 2

    out = os.path.abspath(a.out)
    files_dir = os.path.join(out, "files")
    os.makedirs(files_dir, exist_ok=True)

    def read_notes(p):
        if not p:
            return []
        with io.open(p, encoding="utf-8") as f:
            return [ln.strip() for ln in f if ln.strip()]

    dst = os.path.join(out, "manifest.json")
    prev_man = {}
    if os.path.isfile(dst):
        try:
            with io.open(dst, encoding="utf-8") as f:
                prev_man = json.load(f)
        except Exception:
            prev_man = {}

    man = {
        "schema": 1,
        "generated": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "filesUrl": a.base_url if a.base_url.endswith("/") else a.base_url + "/",
    }
    for keep_k in ("nav", "map", "tiles"):
        if keep_k in prev_man:
            man[keep_k] = prev_man[keep_k]

    nav_notes = read_notes(a.nav_notes_file)
    if not nav_notes and a.nav_notes_from_changelog:
        nav_notes = notes_from_changelog(a.nav_notes_from_changelog, a.nav_program, a.nav_version)
        if not a.quiet and not nav_notes:
            print(f"警告：CHANGELOG 里没找到 {a.nav_program} {a.nav_version} 的摘要块", file=sys.stderr)
    map_notes = read_notes(a.map_notes_file)
    if not map_notes and a.map_notes_from_changelog:
        map_notes = notes_from_changelog(a.map_notes_from_changelog, a.map_program, a.map_version)

    if a.nav_dir:
        man["nav"], n = build_section(a.nav_dir, a.nav_version or "unknown",
                                      skip_nav, files_dir, nav_notes)
        if not a.quiet:
            print(f"nav  {man['nav']['version']}: {man['nav']['count']} 个文件 / "
                  f"{man['nav']['bytes']/1048576:.2f} MB，新增 {n} 个 blob")
    if a.map_dir:
        # 地图走在线站点原始路径（urlMode=path）时不往 /update/files/ 复制 blob，避免污染仓库与站点
        man["map"], n = build_section(a.map_dir, a.map_version or "unknown",
                                      skip_map, files_dir, map_notes,
                                      copy_blobs=(a.map_url_mode == "hash"),
                                      git_only=(a.map_url_mode == "path"),
                                      check_lf=(a.map_url_mode == "path"))
        man["map"]["filesUrl"] = a.map_files_url if a.map_files_url.endswith("/") else a.map_files_url + "/"
        man["map"]["urlMode"] = a.map_url_mode
        if not a.quiet:
            print(f"map  {man['map']['version']}: {man['map']['count']} 个文件 / "
                  f"{man['map']['bytes']/1048576:.2f} MB，新增 {n} 个 blob")

    if a.tiles_zip:
        if not a.tiles_url:
            print("警告：没给 --tiles-url，客户端不知道去哪下瓦片", file=sys.stderr)
        zp = os.path.abspath(a.tiles_zip)
        with zipfile.ZipFile(zp, "r") as zf:
            file_infos = [info for info in zf.infolist() if not info.is_dir()]
            tile_count = len(file_infos)
            tile_uncompressed = sum(info.file_size for info in file_infos)
        man["tiles"] = {
            "version": a.tiles_version or "unknown",
            "url": a.tiles_url or "",
            "sha256": sha256_of(zp),
            "size": os.path.getsize(zp),
            "count": tile_count,
            "uncompressedBytes": tile_uncompressed,
        }
        if not a.quiet:
            print(f"tiles {man['tiles']['version']}: "
                  f"{man['tiles']['size']/1048576:.1f} MB ({tile_count} files, "
                  f"{tile_uncompressed/1048576:.1f} MB raw)，sha {man['tiles']['sha256'][:12]}…")

    dst = os.path.join(out, "manifest.json")
    with io.open(dst, "w", encoding="utf-8", newline="\n") as f:
        json.dump(man, f, ensure_ascii=False, indent=2)
    if not a.quiet:
        print("manifest ->", dst)
    return 0


if __name__ == "__main__":
    sys.exit(main())
