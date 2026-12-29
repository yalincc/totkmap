(() => {
  const hud = new URLSearchParams(location.search).has("hud");
  const send = data => window.webkit?.messageHandlers?.mapStatus?.postMessage(data);
  if (hud) {
    const style = document.createElement("style");
    style.textContent = "body.tk-hud-mode > :not(#map):not(#macInfo) {display:none!important} #map{inset:0!important;width:100vw!important;height:100vh!important} #macInfo{display:block!important;position:fixed;bottom:11px;left:50%;transform:translateX(-50%);background:#102828eb;color:#faf3d4;padding:6px 14px;border-radius:20px;font:600 12px -apple-system;white-space:nowrap;pointer-events:none;z-index:99999}";
    document.head.append(style);
    const badge=document.createElement('div'); badge.id='macInfo'; document.body.append(badge);
    document.body.classList.add("tk-hud-mode");
  }
  const tick = () => {
    if (!window.LIVENAV || !window.TOTK?.map) return;
    const p=LIVENAV.pos(), t=LIVENAV.currentTarget();
    const label = p.located ? ({18:"地面",19:"地下",20:"天空"}[p.layer] || "海拉鲁")
       +"   "+[p.my,-p.mx,p.gz].map(Math.round).join("  ·  ") : "等待游戏定位";
    const target = t && p.located ? "目标  "+Math.round(Math.hypot(p.mx-t.x,p.my-t.y))+" m" : "";
    if (hud) document.getElementById("macInfo").textContent=target||label;
    send({label, layer:TOTK.state.layer, live:p.located, slot:window.macSlot||"", target, canvas:document.querySelectorAll('#map canvas').length});
  };
  window.addEventListener('error', e=>{ if(e.message) send({error:e.message+" "+e.lineno}) });
  document.addEventListener("DOMContentLoaded",()=>{
    const app=window.TOTK_APP;
    if (app?.applyAutoSave) {
      const apply=app.applyAutoSave;
      app.applyAutoSave=function(a,b,c){ const result=apply.call(this,a,b,c);if(a?.ok && b) window.macSlot=c;return result; };
    }
    tick(); setInterval(tick,600);
  });
  document.addEventListener('gesturestart',event=>event.preventDefault());
  let level=0;
  document.addEventListener('gesturestart',()=>{level=window.TOTK?.map.getZoom()||4});
  document.addEventListener('gesturechange',event=>{
    if(!window.TOTK || !event.scale) return;
    event.preventDefault();
    const m=TOTK.map; m.setView(m.getCenter(), level+Math.log2(event.scale));
  });
})();

// Keep the binary save on loopback. Only send completion data to paired browsers.
(() => {
  let cached, applied, busy = false, retryAt = 0;
  const hud = new URLSearchParams(location.search).has("hud");
  window.cacheCompletion = (gen, parsed, counts) => {
    if (hud) return;
    cached = {
      gen, counts,
      doneIds: Object.keys(TOTK.state.saveDone || {}),
      questDone: TOTKSaveParser.questDone(parsed, window.TOTK_TASK_SAVE) || {}
    };
  };
  window.syncCompletion = async p => {
    if (!p || hud || busy || Date.now() < retryAt) return;
    const publish = p.publishProgress && cached && p.progressGen === cached.gen &&
                    p.sharedGen !== cached.gen;
    if (!publish && (p.progressGen || !p.sharedGen || applied === p.sharedGen)) return;
    busy = true;
    try {
      const r = await fetch('/completion', publish ? {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(cached)
      } : {cache:'no-store'});
      if (!r.ok) throw Error('completion unavailable');
      if (!publish) {
        const data = await r.json();
        if (data.gen !== p.sharedGen) return;
        TOTK_APP.applyProgressDone(data.doneIds);
        window.TaskDone?.applySave(data.questDone);
        TOTK_APP.applyCounts(data);
        applied = data.gen;
        window.macSlot = 'mobile';
        TOTK_APP.toast?.('已同步 Mac 存档进度');
      }
    } catch (e) { retryAt = Date.now() + 2000; }
    finally { busy = false; }
  };
})();
