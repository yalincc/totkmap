/* ============================================================
 * 龙轨迹图层（TOTKMAP V2.0 · 独立模块）
 * ------------------------------------------------------------
 * - 完全独立于 app.js：仅依赖 window.TOTK.map / window.TOTK.state（app.js 已暴露）
 * - 不修改 app.js 任何逻辑：分类项只是"开关"，绘制全在本模块内
 * - 入口：侧栏「位置」大组末尾的「龙的轨迹」小分类（catalogs.js id 229/230/231）
 *   点它 → app.js 写入 state.selected[catId] → 本模块监听到变化后绘制
 * - 数据：window.TOTK_DRAGON_PATHS_ROM（ROM 官方轨道，Banc/MainField/DeepHole/
 *   Set_DragonRail_Static.bcett）—— 精确贝塞尔曲线 + 真实飞行高度 Y
 * - 图层联动：
 *     天空层(20) 只画白龙
 *     地上层(18) 三元素龙：地表段实线 + 地下段虚线（淡显）
 *     地下层(19) 三元素龙：地下段实线 + 地表段虚线（淡显）
 * - 方向：沿线按弧长间隔放箭头，指示龙的飞行方向（代替圆点起点）
 * ============================================================ */
(function () {
  'use strict';

  var ROM = window.TOTK_DRAGON_PATHS_ROM || { items: [], depthThreshold: -80 };
  var ITEMS = ROM.items || [];
  /* 兼容旧接口名 */
  window.TOTK_DRAGON_PATHS = ROM;

  /* 分类 catId：与 catalogs.js 里插入的「龙的轨迹」一致 */
  var CAT_ID = { 18: 229, 19: 230, 20: 231 };
  /* 方向箭头间距（游戏单位，米）。
     420m 太密（白龙一圈 79 个箭头，全图糊成一片）；
     900m 时白龙 33 个、元素龙 9~17 个 —— 全图一眼看清走向，
     放大到 z6 单看某一段也有 2~3 个箭头指示方向。 */
  var ARROW_GAP = 900;

  var map = null;
  var group = null;
  var liveGroup = null;
  var liveMarkers = {};     // id -> L.marker
  var liveData = null;      // { byId: { farosh: {...}, ... }, ts: number }
  var liveTimer = null;
  var liveFailCount = 0;
  var liveInFlight = false;
  var curLayer = 18;
  var ready = false;

  var DRAGON_API = (location.pathname.indexOf('/botw/') === 0)
    ? location.origin : 'http://127.0.0.1:8766';
  var LIVE_POLL_OK_MS = 1000;
  var LIVE_POLL_BACKOFF_MS = 5000;
  var LIVE_STALE_MS = 8000;

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function currentLayer() {
    if (window.TOTK && window.TOTK.state && window.TOTK.state.layer != null) return window.TOTK.state.layer;
    var active = document.querySelector('#layerSwitch button.active');
    return active ? Number(active.getAttribute('data-layer')) : 18;
  }
  function isOn() {
    var s = window.TOTK && window.TOTK.state;
    if (!s || !s.selected) return false;
    var id = CAT_ID[curLayer];
    return !!(id && s.selected[id]);
  }
  /* 白龙线浅色，配深色描边才看得清 */
  function strokeFor(base) {
    return base === '#e8e6f0' ? 'rgba(40,44,58,0.85)' : 'rgba(20,22,28,0.7)';
  }

  /* ---------- 样式 ---------- */
  /* tooltip 直接复用 app.css 的 .mk-label（与神庙/鸟望台等图标完全一致的横向标签），
     这里只补一点龙专属信息需要的样式。 */
  var CSS = '' +
    '.dlg-arrow{pointer-events:none;}' +
    '.dlg-tip{font-variant-numeric:tabular-nums;}' +
    '.dlg-head-wrap{background:none;border:none;}' +
    '.dlg-head-marker{display:flex;align-items:center;justify-content:center;border-radius:50%;filter:drop-shadow(0 2px 5px rgba(0,0,0,0.7));transition:transform .15s ease,opacity .2s ease;cursor:pointer;pointer-events:auto;}' +
    '.dlg-head-marker:hover{transform:scale(1.25);z-index:900;}' +
    '.dlg-head-marker.dlg-live{filter:drop-shadow(0 0 6px rgba(255,255,255,0.65)) drop-shadow(0 2px 5px rgba(0,0,0,0.75));}' +
    '.dlg-head-marker.dlg-other-layer{opacity:0.42;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.6));}' +
    '.dlg-head-marker img{width:100%;height:100%;object-fit:contain;pointer-events:auto;}' +
    '.dlg-popup{position:fixed;z-index:2000;width:300px;max-width:calc(100vw - 24px);background:rgba(20,22,26,.97);color:#e8ecf1;border:1px solid rgba(255,255,255,.13);border-radius:12px;box-shadow:0 10px 34px rgba(0,0,0,.55);padding:14px 16px;font-size:13px;transform:translate(-50%,-100%);margin-top:-22px;pointer-events:auto;box-sizing:border-box;}' +
    '.dlg-popup::after{content:"";position:absolute;left:50%;bottom:-6px;width:10px;height:10px;background:rgba(20,22,26,.97);border-right:1px solid rgba(255,255,255,.13);border-bottom:1px solid rgba(255,255,255,.13);transform:translateX(-50%) rotate(45deg);}' +
    '.dlg-popup.below{transform:translate(-50%,0);margin-top:22px;}' +
    '.dlg-popup.below::after{bottom:auto;top:-6px;border-right:none;border-bottom:none;border-left:1px solid rgba(255,255,255,.13);border-top:1px solid rgba(255,255,255,.13);}' +
    '.dlg-popup.dragged{transform:none;margin-top:0;}' +
    '.dlg-popup.dragged::after{display:none;}' +
    '.dlg-card-head{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;cursor:move;touch-action:none;user-select:none;-webkit-user-select:none;}' +
    '.dlg-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:20px;font-size:12px;background:rgba(234,194,126,.10);color:#eac27e;border:1px solid rgba(234,194,126,.35);}' +
    '.dlg-chip-dot{width:6px;height:6px;border-radius:50%;display:inline-block;}' +
    '.dlg-chip-dot.surface{background:#6ee7b7;}' +
    '.dlg-chip-dot.depths{background:#d8b4fe;}' +
    '.dlg-chip-dot.sky{background:#7dd3fc;}' +
    '.dlg-head-right{display:flex;align-items:center;gap:4px;margin-left:auto;}' +
    '.dlg-nav-btn{width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:6px;color:#cfd6df;font-size:15px;line-height:1;cursor:pointer;padding:0;transition:background .15s,color .15s;}' +
    '.dlg-nav-btn:hover{background:rgba(234,194,126,.18);border-color:rgba(234,194,126,.45);color:#eac27e;}' +
    '.dlg-card-close{background:none;border:none;color:#8a93a0;font-size:20px;line-height:1;cursor:pointer;padding:0 0 0 4px;flex:0 0 auto;}' +
    '.dlg-card-close:hover{color:#fff;}' +
    '.dlg-name-row{display:flex;align-items:center;gap:8px;margin-bottom:10px;}' +
    '.dlg-name-row img{width:30px;height:30px;object-fit:contain;flex:0 0 auto;}' +
    '.dlg-card-name{font-size:18px;font-weight:700;color:#f2f5f9;flex:1;min-width:0;}' +
    '.dlg-card-copy{flex:0 0 auto;padding:2px 9px;background:transparent;border:1px solid rgba(96,168,128,.55);border-radius:4px;color:#8fc9a8;font-size:12px;line-height:18px;cursor:pointer;transition:background .15s,color .15s;}' +
    '.dlg-card-copy:hover{background:rgba(96,168,128,.16);color:#c8e8d6;}' +
    '.dlg-card-copy.done{border-color:#eac27e;color:#eac27e;background:rgba(234,194,126,.12);}' +
    '.dlg-card-copy:disabled{opacity:.38;cursor:not-allowed;}' +
    '.dlg-row{display:flex;align-items:flex-start;gap:8px;margin:7px 0;font-size:13px;line-height:1.55;}' +
    '.dlg-row-label{color:#8a93a0;flex:0 0 34px;font-weight:500;}' +
    '.dlg-row-body{flex:1;min-width:0;color:#e8ecf1;}' +
    '.dlg-coord-inline{display:flex;align-items:center;flex-wrap:nowrap;gap:5px;font-variant-numeric:tabular-nums;}' +
    '.dlg-coord-val{color:#f2f5f9;font-size:12px;font-weight:500;white-space:nowrap;}' +
    '.dlg-drop-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:13px;line-height:1.6;}' +
    '.dlg-drop-k{color:#e8ecf1;font-weight:500;flex:0 0 auto;}' +
    '.dlg-drop-v{color:#aeb6c2;text-align:right;font-size:12.5px;}' +
    '.dlg-drop-note{margin-top:4px;font-size:12px;line-height:1.45;color:#8a93a0;}' +
    '.dlg-tip-val{color:#eac27e;font-size:13px;line-height:1.55;}';
  function injectCSS() {
    if (document.getElementById('dragon-layer-css')) return;
    var st = document.createElement('style');
    st.id = 'dragon-layer-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /* ---------- 方向箭头 ---------- */
  /* ang = 顺时针旋转角（屏幕坐标：x 向东为正，y 向南为正；箭头默认朝北） */
  function arrowIcon(color, ang) {
    return L.divIcon({
      className: 'dlg-arrow',
      html: '<svg width="20" height="20" viewBox="0 0 14 14" style="transform:rotate(' + ang + 'deg)">' +
        '<path d="M7 0.5 L12 13 L7 10 L2 13 Z" fill="' + color + '" ' +
        'stroke="rgba(0,0,0,.8)" stroke-width="1.4" stroke-linejoin="round"/></svg>',
      iconSize: [20, 20],
      iconAnchor: [10, 10]
    });
  }

  /* 沿线按弧长每 ARROW_GAP 放一个箭头。pts 为 [x,y] 平面坐标 */
  function addArrows(g, d, pts, color) {
    if (!pts || pts.length < 2) return;
    var acc = ARROW_GAP * 0.4;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var dist = Math.sqrt(dx * dx + dy * dy);
      acc += dist;
      if (acc < ARROW_GAP) continue;
      acc = 0;
      /* latlng = (Z, X)；dx 是东西向、dy 是南北向 */
      var ang = Math.atan2(dx, -dy) * 180 / Math.PI;
      L.marker([b[1], b[0]], {
        icon: arrowIcon(color, ang),
        interactive: false,
        keyboard: false
      }).addTo(g);
    }
  }

  /* ---------- 龙头像标记 ---------- */
  function dragonIconFile(d) {
    return d.icon || (d.id === 'light' || d.name === '白龙' ? 'dragon_light.png'
      : d.id === 'dinraal' || d.name === '奥尔龙' ? 'dragon_fire.png'
        : d.id === 'naydra' || d.name === '聂尔龙' ? 'dragon_ice.png'
          : 'dragon_electric.png');
  }

  function dragonHeadIcon(d, extraClass) {
    var iconFile = dragonIconFile(d);
    var sz = extraClass && extraClass.indexOf('dlg-live') >= 0 ? 32 : 28;
    var cls = 'dlg-head-marker' + (extraClass ? ' ' + extraClass : '');
    return L.divIcon({
      className: 'dlg-head-wrap',
      html: '<div class="' + cls + '" style="width:' + sz + 'px;height:' + sz + 'px;" title="' + esc(d.name) + '">' +
            '<img src="assets/icons/' + iconFile + '" width="' + sz + '" height="' + sz + '" alt="' + esc(d.name) + '">' +
            '</div>',
      iconSize: [sz, sz],
      iconAnchor: [sz / 2, sz / 2]
    });
  }

  function zoneLabel(zone) {
    if (zone === 'depths') return '地底';
    if (zone === 'sky') return '天空';
    return '地表';
  }

  function zoneLayerId(zone) {
    if (zone === 'depths') return 19;
    if (zone === 'sky') return 20;
    return 18;
  }

  function isLiveFresh() {
    return !!(liveData && liveData.byId && (Date.now() - liveData.ts < LIVE_STALE_MS));
  }

  function liveTooltipText(d, live) {
    var nm = window.I18N ? (window.I18N.nameOf(d.name) || d.name) : d.name;
    var h = Math.round(live.z);
    var hTxt = (h >= 0 ? '+' : '') + h + 'm';
    return nm + ' · ' + hTxt + ' · ' + zoneLabel(live.zone);
  }

  /* 游戏右下角小地图 HUD 坐标：X 东正、Y 北正(=-live.y)、Z 高度正(=live.z) */
  function toGameHudCoords(live) {
    return {
      x: Math.round(live.x),
      y: Math.round(-live.y),
      z: Math.round(live.z)
    };
  }

  /* ---------- 自定义轻量坐标卡片（不依赖 Leaflet Popup 插件） ---------- */
  var cardEl = null;
  var activeCard = null; // { mode: 'live'|'static', dragon: d, latlng: [y,x], alt: number, zone: string }
  var cardDragged = false;
  var dragState = null;

  function closeCard() {
    if (cardEl && cardEl.parentNode) cardEl.parentNode.removeChild(cardEl);
    cardEl = null;
    activeCard = null;
    cardDragged = false;
    dragState = null;
  }

  function positionCard() {
    if (!cardEl || !activeCard || cardDragged || !map || !map.latLngToContainerPoint || !map.getContainer) return;
    var pt = map.latLngToContainerPoint(activeCard.latlng);
    var rect = map.getContainer().getBoundingClientRect();
    var x = rect.left + pt.x;
    var y = rect.top + pt.y;
    var w = cardEl.offsetWidth || 300;
    var h = cardEl.offsetHeight || 280;
    var minX = w / 2 + 12;
    var maxX = window.innerWidth - w / 2 - 12;
    if (x < minX) x = minX;
    if (maxX > minX && x > maxX) x = maxX;
    /* 靠近视口顶部时自动翻到头像下方，防止上半截被裁切 */
    if (y - h - 28 < 8) {
      cardEl.classList.add('below');
    } else {
      cardEl.classList.remove('below');
    }
    cardEl.style.left = Math.round(x) + 'px';
    cardEl.style.top = Math.round(y) + 'px';
  }

  function bindCardDrag(headEl) {
    if (!headEl || !cardEl) return;
    headEl.addEventListener('pointerdown', function (ev) {
      if (ev.button != null && ev.button !== 0) return;
      if (ev.target && ev.target.closest && ev.target.closest('button')) return;
      ev.stopPropagation();
      var r = cardEl.getBoundingClientRect();
      cardDragged = true;
      cardEl.classList.remove('below');
      cardEl.classList.add('dragged');
      cardEl.style.left = Math.round(r.left) + 'px';
      cardEl.style.top = Math.round(r.top) + 'px';
      dragState = {
        sx: ev.clientX,
        sy: ev.clientY,
        ol: r.left,
        ot: r.top,
        w: r.width,
        h: r.height
      };
      if (headEl.setPointerCapture) {
        try { headEl.setPointerCapture(ev.pointerId); } catch (err) {}
      }
    });
    headEl.addEventListener('pointermove', function (ev) {
      if (!dragState || !cardEl) return;
      ev.preventDefault();
      var nx = dragState.ol + (ev.clientX - dragState.sx);
      var ny = dragState.ot + (ev.clientY - dragState.sy);
      var maxL = Math.max(8, window.innerWidth - dragState.w - 8);
      var maxT = Math.max(8, window.innerHeight - dragState.h - 8);
      if (nx < 8) nx = 8;
      if (nx > maxL) nx = maxL;
      if (ny < 8) ny = 8;
      if (ny > maxT) ny = maxT;
      cardEl.style.left = Math.round(nx) + 'px';
      cardEl.style.top = Math.round(ny) + 'px';
    });
    var endDrag = function () { dragState = null; };
    headEl.addEventListener('pointerup', endDrag);
    headEl.addEventListener('pointercancel', endDrag);
  }

  /* ---------- 龙掉落物与提示指南（对齐 app/data/mat-names.js 官方译名） ---------- */
  var DRAGON_GUIDE = {
    dinraal: '需耐火LV2，建议穿耐火套装或者喝耐火药',
    naydra: '需耐寒LV2，建议穿防寒套装或者喝暖暖药',
    farosh: '需防电/耐电，建议穿橡胶套装、雷鸣头盔或者喝麻痹防护药',
    light: '拔大师之剑需2圈精力，建议带精力药'
  };

  var DRAGON_DROPS = [
    ['犄角', '头部龙角'],
    ['牙齿碎片', '嘴部 / 獠牙'],
    ['爪子', '四肢龙爪'],
    ['鳞片', '身体任意部位'],
    ['龙岩石', '背部脊刺缝隙']
  ];

  function switchLayerTo(targetLayer) {
    if (curLayer === targetLayer) return;
    var btn = document.querySelector('#layerSwitch button[data-layer="' + targetLayer + '"]');
    if (btn) btn.click();
  }

  function jumpToDragon(d, ll, zone) {
    if (!map) return;
    var targetLayer = zoneLayerId(zone);
    if (curLayer !== targetLayer) switchLayerTo(targetLayer);
    if (map.flyTo) {
      map.flyTo(ll, Math.max(map.getZoom ? map.getZoom() : 4, 4), { duration: 0.45 });
    } else if (map.setView) {
      map.setView(ll, Math.max(map.getZoom ? map.getZoom() : 4, 4));
    }
    setTimeout(positionCard, 480);
  }

  function stepDragon(delta) {
    if (!activeCard || !ITEMS.length) return;
    var idx = -1;
    for (var i = 0; i < ITEMS.length; i++) {
      if (ITEMS[i].id === activeCard.dragon.id) { idx = i; break; }
    }
    var nextIdx = (idx + delta + ITEMS.length) % ITEMS.length;
    var nd = ITEMS[nextIdx];
    var live = (isLiveFresh() && liveData && liveData.byId) ? liveData.byId[nd.id] : null;
    if (live) {
      var ll = [live.y, live.x];
      openCard('live', nd, ll, live.z, live.zone);
      jumpToDragon(nd, ll, live.zone);
    } else {
      var pts = nd.layer === 20 ? nd.segments : ((nd.groundSegs && nd.groundSegs[0]) || nd.segments || []);
      var p = pts && pts[0];
      if (!p) return;
      var alt = (nd.altitude && nd.altitude[0] != null) ? Math.round(nd.altitude[0]) : 0;
      var zone = nd.layer === 20 ? 'sky' : (alt < -80 ? 'depths' : 'surface');
      var ll2 = [p[1], p[0]];
      openCard('static', nd, ll2, alt, zone);
      jumpToDragon(nd, ll2, zone);
    }
  }

  function renderCardContent() {
    if (!cardEl || !activeCard) return;
    var d = activeCard.dragon;
    var nm = window.I18N ? (window.I18N.nameOf(d.name) || d.name) : d.name;
    var iconFile = dragonIconFile(d);
    var isLive = activeCard.mode === 'live';
    var c = isLive ? toGameHudCoords({ x: activeCard.latlng[1], y: activeCard.latlng[0], z: activeCard.alt }) : null;
    var zCls = activeCard.zone === 'depths' ? 'depths' : (activeCard.zone === 'sky' ? 'sky' : 'surface');
    var altLabel = window.I18N ? window.I18N.t('card.altitude', '高度') : '高度';
    var coordText = c ? ('X ' + c.x + ' · Y ' + c.y + ' · ' + altLabel + ' ' + c.z) : ('X - · Y - · ' + altLabel + ' -');
    var copyVal = c ? (c.x + ', ' + c.y + ', ' + c.z) : '';
    var tipText = DRAGON_GUIDE[d.id] || DRAGON_GUIDE.light;

    var dropsHtml = DRAGON_DROPS.map(function (row) {
      return '<div class="dlg-drop-row"><span class="dlg-drop-k">' + esc(nm + '的' + row[0]) + '</span><span class="dlg-drop-v">' + esc(row[1]) + '</span></div>';
    }).join('');

    cardEl.innerHTML =
      '<div class="dlg-card-head">' +
        '<span class="dlg-chip"><span class="dlg-chip-dot ' + zCls + '"></span>龙的轨迹 · ' + esc(zoneLabel(activeCard.zone)) + '</span>' +
        '<div class="dlg-head-right">' +
          '<button type="button" class="dlg-nav-btn" data-step="-1" title="上一条龙" aria-label="上一条龙">&#8249;</button>' +
          '<button type="button" class="dlg-nav-btn" data-step="1" title="下一条龙" aria-label="下一条龙">&#8250;</button>' +
          '<button type="button" class="dlg-card-close" aria-label="关闭">&times;</button>' +
        '</div>' +
      '</div>' +
      '<div class="dlg-name-row">' +
        '<img src="assets/icons/' + iconFile + '" alt="' + esc(nm) + '">' +
        '<span class="dlg-card-name">' + esc(nm) + '</span>' +
        '<button type="button" class="dlg-card-copy" data-copy="' + esc(copyVal) + '"' + (copyVal ? '' : ' disabled') + '>复制坐标</button>' +
      '</div>' +
      '<div class="dlg-row">' +
        '<span class="dlg-row-label">坐标</span>' +
        '<div class="dlg-row-body dlg-coord-inline">' +
          '<span class="dlg-coord-val">' + esc(coordText) + '</span>' +
          '<button type="button" class="ec-locate dlg-locate-btn" title="回到该点在地图上的位置" aria-label="定位到地图">' +
            '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">' +
              '<path d="M8 1.6c-2.5 0-4.5 2-4.5 4.5 0 3.4 4.5 8.3 4.5 8.3s4.5-4.9 4.5-8.3c0-2.5-2-4.5-4.5-4.5z" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
              '<circle cx="8" cy="6" r="1.7" fill="currentColor"/>' +
            '</svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="dlg-row">' +
        '<span class="dlg-row-label">材料</span>' +
        '<div class="dlg-row-body">' +
          dropsHtml +
          '<div class="dlg-drop-note">现实时间10分钟刷新，读档不刷新。</div>' +
        '</div>' +
      '</div>' +
      '<div class="dlg-row">' +
        '<span class="dlg-row-label">提示</span>' +
        '<div class="dlg-row-body dlg-tip-val">' + esc(tipText) + '</div>' +
      '</div>';

    var closeBtn = cardEl.querySelector('.dlg-card-close');
    if (closeBtn) closeBtn.addEventListener('click', function (ev) { ev.stopPropagation(); closeCard(); });
    var prevBtn = cardEl.querySelector('[data-step="-1"]');
    if (prevBtn) prevBtn.addEventListener('click', function (ev) { ev.stopPropagation(); stepDragon(-1); });
    var nextBtn = cardEl.querySelector('[data-step="1"]');
    if (nextBtn) nextBtn.addEventListener('click', function (ev) { ev.stopPropagation(); stepDragon(1); });
    var locBtn = cardEl.querySelector('.dlg-locate-btn');
    if (locBtn) locBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      jumpToDragon(activeCard.dragon, activeCard.latlng, activeCard.zone);
    });
    bindCardDrag(cardEl.querySelector('.dlg-card-head'));
    positionCard();
  }

  function openCard(mode, d, latlng, alt, zone) {
    var sameDragon = activeCard && activeCard.dragon && activeCard.dragon.id === d.id;
    activeCard = { mode: mode, dragon: d, latlng: latlng, alt: alt, zone: zone };
    if (!sameDragon) {
      cardDragged = false;
      dragState = null;
    }
    if (!cardEl) {
      cardEl = document.createElement('div');
      cardEl.className = 'dlg-popup';
      cardEl.addEventListener('click', function (ev) { ev.stopPropagation(); });
      document.body.appendChild(cardEl);
    } else if (!sameDragon) {
      cardEl.classList.remove('dragged');
    }
    renderCardContent();
  }

  function refreshActiveLiveCard() {
    if (!activeCard || activeCard.mode !== 'live' || !liveData || !liveData.byId) return;
    var live = liveData.byId[activeCard.dragon.id];
    if (!live) return;
    activeCard.latlng = [live.y, live.x];
    activeCard.alt = live.z;
    activeCard.zone = live.zone;
    renderCardContent();
  }

  function onCopyClick(e) {
    var btn = e.target && e.target.closest && e.target.closest('.dlg-card-copy');
    if (!btn) return;
    e.stopPropagation();
    var txt = btn.getAttribute('data-copy') || '';
    if (!txt) return;
    var done = function () {
      var old = btn.textContent;
      btn.textContent = '已复制';
      btn.classList.add('done');
      setTimeout(function () { btn.textContent = old; btn.classList.remove('done'); }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done).catch(function () { done(); });
    } else {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (err) {}
      document.body.removeChild(ta);
      done();
    }
  }

  function clearLiveMarkers() {
    if (liveGroup && map) { map.removeLayer(liveGroup); }
    liveGroup = null;
    liveMarkers = {};
  }

  function updateLiveMarkers() {
    if (!map || !isOn() || !isLiveFresh()) {
      clearLiveMarkers();
      return;
    }
    if (!liveGroup) {
      liveGroup = L.layerGroup().addTo(map);
    }
    var byId = liveData.byId;
    ITEMS.forEach(function (d) {
      /* 白龙只在天空层显示实时头像；三元素龙在地上/地下层显示（跨层时半透明弱化） */
      var show = (d.layer === 20) ? (curLayer === 20) : (curLayer !== 20);
      var live = byId[d.id];
      var existing = liveMarkers[d.id];
      if (!show || !live) {
        if (existing) { liveGroup.removeLayer(existing); delete liveMarkers[d.id]; }
        return;
      }
      var otherLayer = (zoneLayerId(live.zone) !== curLayer);
      var cls = 'dlg-live' + (otherLayer ? ' dlg-other-layer' : '');
      var tip = liveTooltipText(d, live);
      var ll = [live.y, live.x];
      if (existing) {
        existing.setLatLng(ll);
        existing._dlgLive = live;
        if (existing._dlgCls !== cls) {
          existing.setIcon(dragonHeadIcon(d, cls));
          existing._dlgCls = cls;
        }
        if (existing._dlgTip !== tip && existing.setTooltipContent) {
          existing.setTooltipContent(tip);
          existing._dlgTip = tip;
        }
      } else {
        var mk = L.marker(ll, {
          icon: dragonHeadIcon(d, cls),
          riseOnHover: true,
          zIndexOffset: otherLayer ? 400 : 700
        });
        mk._dlgCls = cls;
        mk._dlgTip = tip;
        mk._dlgLive = live;
        if (mk.bindTooltip) {
          mk.bindTooltip(tip, {
            direction: 'top',
            offset: [0, -16],
            className: 'mk-label dlg-tip'
          });
        }
        if (mk.on) {
          mk.on('click', function (ev) {
            if (ev && ev.originalEvent && ev.originalEvent.stopPropagation) {
              ev.originalEvent.stopPropagation();
            }
            var cur = mk._dlgLive || live;
            openCard('live', d, [cur.y, cur.x], cur.z, cur.zone);
          });
        }
        mk.addTo(liveGroup);
        liveMarkers[d.id] = mk;
      }
    });
    refreshActiveLiveCard();
  }

  function scheduleLivePoll(delayMs) {
    if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    if (!isOn()) return;
    liveTimer = setTimeout(pollLiveDragons, delayMs);
  }

  function pollLiveDragons() {
    liveTimer = null;
    if (!isOn()) return;
    if (liveInFlight) { scheduleLivePoll(LIVE_POLL_OK_MS); return; }
    liveInFlight = true;
    var wasLive = isLiveFresh();
    fetch(DRAGON_API + '/dragons?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (res) {
        liveInFlight = false;
        if (res && res.ok && Array.isArray(res.dragons) && res.dragons.length > 0) {
          var byId = {};
          res.dragons.forEach(function (it) { byId[it.id] = it; });
          liveData = { byId: byId, ts: Date.now() };
          liveFailCount = 0;
          if (!wasLive) {
            render(); /* 从静态头像切换为实时头像 */
          } else {
            updateLiveMarkers();
          }
          scheduleLivePoll(LIVE_POLL_OK_MS);
        } else {
          liveFailCount++;
          if (wasLive && !isLiveFresh()) render();
          scheduleLivePoll(liveFailCount >= 3 ? LIVE_POLL_BACKOFF_MS : LIVE_POLL_OK_MS * 2);
        }
      })
      .catch(function () {
        liveInFlight = false;
        liveFailCount++;
        if (wasLive && !isLiveFresh()) render();
        scheduleLivePoll(liveFailCount >= 2 ? LIVE_POLL_BACKOFF_MS : LIVE_POLL_OK_MS * 2);
      });
  }

  function addDragonHead(g, d, pts) {
    if (!pts || pts.length < 2) return;
    var indices = [];
    if (d.layer === 20) {
      /* 白龙全图 33km 大圈，在三等分点放 3 个头像，全图各区域均能一眼认出 */
      indices = [0, Math.floor(pts.length * 0.35), Math.floor(pts.length * 0.7)];
    } else {
      /* 元素龙在起点（出穴口）和中途各放 1 个头像 */
      indices = [0, Math.floor(pts.length / 2)];
    }
    var icon = dragonHeadIcon(d);
    indices.forEach(function (idx) {
      var p = pts[idx];
      if (!p) return;
      var mk = L.marker([p[1], p[0]], {
        icon: icon,
        riseOnHover: true
      });
      if (mk.bindTooltip) {
        mk.bindTooltip(window.I18N ? (window.I18N.nameOf(d.name) || d.name) : d.name, {
          direction: 'top',
          offset: [0, -14],
          className: 'mk-label dlg-tip'
        });
      }
      if (mk.on) {
        mk.on('click', function (ev) {
          if (ev && ev.originalEvent && ev.originalEvent.stopPropagation) {
            ev.originalEvent.stopPropagation();
          }
          var alt = (d.altitude && d.altitude[idx] != null) ? Math.round(d.altitude[idx]) : (d.altRange ? Math.round(d.altRange[0]) : 0);
          var zone = d.layer === 20 ? 'sky' : (alt < -80 ? 'depths' : 'surface');
          openCard('static', d, [p[1], p[0]], alt, zone);
        });
      }
      mk.addTo(g);
    });
  }

  /* ---------- 折线 ---------- */
  /* segs: [[x,y],...]；opt.dash 非空则虚线（另一层域，用淡色示意） */
  function drawLine(g, d, segs, opt) {
    if (!segs || segs.length < 2) return;
    var ll = segs.map(function (s) { return [s[1], s[0]]; });
    /* 深色底衬：保证浅色线在浅色瓦片上可读 */
    L.polyline(ll, {
      color: strokeFor(d.color),
      weight: opt.weight + 2.4,
      opacity: 0.4,
      dashArray: opt.dash || null,
      lineCap: 'round', lineJoin: 'round', interactive: false
    }).addTo(g);
    var line = L.polyline(ll, {
      color: opt.color || d.color,
      weight: opt.weight,
      opacity: opt.opacity != null ? opt.opacity : 1,
      dashArray: opt.dash || null,
      lineCap: 'round', lineJoin: 'round'
    }).addTo(g);
    /* 与其他地图图标一致：横向短标签，hover 轨迹即显示 */
    line.bindTooltip(window.I18N ? (window.I18N.nameOf(opt.tip || d.name) || (opt.tip || d.name)) : (opt.tip || d.name), {
      sticky: true, direction: 'top', className: 'mk-label dlg-tip'
    });
    return line;
  }

  /* ---------- 渲染 ---------- */
  function render() {
    if (!map) return;
    if (group) { map.removeLayer(group); group = null; }
    if (!isOn()) {
      clearLiveMarkers();
      closeCard();
      if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
      return;
    }

    var g = L.layerGroup();
    var isDepth = curLayer === 19;
    var isSky = curLayer === 20;
    var useLive = isLiveFresh();

    ITEMS.forEach(function (d) {
      /* 白龙只在天空层；三元素龙只在地面层与地下层 */
      if (d.layer === 20) { if (!isSky) return; }
      else { if (isSky) return; }

      var main, ghost;   /* main = 实线（本层域内），ghost = 虚线（另一层） */
      if (isSky) {
        main = [{ segs: d.segments, dash: null, w: 4.2 }];
        ghost = (d.extraRails || []).map(function (e) {
          return { segs: e.segments, dash: e.railName.indexOf('Inter') >= 0 ? '7,6' : '2,8', w: 2.4 };
        });
      } else if (isDepth) {
        main = (d.depthSegs || []).map(function (s) { return { segs: s, dash: null, w: 3.6 }; });
        ghost = (d.groundSegs || []).map(function (s) { return { segs: s, dash: '8,7', w: 2.6 }; });
      } else {
        main = (d.groundSegs || []).map(function (s) { return { segs: s, dash: null, w: 3.8 }; });
        ghost = (d.depthSegs || []).map(function (s) { return { segs: s, dash: '8,7', w: 2.6 }; });
      }

      /* 虚线（另一层域）先画，压在实线下面；用龙的本色但半透明以示"非本层" */
      ghost.forEach(function (s) {
        if (!s.segs || s.segs.length < 2) return;
        drawLine(g, d, s.segs, {
          dash: s.dash, weight: s.w, opacity: 0.42,
          tip: d.name + ' · ' + (isDepth ? '地上段' : '地下段')
        });
      });

      /* 实线（本层域内）+ 方向箭头；未连上实时定位时回退静态龙头像 */
      main.forEach(function (s) {
        if (!s.segs || s.segs.length < 2) return;
        drawLine(g, d, s.segs, { dash: null, weight: s.w, opacity: 1 });
        addArrows(g, d, s.segs, d.color);
        if (!useLive || !(liveData && liveData.byId && liveData.byId[d.id])) {
          addDragonHead(g, d, s.segs);
        }
      });
    });

    g.addTo(map);
    group = g;

    if (useLive) {
      updateLiveMarkers();
    } else {
      clearLiveMarkers();
    }
    if (!liveTimer && !liveInFlight) {
      scheduleLivePoll(50);
    }
  }

  /* ---------- 监听：分类选中状态 ---------- */
  /* app.js 的 switchLayer() 会调 selectDefault() 重置 state.selected，
     所以这里记住"用户是否开启了龙的轨迹"，切层后自动把该层分类项补勾上，
     实现"一个开关"跨层生效（否则每切一层都要重新点）。

     判定"用户意图"不能只看 selected 的边沿 —— 切层重置和用户点击
     产生的都是 true→false，边沿区分不了。
     改为直接监听分类项的 DOM 点击事件（事件捕获阶段，能抢在 app.js 之前）：
       点到「龙的轨迹」→ 明确是用户操作，记录意图，不再自动补勾
       切层导致的重置 → 没有任何点击，按 userOn 补勾。 */
  var userOn = false;
  var lastSig = '';

  function signature() {
    return curLayer + '|' + (isOn() ? '1' : '0');
  }

  function ensureChecked() {
    if (!userOn) return;
    var s = window.TOTK && window.TOTK.state;
    var id = CAT_ID[curLayer];
    if (!s || !id || s.selected[id]) return;
    s.selected[id] = true;
    var el = document.querySelector('#catalogList .cat-item[data-cat="' + id + '"]');
    if (el) el.classList.add('active');
  }

  function tick() {
    if (!ready) return;
    ensureChecked();
    var sig = signature();
    if (sig !== lastSig) { lastSig = sig; render(); }
  }

  /* 用户点了「龙的轨迹」分类项 —— 明确意图，之后不自动补勾 */
  function onUserToggle(e) {
    var el = e.target && e.target.closest && e.target.closest('#catalogList .cat-item');
    if (!el) return;
    var id = Number(el.getAttribute('data-cat'));
    if (!id || CAT_ID[curLayer] !== id) return;
    /* 事件在 app.js 的 handler 之前跑（捕获阶段），此时还没翻转状态，
       所以延后一拍再读，读到的就是点击后的真实状态 */
    setTimeout(function () { userOn = isOn(); tick(); }, 0);
  }

  function observeState() {
    document.addEventListener('click', onUserToggle, true);
    document.addEventListener('click', onCopyClick, false);
    /* app.js 每次切层会重建整个 .cat-item 列表（innerHTML 替换），
       事件委托到 document 上才不会失效。
       状态本身用轮询兜底读取（app.js 改的是普通对象，没有 change 事件）。 */
    setInterval(tick, 120);
  }

  function observeLayer() {
    var sw = document.getElementById('layerSwitch');
    if (!sw) return;
    var obs = new MutationObserver(function () {
      var l = currentLayer();
      if (l !== curLayer) {
        curLayer = l;
        tick();   /* ensureChecked 会按 userOn 自动补勾该层的龙轨迹分类 */
      }
    });
    obs.observe(sw, { attributes: true, subtree: true, attributeFilter: ['class'] });
  }

  /* ---------- 初始化 ---------- */
  function init() {
    map = (window.TOTK && window.TOTK.map) || null;
    if (!map) { setTimeout(init, 300); return; }
    curLayer = currentLayer();
    /* 若上次会话在当前层勾过龙轨迹（app.js 会把 selected 存 localStorage），先记住意图 */
    userOn = isOn();
    lastSig = signature();
    injectCSS();
    if (map.on) {
      map.on('move zoom', positionCard);
      map.on('click', closeCard);
    }
    observeLayer();
    observeState();
    render();
    ready = true;

    window.DragonLayer = {
      render: render,
      isVisible: isOn,
      items: ITEMS
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
