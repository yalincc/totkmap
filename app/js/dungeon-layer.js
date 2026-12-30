/* TOTKmap · 神殿分层蓝图叠层模块（四大神殿：风 / 火 / 水 / 雷）
 * 数据源：app/data/dungeons.js（ROMFS UI/Map/LargeDungeon + Banc/LargeDungeon 原生提取）
 * 交互：方案 C —— 大地图无缝叠层 + 统一尺寸主题矢量图标（预留替换槽）+ 本层宝箱高亮/他层淡显 + 防抖自动切层
 */
(function () {
  'use strict';

  var DUNGEONS = window.TOTK_DUNGEONS || [];
  if (!DUNGEONS.length) return;

  var LS_SAVE = 'totkmap_dgn_terms_save_v1';
  var LS_MANUAL = 'totkmap_dgn_terms_manual_v1';
  var LS_OUTLINE = 'totkmap_dgn_outline_v1';
  var LS_OTHER_MODE = 'totkmap_dgn_other_mode_v1'; // 'dim' | 'hide'

  /* 统一图标尺寸（px），保证与大地图宝箱图标视觉体量一致 */
  var ICON_SIZE_ACTIVE = 28;
  var ICON_SIZE_DIM = 20;

  /* 预留自定义图标替换槽：外部可通过 window.TOTK_DUNGEON_ICON_URLS 覆盖任意键（PNG/WebP/SVG URL） */
  var CUSTOM_ICON_URLS = Object.assign({
    lock_wind: '',
    lock_fire: '',
    lock_water: '',
    lock_thunder: '',
    lock_done: '',
    warp: '',
    main: '',
    boss: ''
  }, window.TOTK_DUNGEON_ICON_URLS || {});

  var imgCache = {};
  var activeDgn = null;
  var activeFloor = null;
  var showOutline = (localStorage.getItem(LS_OUTLINE) !== '0');
  var otherMode = (localStorage.getItem(LS_OTHER_MODE) === 'hide') ? 'hide' : 'dim';
  var saveTermDone = loadJson(LS_SAVE, {});
  var manualTermDone = loadJson(LS_MANUAL, {});

  /* 自动切层防抖与「临时手动查看」状态（对齐 live.js） */
  var manualFloorOverride = false;
  var manualAnchor = null; // { wx, wz, alt, bandFloor }
  var lastAutoBand = null;

  var floorBarEl = null;
  var termCardEl = null;
  var tipEl = null;
  var curTermInfo = null;
  var lastRenderSig = '';
  var attached = false;

  function loadJson(key, fb) {
    try { var r = localStorage.getItem(key); return r ? JSON.parse(r) : fb; } catch (_) { return fb; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }
  function isEn() {
    return !!(window.I18N && window.I18N.getLang && window.I18N.getLang() === 'en');
  }

  function getDungeonByMarker(markerId) {
    var id = Number(markerId);
    for (var i = 0; i < DUNGEONS.length; i++) if (DUNGEONS[i].markerId === id) return DUNGEONS[i];
    return null;
  }
  function getDungeonByKey(key) {
    for (var i = 0; i < DUNGEONS.length; i++) if (DUNGEONS[i].key === key) return DUNGEONS[i];
    return null;
  }
  function isTermDone(flag) { return !!(saveTermDone[flag] || manualTermDone[flag]); }
  function isChestDone(ch) {
    var st = window.TOTK && window.TOTK.state;
    return !!(st && st.done && ch && ch.id && st.done[ch.id]);
  }
  function getFloorObj(d, key) {
    for (var i = 0; i < d.floors.length; i++) if (d.floors[i].key === key) return d.floors[i];
    return d.floors[0];
  }

  function getImage(url, onLoad) {
    if (!url) return null;
    var entry = imgCache[url];
    if (entry) return entry.complete && entry.naturalWidth > 0 ? entry : null;
    var img = new Image();
    img.onload = function () { if (onLoad) onLoad(); };
    img.src = url;
    imgCache[url] = img;
    return null;
  }

  function invalidateMap() {
    var m = window.TOTK && window.TOTK.map;
    if (m && m._invalidateStatic) {
      m._invalidateStatic();
      m._schedDraw();
    }
  }

  /* 供 totk-map-engine.js _renderIcons 调用：
   * - 未进入神殿蓝图时返回 null（大地图全景所有宝箱照常显示）
   * - 在神殿蓝图内：本层返回 'show'，其他层返回 'dim' 或 'hide' */
  function getChestRenderState(m) {
    if (!activeDgn || !m || !m.dungeon) return null;
    if (m.dungeon !== activeDgn.key) return null;
    return (m.floor === activeFloor) ? 'show' : otherMode;
  }

  /* 判定当前地图视野是否落在某座神殿内 */
  function detectActiveDungeon() {
    var totk = window.TOTK;
    if (!totk || !totk.map || !totk.state) return null;
    var map = totk.map;
    var layer = totk.state.layer;
    var zoom = map.getZoom();
    var c = map.getCenter();
    var gx = c.lng, gz = c.lat;
    for (var i = 0; i < DUNGEONS.length; i++) {
      var d = DUNGEONS[i];
      if (d.layer !== layer || zoom < d.minZoom) continue;
      var rad = d.sizeM * 0.85;
      if (Math.abs(gx - d.cx) <= rad && Math.abs(gz - d.cz) <= rad) return d;
    }
    return null;
  }

  /* ---------------- 统一尺寸主题矢量图标绘制 ---------------- */
  function drawCustomOrFallback(ctx, url, x, y, size, drawFallback) {
    var img = url ? getImage(url, invalidateMap) : null;
    if (img) {
      ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
      return;
    }
    drawFallback(ctx, x, y, size);
  }

  function drawLockIcon(ctx, x, y, size, dgnKey, no, done) {
    var r = size / 2;
    var customUrl = done ? CUSTOM_ICON_URLS.lock_done : CUSTOM_ICON_URLS['lock_' + dgnKey];
    drawCustomOrFallback(ctx, customUrl, x, y, size, function (c) {
      c.save();
      // 外圆底盘（统一尺寸，高对比描边）
      c.beginPath();
      c.arc(x, y, r - 1, 0, Math.PI * 2);
      c.fillStyle = done ? '#14532d' : '#0b2235';
      c.fill();
      c.lineWidth = Math.max(1.5, size * 0.085);
      c.strokeStyle = done ? '#4ade80' : '#38bdf8';
      c.stroke();

      c.translate(x, y);
      var s = r * 0.56;
      c.strokeStyle = done ? '#86efac' : '#e0f2fe';
      c.fillStyle = done ? '#86efac' : '#38bdf8';
      c.lineCap = 'round';
      c.lineJoin = 'round';
      if (done) {
        c.lineWidth = Math.max(1.8, size * 0.095);
        c.beginPath();
        c.moveTo(-s * 0.72, 0);
        c.lineTo(-s * 0.15, s * 0.58);
        c.lineTo(s * 0.78, -s * 0.55);
        c.stroke();
      } else if (dgnKey === 'wind') {
        // 扇叶风车剪影
        for (var i = 0; i < 4; i++) {
          c.save();
          c.rotate(i * Math.PI / 2);
          c.beginPath();
          c.moveTo(0, 0);
          c.quadraticCurveTo(s * 0.45, -s * 0.25, s * 0.15, -s * 0.85);
          c.quadraticCurveTo(-s * 0.2, -s * 0.55, 0, 0);
          c.fill();
          c.restore();
        }
        c.beginPath(); c.arc(0, 0, s * 0.18, 0, Math.PI * 2); c.fillStyle = '#0b2235'; c.fill();
      } else if (dgnKey === 'fire') {
        // 铜锣剪影
        c.lineWidth = Math.max(1.5, size * 0.075);
        c.beginPath(); c.arc(0, 0, s * 0.78, 0, Math.PI * 2); c.stroke();
        c.beginPath(); c.arc(0, 0, s * 0.36, 0, Math.PI * 2); c.fill();
      } else if (dgnKey === 'water') {
        // 十字水阀剪影
        c.lineWidth = Math.max(1.5, size * 0.075);
        c.beginPath(); c.arc(0, 0, s * 0.68, 0, Math.PI * 2); c.stroke();
        c.beginPath();
        c.moveTo(-s * 0.85, 0); c.lineTo(s * 0.85, 0);
        c.moveTo(0, -s * 0.85); c.lineTo(0, s * 0.85);
        c.stroke();
      } else {
        // 雷之蓄电池（闪电）
        c.beginPath();
        c.moveTo(s * 0.15, -s * 0.9);
        c.lineTo(-s * 0.55, s * 0.1);
        c.lineTo(-s * 0.05, s * 0.1);
        c.lineTo(-s * 0.2, s * 0.9);
        c.lineTo(s * 0.55, -s * 0.1);
        c.lineTo(s * 0.05, -s * 0.1);
        c.closePath();
        c.fill();
      }
      c.restore();

      // 右下角统一编号角标（仅未完成且为大尺寸时绘制）
      if (!done && no != null && size >= 22) {
        var bx = x + r * 0.68, by = y + r * 0.64, br = 6.2;
        c.save();
        c.beginPath(); c.arc(bx, by, br, 0, Math.PI * 2);
        c.fillStyle = '#0d0f12'; c.fill();
        c.lineWidth = 1.2; c.strokeStyle = '#38bdf8'; c.stroke();
        c.fillStyle = '#e0f2fe';
        c.font = 'bold 8px system-ui, sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(String(no), bx, by + 0.4);
        c.restore();
      }
    });
  }

  function drawWarpIcon(ctx, x, y, size) {
    var r = size / 2;
    drawCustomOrFallback(ctx, CUSTOM_ICON_URLS.warp, x, y, size, function (c) {
      c.save();
      c.beginPath(); c.arc(x, y, r - 1, 0, Math.PI * 2);
      c.fillStyle = '#082529'; c.fill();
      c.lineWidth = 1.8; c.strokeStyle = '#2dd4bf'; c.stroke();
      c.beginPath(); c.arc(x, y, r * 0.52, 0, Math.PI * 2);
      c.lineWidth = 1.6; c.strokeStyle = '#99f6e4'; c.stroke();
      c.translate(x, y); c.rotate(Math.PI / 4);
      var d = r * 0.28;
      c.fillStyle = '#5eead4';
      c.fillRect(-d, -d, d * 2, d * 2);
      c.restore();
    });
  }

  function drawMainIcon(ctx, x, y, size) {
    var r = size / 2;
    drawCustomOrFallback(ctx, CUSTOM_ICON_URLS.main, x, y, size, function (c) {
      c.save();
      c.translate(x, y);
      // 金色左纳乌八角菱形核心
      c.beginPath();
      for (var i = 0; i < 8; i++) {
        var ang = i * Math.PI / 4 + Math.PI / 8;
        var px = Math.cos(ang) * (r - 1);
        var py = Math.sin(ang) * (r - 1);
        if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
      }
      c.closePath();
      c.fillStyle = '#2b2009'; c.fill();
      c.lineWidth = 1.8; c.strokeStyle = '#facc15'; c.stroke();
      c.rotate(Math.PI / 4);
      var d = r * 0.36;
      c.fillStyle = '#fde047';
      c.fillRect(-d, -d, d * 2, d * 2);
      c.restore();
    });
  }

  function drawBossIcon(ctx, x, y, size) {
    var r = size / 2;
    drawCustomOrFallback(ctx, CUSTOM_ICON_URLS.boss, x, y, size, function (c) {
      c.save();
      c.beginPath(); c.arc(x, y, r - 1, 0, Math.PI * 2);
      c.fillStyle = '#450a0a'; c.fill();
      c.lineWidth = 1.8; c.strokeStyle = '#f87171'; c.stroke();
      // 简约头目/角冠骷髅剪影
      c.translate(x, y);
      var s = r * 0.55;
      c.fillStyle = '#fee2e2';
      c.beginPath();
      c.arc(0, -s * 0.12, s * 0.65, Math.PI * 0.85, Math.PI * 0.15, false);
      c.lineTo(s * 0.42, s * 0.65);
      c.lineTo(-s * 0.42, s * 0.65);
      c.closePath();
      c.fill();
      c.fillStyle = '#450a0a';
      c.beginPath();
      c.arc(-s * 0.25, -s * 0.1, s * 0.16, 0, Math.PI * 2);
      c.arc(s * 0.25, -s * 0.1, s * 0.16, 0, Math.PI * 2);
      c.fill();
      c.restore();
    });
  }

  /* 收集当前神殿所有可交互点位（命中测试与悬停复用） */
  function getInteractivePoints(d) {
    var list = [];
    if (!d) return list;
    var en = isEn();
    if (d.warp) {
      list.push({
        kind: 'warp', x: d.warp.x, z: d.warp.z, alt: d.warp.alt, floor: d.warp.floor_est,
        title: en ? (d.name_en + ' Warp Point') : (d.name_zh + ' · 传送点'),
        hint: en ? 'Fast-travel point to enter or exit this temple.' : '神殿传送点，解锁后可随时传送进出。'
      });
    }
    if (d.mainTerminal) {
      list.push({
        kind: 'main', x: d.mainTerminal.x, z: d.mainTerminal.z, alt: d.mainTerminal.alt, floor: d.mainTerminal.floor_est,
        title: en ? 'Central Control Terminal' : '主控终端',
        hint: en ? 'Interact after unlocking all mechanisms to open the boss arena.' : '解开神殿内全部锁/阀门/蓄电池后，在此触发机关开启 Boss 战。'
      });
    }
    if (d.boss) {
      var bn = en ? (d.bossName_en || 'Temple Boss') : (d.bossName_zh || '神殿 Boss');
      list.push({
        kind: 'boss', x: d.boss.x, z: d.boss.z, alt: d.boss.alt, floor: d.boss.floor_est,
        title: bn,
        hint: en ? ('Defeat ' + bn + ' to clear the temple and awaken the Sage.') : ('击败「' + bn + '」即可通关神殿并唤醒贤者力量。')
      });
    }
    for (var i = 0; i < d.terminals.length; i++) {
      var t = d.terminals[i];
      list.push({
        kind: 'lock', x: t.x, z: t.z, alt: t.alt, floor: t.floor,
        term: t,
        title: en ? t.title_en : t.title_zh,
        hint: en ? t.hint_en : t.hint_zh
      });
    }
    return list;
  }

  /* ---------------- 绘制钩子 ---------------- */
  function drawUnderlay(ctx, map) {
    var d = detectActiveDungeon();
    if (!d) {
      if (activeDgn) {
        activeDgn = null;
        manualFloorOverride = false;
        manualAnchor = null;
        updateFloorBar();
      }
      return;
    }
    if (activeDgn !== d) {
      activeDgn = d;
      manualFloorOverride = false;
      manualAnchor = null;
      if (!activeFloor || !d.floors.some(function (f) { return f.key === activeFloor; })) {
        activeFloor = d.defaultFloor;
      }
      updateFloorBar();
    }

    var view = map.view;
    var sx = view.x + d.cx * view.scale;
    var sy = view.y + d.cz * view.scale;
    var pxSize = d.sizeM * view.scale;
    var rotRad = (d.rotDeg || 0) * Math.PI / 180;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(rotRad);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (showOutline && d.outlineImg) {
      var oImg = getImage(d.outlineImg, invalidateMap);
      if (oImg) {
        ctx.globalAlpha = 0.28;
        ctx.drawImage(oImg, -pxSize / 2, -pxSize / 2, pxSize, pxSize);
      }
    }
    var fl = getFloorObj(d, activeFloor);
    if (fl && fl.img) {
      var fImg = getImage(fl.img, invalidateMap);
      if (fImg) {
        ctx.globalAlpha = 0.90;
        ctx.drawImage(fImg, -pxSize / 2, -pxSize / 2, pxSize, pxSize);
      }
    }
    ctx.restore();
  }

  function drawOverlay(ctx, map) {
    if (!activeDgn) return;
    var d = activeDgn;
    var view = map.view;
    var pts = getInteractivePoints(d);

    // 先画非当前层（淡显），再画当前层（高亮置于最上）
    var pass;
    for (pass = 0; pass < 2; pass++) {
      for (var i = 0; i < pts.length; i++) {
        var it = pts[i];
        var onFl = (it.floor === activeFloor);
        if ((pass === 0 && onFl) || (pass === 1 && !onFl)) continue;
        if (!onFl && otherMode === 'hide') continue;

        var sx = view.x + it.x * view.scale;
        var sy = view.y + it.z * view.scale;
        var sz = onFl ? ICON_SIZE_ACTIVE : ICON_SIZE_DIM;
        ctx.save();
        ctx.globalAlpha = onFl ? 1.0 : 0.26;
        if (it.kind === 'warp') drawWarpIcon(ctx, sx, sy, sz);
        else if (it.kind === 'main') drawMainIcon(ctx, sx, sy, sz);
        else if (it.kind === 'boss') drawBossIcon(ctx, sx, sy, sz);
        else drawLockIcon(ctx, sx, sy, sz, d.key, it.term.no, isTermDone(it.term.flag));
        ctx.restore();
      }
    }
  }

  /* ---------------- 悬浮提示与点击卡片 ---------------- */
  function ensureTip() {
    if (tipEl) return tipEl;
    var el = document.createElement('div');
    el.className = 'dgn-tip';
    el.hidden = true;
    document.body.appendChild(el);
    tipEl = el;
    return el;
  }

  function ensureTermCard() {
    if (termCardEl) return termCardEl;
    var el = document.createElement('div');
    el.id = 'dgnTermCard';
    el.className = 'dgn-term-card';
    el.hidden = true;
    el.innerHTML =
      '<div class="dgn-tc-head">' +
        '<span class="dgn-tc-badge" id="dgnTcBadge"></span>' +
        '<button type="button" class="dgn-tc-close" id="dgnTcClose" aria-label="Close">×</button>' +
      '</div>' +
      '<div class="dgn-tc-title" id="dgnTcTitle"></div>' +
      '<div class="dgn-tc-hint" id="dgnTcHint"></div>' +
      '<div class="dgn-tc-foot">' +
        '<span class="dgn-tc-meta" id="dgnTcMeta"></span>' +
        '<button type="button" class="dgn-tc-done" id="dgnTcDone"></button>' +
      '</div>';
    document.body.appendChild(el);
    el.querySelector('#dgnTcClose').addEventListener('click', closeTermCard);
    el.querySelector('#dgnTcDone').addEventListener('click', function () {
      if (!curTermInfo || !curTermInfo.item || !curTermInfo.item.term) return;
      var flag = curTermInfo.item.term.flag;
      if (saveTermDone[flag]) return;
      if (manualTermDone[flag]) delete manualTermDone[flag];
      else manualTermDone[flag] = true;
      saveJson(LS_MANUAL, manualTermDone);
      openPointCard(curTermInfo.dgn, curTermInfo.item);
      invalidateMap();
    });
    termCardEl = el;
    return el;
  }

  function closeTermCard() {
    if (termCardEl) termCardEl.hidden = true;
    curTermInfo = null;
  }

  function openPointCard(dgn, item) {
    var el = ensureTermCard();
    curTermInfo = { dgn: dgn, item: item };
    var en = isEn();
    el.querySelector('#dgnTcBadge').textContent = (en ? dgn.name_en : dgn.name_zh) + ' · ' + item.floor;
    el.querySelector('#dgnTcTitle').textContent = item.title;
    el.querySelector('#dgnTcHint').textContent = item.hint;
    var btn = el.querySelector('#dgnTcDone');
    if (item.kind === 'lock' && item.term) {
      var flag = item.term.flag;
      var isSave = !!saveTermDone[flag];
      var done = isTermDone(flag);
      el.querySelector('#dgnTcMeta').textContent = isSave
        ? (en ? 'Synced from save' : '存档已同步完成')
        : (en ? ('Coord: ' + item.x.toFixed(0) + ', ' + item.z.toFixed(0)) : ('坐标：' + item.x.toFixed(0) + ', ' + item.z.toFixed(0)));
      btn.style.display = '';
      btn.classList.toggle('is-done', done);
      btn.disabled = isSave;
      btn.textContent = isSave
        ? (en ? '✓ Completed (Save)' : '✓ 已完成（存档）')
        : (done ? (en ? '✓ Completed' : '✓ 已完成') : (en ? 'Mark Done' : '标记完成'));
    } else {
      el.querySelector('#dgnTcMeta').textContent = en
        ? ('Coord: ' + item.x.toFixed(0) + ', ' + item.z.toFixed(0))
        : ('坐标：' + item.x.toFixed(0) + ', ' + item.z.toFixed(0));
      btn.style.display = 'none';
    }
    el.hidden = false;
  }

  /* ---------------- 右侧悬浮楼层栏 + 迷你图例 ---------------- */
  function ensureFloorBar() {
    if (floorBarEl) return floorBarEl;
    var el = document.createElement('div');
    el.id = 'dgnFloorBar';
    el.className = 'dgn-floor-bar';
    el.hidden = true;
    document.body.appendChild(el);
    floorBarEl = el;
    return el;
  }

  function updateFloorBar() {
    var el = ensureFloorBar();
    if (!activeDgn) {
      el.hidden = true;
      lastRenderSig = '';
      closeTermCard();
      if (tipEl) tipEl.hidden = true;
      return;
    }
    var d = activeDgn;
    var sig = d.key + '|' + activeFloor + '|' + (showOutline ? '1' : '0') + '|' + otherMode + '|' + (isEn() ? 'en' : 'zh');
    if (sig === lastRenderSig && !el.hidden) return;
    lastRenderSig = sig;

    var en = isEn();
    var html = '<div class="dgn-fb-title">' + (en ? d.name_en : d.name_zh) + '</div>';
    for (var i = 0; i < d.floors.length; i++) {
      var fl = d.floors[i];
      var cnt = 0;
      for (var ti = 0; ti < d.terminals.length; ti++) if (d.terminals[ti].floor === fl.key) cnt++;
      for (var ci = 0; ci < d.chests.length; ci++) if (d.chests[ci].floor === fl.key) cnt++;
      html += '<button type="button" class="dgn-fb-btn' + (fl.key === activeFloor ? ' active' : '') +
        '" data-fl="' + fl.key + '"><span>' + fl.label + '</span>' +
        (cnt > 0 ? '<span class="dgn-fb-cnt">' + cnt + '</span>' : '') + '</button>';
    }
    html += '<button type="button" class="dgn-fb-outline' + (otherMode === 'hide' ? ' active' : '') +
      '" data-act="othermode">' + (otherMode === 'hide' ? (en ? 'Only Fl' : '仅本层') : (en ? 'Dim' : '淡显')) + '</button>';
    html += '<button type="button" class="dgn-fb-outline' + (showOutline ? ' active' : '') +
      '" data-act="outline">' + (en ? 'Outline' : '轮廓') + '</button>';
    html += '<div class="dgn-fb-legend">' +
      '<span><i class="lg-dot lg-lock"></i>' + (en ? 'Lock' : '锁') + '</span>' +
      '<span><i class="lg-dot lg-warp"></i>' + (en ? 'Warp' : '传') + '</span>' +
      '<span><i class="lg-dot lg-main"></i>' + (en ? 'Core' : '主') + '</span>' +
      '<span><i class="lg-dot lg-boss"></i>B</span>' +
    '</div>';
    el.innerHTML = html;
    el.hidden = false;

    var btns = el.querySelectorAll('.dgn-fb-btn');
    for (var bi = 0; bi < btns.length; bi++) {
      btns[bi].addEventListener('click', function (ev) {
        ev.stopPropagation();
        var flKey = this.getAttribute('data-fl');
        if (flKey && flKey !== activeFloor) {
          activeFloor = flKey;
          manualFloorOverride = true;
          manualAnchor = lastAutoBand ? { wx: lastAutoBand.wx, wz: lastAutoBand.wz, alt: lastAutoBand.alt, bandFloor: lastAutoBand.floor } : null;
          updateFloorBar();
          invalidateMap();
        }
      });
    }
    var ob = el.querySelector('[data-act="outline"]');
    if (ob) {
      ob.addEventListener('click', function (ev) {
        ev.stopPropagation();
        showOutline = !showOutline;
        localStorage.setItem(LS_OUTLINE, showOutline ? '1' : '0');
        updateFloorBar();
        invalidateMap();
      });
    }
    var om = el.querySelector('[data-act="othermode"]');
    if (om) {
      om.addEventListener('click', function (ev) {
        ev.stopPropagation();
        otherMode = (otherMode === 'hide') ? 'dim' : 'hide';
        localStorage.setItem(LS_OTHER_MODE, otherMode);
        updateFloorBar();
        invalidateMap();
      });
    }
  }

  /* ---------------- 点击与悬停命中 ---------------- */
  function hitTest(cx, cy) {
    if (!activeDgn) return null;
    var map = window.TOTK && window.TOTK.map;
    if (!map) return null;
    var view = map.view;
    var pts = getInteractivePoints(activeDgn);
    var best = null, bestD = 16;
    for (var i = 0; i < pts.length; i++) {
      var it = pts[i];
      if (it.floor !== activeFloor && otherMode === 'hide') continue;
      var sx = view.x + it.x * view.scale;
      var sy = view.y + it.z * view.scale;
      var dist = Math.hypot(cx - sx, cy - sy);
      var bias = (it.floor === activeFloor) ? 0 : 2;
      if (dist + bias <= bestD) { bestD = dist + bias; best = it; }
    }
    return best;
  }

  function onMapClick(ev) {
    if (!activeDgn || !ev || !ev.containerPoint) return;
    var best = hitTest(ev.containerPoint.x, ev.containerPoint.y);
    if (!best) return;
    if (best.floor !== activeFloor) {
      activeFloor = best.floor;
      manualFloorOverride = true;
      updateFloorBar();
      invalidateMap();
    }
    openPointCard(activeDgn, best);
  }

  function onMapMove(ev) {
    var tip = ensureTip();
    if (!activeDgn || !ev || !ev.containerPoint) { tip.hidden = true; return; }
    var best = hitTest(ev.containerPoint.x, ev.containerPoint.y);
    if (!best) { tip.hidden = true; return; }
    tip.textContent = best.title + ' · ' + best.floor;
    tip.style.left = (ev.originalEvent ? ev.originalEvent.clientX : ev.containerPoint.x) + 'px';
    tip.style.top = ((ev.originalEvent ? ev.originalEvent.clientY : ev.containerPoint.y) - 14) + 'px';
    tip.hidden = false;
  }

  /* ---------------- 聚焦神殿 / 楼层 ---------------- */
  function focusDungeon(keyOrMarkerId, floorKey, panTo) {
    var totk = window.TOTK;
    if (!totk || !totk.map) return false;
    var d = (typeof keyOrMarkerId === 'string') ? getDungeonByKey(keyOrMarkerId) : getDungeonByMarker(keyOrMarkerId);
    if (!d) return false;
    if (totk.state.layer !== d.layer) totk.switchLayer(d.layer, true);
    activeDgn = d;
    activeFloor = floorKey || activeFloor || d.defaultFloor;
    manualFloorOverride = true;
    var lat = panTo ? panTo.z : d.cz;
    var lng = panTo ? panTo.x : d.cx;
    var zoom = Math.max(totk.map.getZoom(), d.focusZoom || 6.0);
    if (totk.map.setView) totk.map.setView([lat, lng], zoom);
    updateFloorBar();
    invalidateMap();
    return true;
  }

  /* ---------------- 神殿详情卡清单（锁 / 宝箱双标签） ---------------- */
  function renderCardSection(markerId) {
    var d = getDungeonByMarker(markerId);
    if (!d) return '';
    var en = isEn();
    var termDoneCnt = 0;
    for (var i = 0; i < d.terminals.length; i++) if (isTermDone(d.terminals[i].flag)) termDoneCnt++;
    var chDoneCnt = 0;
    for (var j = 0; j < d.chests.length; j++) if (isChestDone(d.chests[j])) chDoneCnt++;

    var html = '<div class="dgn-card-sec" data-dgn-key="' + d.key + '">';
    html += '<div class="dgn-cs-head">' +
      '<span class="dgn-cs-title">' + (en ? 'Multi-Floor Blueprint' : '神殿分层与收集清单') + '</span>' +
      '<button type="button" class="dgn-cs-jump" data-dgn-jump="' + d.key + '">' +
        (en ? 'View Floors' : '查看内部楼层') + '</button>' +
    '</div>';
    html += '<div class="dgn-cs-tabs">' +
      '<button type="button" class="dgn-cs-tab active" data-dgn-tab="locks">' +
        (en ? ('Locks ' + termDoneCnt + '/' + d.terminals.length) : ('解谜锁 ' + termDoneCnt + '/' + d.terminals.length)) + '</button>' +
      '<button type="button" class="dgn-cs-tab" data-dgn-tab="chests">' +
        (en ? ('Chests ' + chDoneCnt + '/' + d.chests.length) : ('宝箱 ' + chDoneCnt + '/' + d.chests.length)) + '</button>' +
    '</div>';

    // 锁清单
    html += '<div class="dgn-cs-list" data-dgn-pane="locks">';
    for (var k = 0; k < d.terminals.length; k++) {
      var t = d.terminals[k];
      var td = isTermDone(t.flag);
      html += '<button type="button" class="dgn-cs-item' + (td ? ' done' : '') + '" data-dgn-term="' + k + '">' +
        '<span class="dgn-cs-no">' + (td ? '✓' : t.no) + '</span>' +
        '<span class="dgn-cs-name">' + (en ? t.title_en : t.title_zh) + '</span>' +
        '<span class="dgn-cs-fl">' + t.floor + '</span></button>';
    }
    html += '</div>';

    // 宝箱清单
    html += '<div class="dgn-cs-list" data-dgn-pane="chests" hidden>';
    for (var c = 0; c < d.chests.length; c++) {
      var ch = d.chests[c];
      var cd = isChestDone(ch);
      var dropLabel = en ? (ch.drop_zh || ch.drop) : (ch.drop_zh || ch.drop);
      html += '<button type="button" class="dgn-cs-item' + (cd ? ' done' : '') + '" data-dgn-chest="' + c + '">' +
        '<span class="dgn-cs-no chest">' + (cd ? '✓' : '箱') + '</span>' +
        '<span class="dgn-cs-name">' + (ch.no ? (ch.no + ' ') : '') + dropLabel + '</span>' +
        '<span class="dgn-cs-fl">' + ch.floor + '</span></button>';
    }
    html += '</div></div>';
    return html;
  }

  function bindCardSection(container, markerId) {
    if (!container) return;
    var d = getDungeonByMarker(markerId);
    if (!d) return;
    var jbtn = container.querySelector('[data-dgn-jump]');
    if (jbtn) {
      jbtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        focusDungeon(d.key, d.defaultFloor);
      });
    }
    var tabs = container.querySelectorAll('[data-dgn-tab]');
    var panes = container.querySelectorAll('[data-dgn-pane]');
    for (var ti = 0; ti < tabs.length; ti++) {
      tabs[ti].addEventListener('click', function (ev) {
        ev.stopPropagation();
        var tName = this.getAttribute('data-dgn-tab');
        for (var a = 0; a < tabs.length; a++) tabs[a].classList.toggle('active', tabs[a] === this);
        for (var b = 0; b < panes.length; b++) panes[b].hidden = (panes[b].getAttribute('data-dgn-pane') !== tName);
      });
    }
    var items = container.querySelectorAll('[data-dgn-term]');
    for (var i = 0; i < items.length; i++) {
      items[i].addEventListener('click', function (ev) {
        ev.stopPropagation();
        var term = d.terminals[Number(this.getAttribute('data-dgn-term'))];
        if (!term) return;
        focusDungeon(d.key, term.floor, { x: term.x, z: term.z });
        openPointCard(d, {
          kind: 'lock', x: term.x, z: term.z, alt: term.alt, floor: term.floor,
          term: term,
          title: isEn() ? term.title_en : term.title_zh,
          hint: isEn() ? term.hint_en : term.hint_zh
        });
      });
    }
    var cItems = container.querySelectorAll('[data-dgn-chest]');
    for (var ci = 0; ci < cItems.length; ci++) {
      cItems[ci].addEventListener('click', function (ev) {
        ev.stopPropagation();
        var ch = d.chests[Number(this.getAttribute('data-dgn-chest'))];
        if (!ch) return;
        focusDungeon(d.key, ch.floor, { x: ch.x, z: ch.z });
        var oc = (window.TOTK_CHESTS_OFFICIAL || []).find(function (x) { return x.id === ch.id; });
        if (oc && window.TOTK && window.TOTK.openDetail) window.TOTK.openDetail(oc);
      });
    }
  }

  /* ---------------- 存档同步 ---------------- */
  function syncFromSave(parsed) {
    if (!parsed || !parsed.hashes || typeof hash !== 'function') return;
    var next = {};
    for (var i = 0; i < DUNGEONS.length; i++) {
      var terms = DUNGEONS[i].terminals;
      for (var j = 0; j < terms.length; j++) {
        var flag = terms[j].flag;
        if (parsed.hashes[hash(flag) >>> 0] === 1) next[flag] = true;
      }
    }
    saveTermDone = next;
    saveJson(LS_SAVE, saveTermDone);
    invalidateMap();
  }

  /* ---------------- 实时定位按玩家高度自动切层（含 ±1.5m 防抖 + 临时手动查看） ---------------- */
  function resolveFloorWithHysteresis(d, alt, curFloor) {
    var curObj = getFloorObj(d, curFloor);
    if (curObj && alt >= curObj.altMin - 1.5 && alt < curObj.altMax + 1.5) return curObj.key;
    for (var fi = 0; fi < d.floors.length; fi++) {
      var f = d.floors[fi];
      if (alt >= f.altMin && alt < f.altMax) return f.key;
    }
    return d.defaultFloor;
  }

  function onPlayerPos(wx, wz, alt, layer) {
    var hitDgn = null;
    for (var i = 0; i < DUNGEONS.length; i++) {
      var d = DUNGEONS[i];
      if (d.layer !== layer) continue;
      var rad = d.sizeM * 0.55;
      if (Math.abs(wx - d.cx) <= rad && Math.abs(wz - d.cz) <= rad) { hitDgn = d; break; }
    }
    if (!hitDgn) {
      lastAutoBand = null;
      return;
    }
    var targetFl = resolveFloorWithHysteresis(hitDgn, alt, (activeDgn === hitDgn ? activeFloor : hitDgn.defaultFloor));
    lastAutoBand = { wx: wx, wz: wz, alt: alt, floor: targetFl };

    if (manualFloorOverride) {
      if (manualAnchor) {
        var moved = Math.hypot(wx - manualAnchor.wx, wz - manualAnchor.wz);
        var floorChanged = (targetFl !== manualAnchor.bandFloor);
        if (moved < 2.5 && !floorChanged) return; // 仍处于临时查看状态
      } else {
        manualAnchor = { wx: wx, wz: wz, alt: alt, bandFloor: targetFl };
        return;
      }
      manualFloorOverride = false;
      manualAnchor = null;
    }

    if (activeDgn !== hitDgn || activeFloor !== targetFl) {
      activeDgn = hitDgn;
      activeFloor = targetFl;
      updateFloorBar();
      invalidateMap();
    }
  }

  function attach() {
    if (attached) return;
    var totk = window.TOTK;
    if (!totk || !totk.map) { setTimeout(attach, 120); return; }
    attached = true;
    totk.map.setUnderlay(drawUnderlay);
    totk.map.setOverlayHook(drawOverlay);
    totk.map.on('click', onMapClick);
    totk.map.on('mousemove', onMapMove);
    totk.map.on('zoomend moveend', function () {
      var d = detectActiveDungeon();
      if (d !== activeDgn) {
        activeDgn = d;
        manualFloorOverride = false;
        manualAnchor = null;
        if (d && (!activeFloor || !d.floors.some(function (f) { return f.key === activeFloor; }))) {
          activeFloor = d.defaultFloor;
        }
        updateFloorBar();
        invalidateMap();
      }
    });
  }

  window.TOTK_DUNGEON_LAYER = {
    getDungeonByMarker: getDungeonByMarker,
    getDungeonByKey: getDungeonByKey,
    getChestRenderState: getChestRenderState,
    focusDungeon: focusDungeon,
    renderCardSection: renderCardSection,
    bindCardSection: bindCardSection,
    syncFromSave: syncFromSave,
    onPlayerPos: onPlayerPos,
    getActiveFloor: function () { return activeFloor; },
    getActiveDungeon: function () { return activeDgn; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  else attach();
})();
