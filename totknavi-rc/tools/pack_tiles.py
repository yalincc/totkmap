#!/usr/bin/env python3
"""pack_tiles.py — 将 app/tiles_obj/ 打包为单文件 app/update/tiles.zip（ZIP_STORED）。

说明：
- 瓦片均已是压缩格式（.webp / .png），使用 ZIP_STORED 原样打包，解压最快且零体积膨胀；
- 压缩包内部路径为相对 tiles_obj/ 的路径（ground/...、sky/...、depths/...），
  与 totknavi-rc/updater.go applyTiles() 直接解压替换 app/tiles_obj/ 的约定严格一致；
- 确定性排序写入，保证同一批瓦片每次打包的 SHA-256 稳定一致。

用法：
  python totknavi-rc/tools/pack_tiles.py
  python totknavi-rc/tools/pack_tiles.py --src app/tiles_obj --out app/update/tiles.zip
"""

import argparse
import hashlib
import os
import sys
import zipfile


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="app/tiles_obj", help="瓦片根目录（含 ground/sky/depths）")
    ap.add_argument("--out", default="app/update/tiles.zip", help="输出 zip 路径")
    a = ap.parse_args()

    src = os.path.abspath(a.src)
    out = os.path.abspath(a.out)
    if not os.path.isdir(src):
        print(f"[FATAL] 找不到瓦片目录：{src}", file=sys.stderr)
        return 1

    for layer in ("ground", "sky", "depths"):
        probe = os.path.join(src, layer, "3", "0_0.webp")
        if not os.path.isfile(probe):
            print(f"[FATAL] 瓦片目录缺少必需层样本：{probe}", file=sys.stderr)
            return 1

    os.makedirs(os.path.dirname(out), exist_ok=True)
    tmp = out + ".tmp"
    files = []
    for dp, dns, fns in os.walk(src):
        dns.sort()
        for fn in sorted(fns):
            if fn in (".DS_Store", "Thumbs.db"):
                continue
            full = os.path.join(dp, fn)
            if os.path.isfile(full):
                rel = os.path.relpath(full, src).replace(os.sep, "/")
                files.append((rel, full))
    files.sort(key=lambda x: x[0])

    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED) as z:
        for rel, full in files:
            zi = zipfile.ZipInfo(rel, date_time=(2026, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_STORED
            with open(full, "rb") as f:
                z.writestr(zi, f.read())

    os.replace(tmp, out)
    h = hashlib.sha256()
    with open(out, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    size = os.path.getsize(out)
    print(f"tiles.zip -> {out} ({len(files)} files, {size/1048576:.2f} MB, sha256={h.hexdigest()[:12]}...)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
