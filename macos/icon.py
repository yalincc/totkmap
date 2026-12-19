from pathlib import Path
import struct,subprocess
out=Path('out')
subprocess.run(['swift','-module-cache-path',str(out/'modules'),'Sources/Icon.swift'],check=True)
def chunk(t,data):return t.encode()+struct.pack('>I',len(data)+8)+data
parts=[]
for size,a,b in [(16,'icp4','ic11'),(32,'icp5','ic12'),(128,'ic07','ic13'),(256,'ic08','ic14'),(512,'ic09','ic10')]:
    for typ,suffix in [(a,''),(b,'@2x')]:
        parts.append(chunk(typ,Path(f'out/Map.iconset/icon_{size}x{size}{suffix}.png').read_bytes()))
Path('out/Map.icns').write_bytes(chunk('icns',b''.join(parts)))
