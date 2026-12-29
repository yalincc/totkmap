"""Build a local reference table from the map's existing routes."""
import json
from pathlib import Path


def generate():
    base = Path(__file__).resolve().parent
    source = base.parent / "app/data/dragon_paths_rom.js"
    data = source.read_text(encoding="utf-8").split("window.TOTK_DRAGON_PATHS_ROM", 1)[1]
    routes = json.loads(data.split("=", 1)[1].strip().rstrip(";"))
    items = {item["id"]: item for item in routes["items"]}
    (base / "out").mkdir(exist_ok=True)
    with (base / "out/rails.h").open("w") as out:
        for name in ("farosh", "dinraal", "naydra", "light"):
            item = items[name]
            out.write(f"static const float {name}[][2] = {{\n")
            for rail in [item, *item.get("extraRails", [])]:
                for x, z in rail["segments"]:
                    out.write(f"    {{{float(x)}, {float(z)}}},\n")
            out.write("};\n")
