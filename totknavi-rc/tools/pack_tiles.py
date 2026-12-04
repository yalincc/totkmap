#!/usr/bin/env python3
"""pack_tiles.py — 把瓦片打成一个 zip（发布到 GitHub Release / 网盘）。

**重要**：瓦片目录里同一批瓦片有两种形态——
  * `*.webp`  散装（10096 个，41MB）——离线包用它，双击 index.html 也能读
  * `*.pack`  打包（6 个，41MB）+ `tiles_idx.js` 索引——给部署用（省文件数）
两者内容重合，一起打进离线包会白白多一倍体积。所以默认只打 webp（mode=webp）。

用法：
  python pack_tiles.py --tiles-dir ../../app/assets/tiles --version v1.8.1 \\
      --out ./out/tiles-v1.8.1.zip                 # 离线包：只要 webp
  python pack_tiles.py ... --mode pack             # 部署用：pack + idx + 低倍 webp
  python pack_tiles.py ... --mode all              # 两者都带（一般不要）
"""

import argparse
import hashlib
import os
import sys
import zipfile

# 已压过的格式：直接存，不 deflate（省时间，也不会变大）
STORED_EXT = (".webp", ".png", ".jpg", ".jpeg")


def keep(name, mode):
    low = name.lower()
    if mode == "all":
        return True
    if mode == "pack":
        if low.endswith(".pack") or name == "tiles_idx.js":
            return True
        # pack 索引不覆盖 z1~z3，这几级仍要散装瓦片
        return low.endswith(".webp") and low[:1] in ("1", "2", "3")
    return low.endswith(".webp")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tiles-dir", required=True)
    ap.add_argument("--version", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--mode", choices=("webp", "pack", "all"), default="webp",
                    help="webp=离线包（默认，兼容双击）｜pack=部署用（省文件数）｜all=都带")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()

    root = os.path.abspath(a.tiles_dir)
    if not os.path.isdir(root):
        print("目录不存在：", root, file=sys.stderr)
        return 2
    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)

    n, total, skipped = 0, 0, 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames.sort()
            for fn in sorted(filenames):
                full = os.path.join(dirpath, fn)
                if not os.path.isfile(full):
                    continue
                if not keep(fn, a.mode):
                    skipped += 1
                    continue
                rel = os.path.relpath(full, root).replace(os.sep, "/")
                ext = os.path.splitext(fn)[1].lower()
                if ext in STORED_EXT:
                    z.write(full, rel, compress_type=zipfile.ZIP_STORED)
                else:
                    z.write(full, rel, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
                n += 1
                total += os.path.getsize(full)

    h = hashlib.sha256()
    with open(out, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    size = os.path.getsize(out)

    if not a.quiet:
        print(f"tiles {a.version}（mode={a.mode}）: {n} 个文件 → {out}")
        if skipped:
            print(f"  跳过 {skipped} 个（另一种形态/非瓦片文件）")
        print(f"  原始 {total/1048576:.1f} MB / 压缩后 {size/1048576:.1f} MB")
        print(f"  sha256 {h.hexdigest()}")
        print(f"  size   {size}")
    if n == 0:
        print("警告：一个文件都没打进去，检查 --mode 与目录", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
