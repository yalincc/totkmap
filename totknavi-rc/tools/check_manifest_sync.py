#!/usr/bin/env python3
"""check_manifest_sync.py — Git pre-push 门禁：核对 HEAD:app/ 与 app/update/manifest.json 100% 一致。

防回归（Debug #47）：避免只改 app/ 下的图标/静态资源/脚本就 push 上线、忘了同步刷新
app/update/manifest.json，导致离线整合包用户增量更新报「大小不符」。

用法：
  python totknavi-rc/tools/check_manifest_sync.py          # 校验 HEAD（pre-push 默认）
  python totknavi-rc/tools/check_manifest_sync.py <ref>    # 校验指定提交/分支

退出码：0 = 一致放行；1 = 发现不一致拦截推送。
"""

import hashlib
import io
import json
import os
import subprocess
import sys

MAP_SKIP_FILES = {".DS_Store", "Thumbs.db", ".gitattributes"}
MAP_SKIP_DIRS = {"tiles_obj", "update"}
MAP_SKIP_SUFFIX = (".tmp",)


def should_skip(rel_posix):
    parts = rel_posix.split("/")
    for d in parts[:-1]:
        if d in MAP_SKIP_DIRS or d.startswith("_bak"):
            return True
    fn = parts[-1]
    if fn in MAP_SKIP_FILES or ".bak" in fn or fn.endswith(MAP_SKIP_SUFFIX):
        return True
    return False


def git_read_blobs(repo_root, ref, paths):
    """用单个 `git cat-file --batch` 进程 + communicate 并发读写，防管道死锁，1000+ 文件 <0.5s。"""
    proc = subprocess.Popen(
        ["git", "-C", repo_root, "cat-file", "--batch"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    query = "".join(f"{ref}:{p}\n" for p in paths).encode("utf-8")
    raw_out, _ = proc.communicate(query)

    out = {}
    stream = io.BytesIO(raw_out)
    for p in paths:
        header = stream.readline()
        if not header:
            break
        line = header.decode("utf-8", errors="replace").strip()
        if line.endswith(" missing"):
            out[p] = None
            continue
        parts = line.split()
        size = int(parts[2])
        data = stream.read(size)
        stream.read(1)  # trailing LF
        out[p] = data
    return out


def main():
    ref = sys.argv[1] if len(sys.argv) > 1 else "HEAD"
    repo_root = subprocess.check_output(
        ["git", "rev-parse", "--show-toplevel"], text=True, encoding="utf-8"
    ).strip()

    # 1. 读取 ref 下的 app/update/manifest.json
    man_blobs = git_read_blobs(repo_root, ref, ["app/update/manifest.json"])
    man_raw = man_blobs.get("app/update/manifest.json")
    if not man_raw:
        print("[pre-push] 警告：未找到 app/update/manifest.json，跳过校验。")
        return 0

    man = json.loads(man_raw.decode("utf-8"))
    map_sec = man.get("map")
    if not map_sec or not map_sec.get("files"):
        print("[pre-push] 警告：manifest.json 缺少 map.files 段，拦截推送！", file=sys.stderr)
        return 1

    man_files = {e["p"]: (e["h"], e["s"]) for e in map_sec["files"]}

    # 2. 枚举 ref 下所有 app/ 已入库文件
    ls_out = subprocess.check_output(
        ["git", "-C", repo_root, "ls-tree", "-r", "--name-only", ref, "app"],
        text=True,
        encoding="utf-8",
    )
    head_rel_paths = []
    for line in ls_out.splitlines():
        line = line.strip()
        if not line.startswith("app/"):
            continue
        rel = line[4:]
        if should_skip(rel):
            continue
        head_rel_paths.append(rel)

    head_set = set(head_rel_paths)
    man_set = set(man_files.keys())

    missing_in_man = sorted(head_set - man_set)
    extra_in_man = sorted(man_set - head_set)

    # 3. 批量读取交集文件字节并核对 SHA-256 与大小
    common = sorted(head_set & man_set)
    blobs = git_read_blobs(repo_root, ref, ["app/" + p for p in common])
    mismatched = []
    for rel in common:
        data = blobs.get("app/" + rel)
        exp_h, exp_s = man_files[rel]
        if data is None:
            mismatched.append((rel, exp_s, -1, "missing"))
            continue
        act_s = len(data)
        act_h = hashlib.sha256(data).hexdigest()
        if act_s != exp_s or act_h != exp_h:
            mismatched.append((rel, exp_s, act_s, f"{exp_h[:8]}->{act_h[:8]}"))

    # 4. 若 manifest.json 含 tiles 段，顺手校验 app/update/tiles.zip
    tiles_sec = man.get("tiles")
    if tiles_sec and tiles_sec.get("sha256"):
        t_blobs = git_read_blobs(repo_root, ref, ["app/update/tiles.zip"])
        t_data = t_blobs.get("app/update/tiles.zip")
        if t_data is None:
            mismatched.append(("update/tiles.zip", tiles_sec.get("size", 0), -1, "missing"))
        else:
            t_h = hashlib.sha256(t_data).hexdigest()
            t_s = len(t_data)
            if t_h != tiles_sec["sha256"] or t_s != tiles_sec.get("size", -1):
                mismatched.append(("update/tiles.zip", tiles_sec.get("size", 0), t_s, f"{tiles_sec['sha256'][:8]}->{t_h[:8]}"))

    if missing_in_man or extra_in_man or mismatched:
        print("=" * 64, file=sys.stderr)
        print("[pre-push 拦截] app/ 与 app/update/manifest.json 不一致！", file=sys.stderr)
        print("请先刷新 manifest.json（重跑 gen_manifest.py 或同步哈希）并 commit 后再 push。", file=sys.stderr)
        if missing_in_man:
            print(f"  - 清单漏收 ({len(missing_in_man)}): {', '.join(missing_in_man[:10])}", file=sys.stderr)
        if extra_in_man:
            print(f"  - 清单多出/已删 ({len(extra_in_man)}): {', '.join(extra_in_man[:10])}", file=sys.stderr)
        if mismatched:
            print(f"  - 大小/哈希不符 ({len(mismatched)}):", file=sys.stderr)
            for rel, es, asz, diff in mismatched[:15]:
                print(f"      {rel} (清单={es}B, HEAD={asz}B, {diff})", file=sys.stderr)
        print("=" * 64, file=sys.stderr)
        return 1

    print(f"[pre-push OK] manifest.json map={map_sec.get('version')} ({len(common)} files) 与 {ref}:app/ 100% 一致")
    return 0


if __name__ == "__main__":
    sys.exit(main())
