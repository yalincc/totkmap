import os,plistlib,shlex,subprocess as sp,shutil
from pathlib import Path
here=Path(__file__).resolve().parent
out=here/'out'
import sys
if len(sys.argv)!=3: raise SystemExit('Usage: build_bridge.py GAME_APP TK2_TOTK_DIR')
src=Path(sys.argv[2]).resolve()
game=Path(sys.argv[1]).resolve()
info=plistlib.loads((game/'Contents/Info.plist').read_bytes())
commit=info['MNGSourceCommit']
if not (commit in ('cdac199','b507ed2') and info['CFBundleShortVersionString']=='1.4.3'): raise SystemExit('Unsupported MNG build')
dest=out/'联动启动.app/Contents'
bin=dest/'MacOS/TOTK2'
bin.parent.mkdir(parents=True,exist_ok=True)
res=dest/'Resources'
res.mkdir(exist_ok=True)
info={k:v for k,v in info.items() if not k.startswith('MNG')}
info.update(CFBundleIdentifier='org.totkmap.macos.game',CFBundleName='王国之泪联动',CFBundleDisplayName='王国之泪联动',MapBaseCommit=commit,MapGamePath=str(game),CFBundleIconFile='Map')
(dest/'Info.plist').write_bytes(plistlib.dumps(info))
if (out/'Map.icns').exists():shutil.copy(out/'Map.icns',res)
args=shlex.split((src.parent/'logs/runtime.log').read_text().splitlines()[-1])
if not (args[:2]==['xcrun','clang'] and args[-2:]==['-o','build/totk-native-tk2']): raise SystemExit('Unexpected compiler command')
args[-1]=str(bin)
args.extend(['-Iruntime','-Iapp','-I'+str(here/'Bridge')])
patches=[
('runtime/world_survey.c',None,'\n#include "map_sender.h"\n'),
('runtime/game_patches_ns2.c','    tk2_patches(m);','    tk2_patches(m);\n    extern void map_start(uintptr_t); if (!strcmp(m->name,"main")) map_start((uintptr_t)m->base);'),
('app/launcher.m','[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"totk"]','[[NSBundle.mainBundle objectForInfoDictionaryKey:@"MapGamePath"] stringByAppendingPathComponent:@"Contents/Resources/totk"]')]
if commit == 'b507ed2':
    from dragon_rails import generate
    generate()
    args.append('-DMAP_DRAGONS=1')
    patches.append(('runtime/services.c',None,'\n#include "dragons.h"\n'))
for name,old,new in patches:
    s=(src/name).read_text()
    if old and s.count(old)!=1: raise SystemExit(f"Unsupported source: {name}")
    tmp=out/Path(name).name
    tmp.write_text(s.replace(old,new) if old else s+new)
    args[args.index(name)]=str(tmp)
sp.run(args,cwd=src,env=dict(os.environ,CLANG_MODULE_CACHE_PATH=str(out/'modules'),MACOSX_DEPLOYMENT_TARGET='26.0'),check=True)
sp.run(['codesign','--force','--sign','-',dest.parent],check=True)
