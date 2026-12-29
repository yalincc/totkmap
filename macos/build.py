from pathlib import Path
import plistlib, shutil, subprocess, sys, os
base=Path(__file__).resolve().parent
os.chdir(base)
app=base/'out/王国地图.app'
out=base/'out'
out.mkdir(exist_ok=True)
stage=out/'stage.app'
if stage.exists(): shutil.rmtree(stage)
mac=stage/'Contents/MacOS'
res=stage/'Contents/Resources'
for d in (mac,res): d.mkdir(parents=True,exist_ok=True)
run=subprocess.check_call
run(['swiftc','-swift-version','5','-O','-module-cache-path',str(out/'modules'),'Sources/main.swift','-o',mac/'KingdomMap'])
if not (res/'Map').exists():
    shutil.copytree('../app',res/'Map',ignore=shutil.ignore_patterns('.DS_Store','update','sw.js'))
for rel in ['index.html','js/live.js','js/app.js','js/hud-sync.js','js/dragon-layer.js']:
    s=Path('../app',rel).read_text()
    if rel=='js/dragon-layer.js':
        # Drop expired markers even when freshness elapsed between two polls.
        old='if (wasLive && !isLiveFresh()) render();'
        assert s.count(old)==2
        s=s.replace(old,"if (liveData && !isLiveFresh()) { liveData=null; if (activeCard?.mode==='live') closeCard(); render(); }")
        s=s.replace('LIVE_STALE_MS = 8000','LIVE_STALE_MS = 3000')
        s=s.replace("龙的轨迹 · ' + esc", "' + (isLive ? '实时定位' : '静态轨迹') + ' · ' + esc")
    if rel=='index.html':
        s=s.replace("if ('serviceWorker' in navigator)",'if (false)').replace('</body>','<script src="desktop.js"></script></body>')
    s=s.replace("'http://127.0.0.1:8766'","location.origin").replace("'http://127.0.0.1:8766/progress?", "'/progress?")
    if rel=='js/live.js':
        s=s.replace("        lsSet(LS_FOLLOW, '1');","        if (!_sp.has('hud')) lsSet(LS_FOLLOW, '1');",1) if s.count("        lsSet(LS_FOLLOW, '1');")==1 else s.replace("follow = true;\n        lsSet(LS_FOLLOW, '1');","follow = true;\n        if (!_sp.has('hud')) lsSet(LS_FOLLOW, '1');")
    if rel == 'js/live.js':
        # Plug into the existing position poll and save decoder, without a second timer.
        for old,new in [
            ("if (p && typeof p.progressGen", "window.syncCompletion?.(p);\n    if (p && typeof p.progressGen"),
            ("_app.applyAutoSave(parsed, window.TOTKSaveParser.collect(parsed), o.slot);",
             "const counts = window.TOTKSaveParser.collect(parsed);\n"
             "              _app.applyAutoSave(parsed, counts, o.slot);\n"
             "              window.cacheCompletion?.(p.progressGen, parsed, counts);"),
            ("var target = null;", "var target = null, remoteRev = -1;"),
            ("if (!target || Math.abs(target.x", "if (remoteRev !== p.targetRev || !target || Math.abs(target.x"),
            ("target = p.target;", "target = p.target; remoteRev = p.targetRev;"),
            ("body: JSON.stringify(body)\n    }).catch(function () {});",
             "body: JSON.stringify(body)\n    }).then(r => { if (!r.ok) throw Error(); }).catch(() => toast('目标同步失败，请检查共享连接'));"),
        ]:
            if s.count(old)!=1: raise RuntimeError('Unexpected live.js: '+old)
            s=s.replace(old,new)
    (res/'Map'/rel).write_text(s)
shutil.copyfile('Sources/desktop.js',res/'Map/desktop.js')
shutil.copyfile('Sources/service.py',res/'service.py')
info=dict(CFBundleExecutable='KingdomMap',CFBundleName='王国地图',CFBundleDisplayName='王国地图',CFBundlePackageType='APPL',CFBundleIdentifier='org.totkmap.macos',CFBundleShortVersionString='0.1.0',CFBundleVersion='1',CFBundleDevelopmentRegion='zh_CN',CFBundleLocalizations=['zh_CN','en'],NSHighResolutionCapable=True,LSMinimumSystemVersion='14.0',NSLocalNetworkUsageDescription='启用手机镜像后，允许同一局域网的设备浏览地图和位置。',NSAppTransportSecurity=dict(NSAllowsLocalNetworking=True))
if Path('out/Map.icns').exists():
    shutil.copyfile('out/Map.icns',res/'Map.icns')
    info['CFBundleIconFile']='Map.icns'
(stage/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
run(['codesign','--force','--sign','-',stage])
run(['codesign','--verify','--strict',stage])
if app.exists():
    assert plistlib.loads((app/'Contents/Info.plist').read_bytes())['CFBundleIdentifier']==info['CFBundleIdentifier']
    prev=out/'previous'
    if prev.exists():shutil.rmtree(prev)
    app.rename(prev)
stage.rename(app)
print(app)
