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
  var LS_BLUEPRINT = 'totkmap_dgn_blueprint_v1';
  var LS_ICONS = 'totkmap_dgn_icons_v1';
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
    lock_castle: '',
    lock_done: '',
    warp: '',
    entrance: '',
    main: '',
    boss: ''
  }, window.TOTK_DUNGEON_ICON_URLS || {});

  var imgCache = {};
  var activeDgn = null;
  var activeFloor = null;
  var activeLinkBadges = []; // 当前层可点击跨层胶囊命中表 [{ x, y, w, h, targetFloor, tip }]
  var showBlueprint = (lsGet(LS_BLUEPRINT) !== '0');
  var showIcons = (lsGet(LS_ICONS) !== '0');
  var otherMode = (lsGet(LS_OTHER_MODE) === 'hide') ? 'hide' : 'dim';
  var saveTermDone = loadJson(LS_SAVE, {});
  var manualTermDone = loadJson(LS_MANUAL, {});

  /* 自动切层防抖与「临时手动查看」状态（对齐 live.js） */
  var manualFloorOverride = false;
  var manualAnchor = null; // { wx, wz, alt, bandFloor }
  var lastAutoBand = null;

  var floorBarEl = null;
  var tipEl = null;
  var lastRenderSig = '';
  var attached = false;

  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, val); } catch (_) {}
  }
  function loadJson(key, fb) {
    try { var r = lsGet(key); return r ? JSON.parse(r) : fb; } catch (_) { return fb; }
  }
  function saveJson(key, val) {
    try { lsSet(key, JSON.stringify(val)); } catch (_) {}
  }
  function isEn() {
    return !!(window.I18N && window.I18N.getLang && window.I18N.getLang() === 'en');
  }

  /* 与游戏右下角小地图一致的纯数字三元组：X, Y, Z（Z = alt - 105） */
  function formatCoord3D(it) {
    if (!it) return '';
    var gx = Math.round(it.x);
    var gy = Math.round(-it.z);
    var gh = (it.alt != null && !isNaN(it.alt)) ? Math.round(it.alt - 105) : null;
    return gx + ', ' + gy + (gh != null ? (', ' + gh) : '');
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
  function bossDoneFlag(d) {
    if (d && d.bossFlag) return d.bossFlag;
    var map = {
      wind: 'SageOfRito',
      fire: 'SageOfGoron',
      water: 'SageOfZora',
      thunder: 'SageOfGerudo',
      castle: 'HyruleCastleIncident_IsAfter_ResearchCastle_Exp'
    };
    return map[d && d.key] || '';
  }
  function isBossDone(d) {
    var f = bossDoneFlag(d);
    return !!(f && (saveTermDone[f] || manualTermDone[f]));
  }
  function isChestDone(ch) {
    var st = window.TOTK && window.TOTK.state;
    return !!(st && st.done && ch && ch.id && st.done[ch.id]);
  }
  function getFloorObj(d, key) {
    for (var i = 0; i < d.floors.length; i++) if (d.floors[i].key === key) return d.floors[i];
    return d.floors[0];
  }

  function floorRank(key) {
    if (!key) return 0;
    var m = /^B(\d+)F$/i.exec(key);
    if (m) return -Number(m[1]);
    var m2 = /^(\d+)F$/i.exec(key);
    if (m2) return Number(m2[1]);
    return 0;
  }

  /* 绘制跨层指示：
   * - 火之神殿矿车轨道：画完整轨道折线 + 终点箭头（切层时首尾完美对接），跳转胶囊严格锚定在本层上车点（上行绿 / 下行橙） */
  function drawFloorLinks(ctx, map, d) {
    activeLinkBadges = [];
    if (!d || !d.links || !d.links.length) return;
    var view = map.view;
    var en = isEn();
    for (var i = 0; i < d.links.length; i++) {
      var lk = d.links[i];
      if (lk.from !== activeFloor && lk.to !== activeFloor) continue;
      var isOut = (lk.from === activeFloor);
      var targetFl = isOut ? lk.to : lk.from;
      var goingUp = floorRank(targetFl) > floorRank(activeFloor);
      var pts = lk.pts || [];
      if (!pts.length) continue;

      // 从「本层端」出发指向「另一层端」
      var ordered = isOut ? pts : pts.slice().reverse();
      var hereP = ordered[0];
      var hx = view.x + hereP[0] * view.scale;
      var hy = view.y + hereP[1] * view.scale;
      var color = lk.kind === 'elevator'
        ? '#c084fc'
        : (goingUp ? '#34d399' : '#fb923c');

      if (ordered.length >= 2) {
        var lastP = ordered[ordered.length - 1];
        var ex = view.x + lastP[0] * view.scale;
        var ey = view.y + lastP[1] * view.scale;
        if (Math.hypot(ex - hx, ey - hy) > 6) {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.6;
          ctx.globalAlpha = 0.85;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(hx, hy);
          for (var pi = 1; pi < ordered.length; pi++) {
            ctx.lineTo(view.x + ordered[pi][0] * view.scale, view.y + ordered[pi][1] * view.scale);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          var prevP = ordered[ordered.length - 2];
          var px = view.x + prevP[0] * view.scale;
          var py = view.y + prevP[1] * view.scale;
          var ang = Math.atan2(ey - py, ex - px);
          var ah = 7.5;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex - ah * Math.cos(ang - 0.55), ey - ah * Math.sin(ang - 0.55));
          ctx.lineTo(ex - ah * Math.cos(ang + 0.55), ey - ah * Math.sin(ang + 0.55));
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        // 本层上车点圆点
        ctx.save();
        ctx.beginPath();
        ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#0d0f12';
        ctx.stroke();
        ctx.restore();
      }

      // 可点击跳转胶囊严格放在「本层端点」旁边
      var arrow = lk.kind === 'elevator' ? (goingUp ? '↑ ' : '↓ ') : (goingUp ? '↗ ' : '↙ ');
      var badgeText = lk.kind === 'elevator'
        ? (arrow + targetFl + (en ? ' Lift' : ' 电梯'))
        : (arrow + targetFl);
      var bx = hx;
      var by = lk.kind === 'elevator' ? (hy + 26) : (hy - 16);
      ctx.save();
      ctx.font = 'bold 10px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      var tw = ctx.measureText(badgeText).width;
      var bw = tw + 10;
      var bh = 17;
      var rx = bx - bw / 2, ry = by - bh / 2;
      ctx.fillStyle = 'rgba(13, 15, 18, 0.92)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(rx, ry, bw, bh, 8) : ctx.rect(rx, ry, bw, bh);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, bx, by + 0.5);
      ctx.restore();

      var kindZh = goingUp ? '上行轨道' : '下行轨道';
      var kindEn = goingUp ? 'Rail Up' : 'Rail Down';
      var tip = en
        ? (kindEn + ': ' + activeFloor + ' → ' + targetFl + ' (click to switch)')
        : (kindZh + '：' + activeFloor + ' → ' + targetFl + '（点击切层）');
      /* 存世界坐标 + 固定像素偏移：避免离屏静态缓存 pad(桌面128/手机64) 与平移复用导致命中偏移 */
      activeLinkBadges.push({
        wx: hereP[0], wz: hereP[1], ox: 0, oy: (lk.kind === 'elevator' ? 26 : -16),
        w: bw, h: bh, targetFloor: targetFl, tip: tip
      });
    }
  }

  function hitTestLinkBadge(cx, cy) {
    var map = window.TOTK && window.TOTK.map;
    if (!map || !map.view) return null;
    var view = map.view;
    for (var i = activeLinkBadges.length - 1; i >= 0; i--) {
      var b = activeLinkBadges[i];
      var bx = view.x + b.wx * view.scale + (b.ox || 0);
      var by = view.y + b.wz * view.scale + (b.oy || 0);
      if (Math.abs(cx - bx) <= b.w / 2 + 4 && Math.abs(cy - by) <= b.h / 2 + 4) return b;
    }
    return null;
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
   * 进入神殿内部地图（分层或标点任一开启）时隐藏外层神殿大图标，避免遮挡内部地名与标点 */
  function shouldHideMarker(m) {
    if (!activeDgn || (!showBlueprint && !showIcons) || !m || m.id == null) return false;
    return Number(m.id) === activeDgn.markerId;
  }

  /* 供 totk-map-engine.js _renderIcons 与卡片展示调用：
   * 计算某座神殿/城堡的垂直高度范围（ROMFS alt，= 游戏 HUD 高度 + 105） */
  function getDungeonAltBounds(d) {
    if (!d) return null;
    if (d._altBounds) return d._altBounds;
    if (d.floorBoxes && d.floorBoxes.length) {
      /* 浮空海拉鲁城堡：底部 B3F 最低 ~286m，地表遗迹/船坞最高 ~274m，取 280m 清晰切分 */
      d._altBounds = { minAlt: 280, maxAlt: 9999 };
      return d._altBounds;
    }
    var minA = Infinity, maxA = -Infinity;
    function addAlt(a) {
      if (typeof a === 'number' && isFinite(a)) {
        if (a < minA) minA = a;
        if (a > maxA) maxA = a;
      }
    }
    var arrs = [d.terminals, d.gates, d.entrances];
    for (var ai = 0; ai < arrs.length; ai++) {
      var list = arrs[ai];
      if (!Array.isArray(list)) continue;
      for (var j = 0; j < list.length; j++) if (list[j]) addAlt(list[j].alt);
    }
    if (d.boss) addAlt(d.boss.alt);
    if (d.warp) addAlt(d.warp.alt);
    if (d.main) addAlt(d.main.alt);
    if (Array.isArray(d.floors)) {
      for (var fi = 0; fi < d.floors.length; fi++) {
        var f = d.floors[fi];
        if (!f) continue;
        if (typeof f.altMin === 'number' && f.altMin > -5000) addAlt(f.altMin);
        if (typeof f.altMax === 'number' && f.altMax < 5000) addAlt(f.altMax);
      }
    }
    if (!isFinite(minA) || !isFinite(maxA)) {
      d._altBounds = { minAlt: -9999, maxAlt: 9999 };
    } else {
      d._altBounds = { minAlt: minA - 35, maxAlt: maxA + 35 };
    }
    return d._altBounds;
  }

  /* 统一解析 marker / raw chest / chest proxy 的世界坐标 (wx, wz, alt) */
  function extractMarkerWorldPos(m, optWx, optWz) {
    if (!m) return null;
    var wx, wz;
    if (optWx != null && optWz != null) {
      wx = Number(optWx);
      wz = Number(optWz);
    } else if (m.altitude_y !== undefined && m.y === undefined) {
      /* 原始 chests_official.js 对象：{ x: wx, z: wz, altitude_y: hudZ } */
      wx = Number(m.x);
      wz = Number(m.z);
    } else {
      /* 普通标点或 openChestDetail 代理对象：{ x: wz, y: wx, z: hudZ } */
      wx = Number(m.y);
      wz = Number(m.x);
    }
    var hudZ = null;
    if (m.z != null && m.y !== undefined && m.z !== '') hudZ = Number(m.z);
    else if (m.altitude_y != null && m.altitude_y !== '') hudZ = Number(m.altitude_y);
    var alt = (hudZ != null && isFinite(hudZ)) ? (hudZ + 105) : null;
    return { wx: wx, wz: wz, alt: alt, layer: m.layer };
  }

  /* 判定标点/宝箱相对某座神殿/城堡的归属与楼层 */
  function classifyMarkerForDungeon(d, m, optWx, optWz) {
    if (!d || !m) return null;
    if (m.dungeon) {
      if (m.dungeon === d.key) {
        return { dungeon: d.key, floor: m.floor || null, inside: true, name_zh: d.name_zh, name_en: d.name_en };
      }
      return null;
    }
    if (m.layer !== d.layer) return null;
    if (m.id != null && Number(m.id) === d.markerId) return null;
    var pos = extractMarkerWorldPos(m, optWx, optWz);
    if (!pos || !isFinite(pos.wx) || !isFinite(pos.wz)) return null;
    var half = d.sizeM * 0.5;
    if (Math.abs(pos.wx - d.cx) > half || Math.abs(pos.wz - d.cz) > half) return null;
    if (pos.alt == null) return null;
    var b = getDungeonAltBounds(d);
    if (pos.alt < b.minAlt || pos.alt > b.maxAlt) {
      return { dungeon: d.key, floor: null, inside: false, name_zh: d.name_zh, name_en: d.name_en };
    }
    var fl = null;
    if (d.floorBoxes && d.floorBoxes.length) {
      fl = resolveFloorBy3DBoxes(d, pos.wx, pos.wz, pos.alt, null);
    }
    if (!fl) {
      fl = resolveFloorWithHysteresis(d, pos.alt, d.defaultFloor);
    }
    return { dungeon: d.key, floor: fl, inside: true, name_zh: d.name_zh, name_en: d.name_en };
  }

  /* 供详情卡/重叠列表调用：仅当标点确实落在神殿/城堡本体内且有楼层时返回信息（地表遗迹如海利亚盾返回 null） */
  function getMarkerDungeonInfo(m, optWx, optWz) {
    if (!m) return null;
    for (var i = 0; i < DUNGEONS.length; i++) {
      var res = classifyMarkerForDungeon(DUNGEONS[i], m, optWx, optWz);
      if (res && res.inside && res.floor) return res;
    }
    return null;
  }

  /* 供 totk-map-engine.js _renderIcons 调用：
   * - 未进入神殿/城堡蓝图或关闭分层开关时返回 null（大地图全景所有图标照常显示）
   * - 在蓝图平面范围内：本层内部点位返回 'show'，其他层及下方地表遗迹/低空点返回 'dim' 或 'hide' */
  function getMarkerRenderState(m, optWx, optWz) {
    if (!activeDgn || !showBlueprint || !m) return null;
    var res = classifyMarkerForDungeon(activeDgn, m, optWx, optWz);
    if (!res) return null;
    return (res.inside && res.floor === activeFloor) ? 'show' : otherMode;
  }

  function getChestRenderState(m) {
    return getMarkerRenderState(m);
  }

  /* 供 totk-map-engine.js _drawAreaLabels 调用（与宝箱同构）：
   * - 未进入神殿蓝图或关闭蓝图开关时返回 null（大地图/顶视图保持现状）
   * - 在神殿蓝图内命中房间（优先按名称，兜底按坐标以兼容英文模式）：本层返回 'show'，其他层返回 'dim' 或 'hide' */
  function getAreaRenderState(a) {
    if (!activeDgn || !showBlueprint || !a) return null;
    var fl = null;
    if (a.name && activeDgn.roomFloors && activeDgn.roomFloors[a.name]) {
      fl = activeDgn.roomFloors[a.name];
    } else if (activeDgn.rooms && a.x != null && a.y != null) {
      for (var i = 0; i < activeDgn.rooms.length; i++) {
        var rm = activeDgn.rooms[i];
        if (Math.abs(a.x - rm.z) <= 2 && Math.abs(a.y - rm.x) <= 2) {
          fl = rm.floor;
          break;
        }
      }
    }
    if (!fl) return null;
    return (fl === activeFloor) ? 'show' : otherMode;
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
      } else if (dgnKey === 'castle') {
        // 海拉鲁城堡伏击检查点（皇家菱盾/王冠星芒）
        c.strokeStyle = '#fda4af';
        c.fillStyle = '#fb7185';
        c.lineWidth = Math.max(1.5, size * 0.08);
        c.beginPath();
        c.moveTo(0, -s * 0.85);
        c.lineTo(s * 0.72, -s * 0.1);
        c.lineTo(0, s * 0.85);
        c.lineTo(-s * 0.72, -s * 0.1);
        c.closePath();
        c.fill();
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

  function drawEntranceIcon(ctx, x, y, size, dirDeg) {
    var r = size / 2;
    drawCustomOrFallback(ctx, CUSTOM_ICON_URLS.entrance, x, y, size, function (c) {
      c.save();
      c.translate(x, y);
      // 暖金/琥珀圆底盘（与蓝锁、青传、红Boss高对比区分）
      c.beginPath();
      c.arc(0, 0, r - 0.5, 0, Math.PI * 2);
      c.fillStyle = '#3b2406';
      c.fill();
      c.lineWidth = Math.max(1.8, size * 0.085);
      c.strokeStyle = '#fbbf24';
      c.stroke();

      // 拱形门洞
      var w = r * 0.72, h = r * 0.88;
      c.strokeStyle = '#fef3c7';
      c.lineWidth = Math.max(1.4, size * 0.068);
      c.beginPath();
      c.moveTo(-w * 0.5, h * 0.42);
      c.lineTo(-w * 0.5, -h * 0.06);
      c.arc(0, -h * 0.06, w * 0.5, Math.PI, 0, false);
      c.lineTo(w * 0.5, h * 0.42);
      c.stroke();

      // 进入方向小箭头（位于外圈朝向侧）
      if (dirDeg != null) {
        c.save();
        c.rotate((dirDeg - 90) * Math.PI / 180);
        c.fillStyle = '#fde68a';
        c.beginPath();
        c.moveTo(r + 4.5, 0);
        c.lineTo(r - 2, -3.8);
        c.lineTo(r - 2, 3.8);
        c.closePath();
        c.fill();
        c.restore();
      }
      c.restore();
    });
  }

  function drawPointLabel(ctx, x, y, text, fill, stroke, offsetY) {
    if (!text) return;
    ctx.save();
    ctx.font = 'bold 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = stroke || 'rgba(13,15,18,0.92)';
    ctx.fillStyle = fill || '#fff';
    var ly = y + offsetY;
    ctx.strokeText(text, x, ly);
    ctx.fillText(text, x, ly);
    ctx.restore();
  }

  function drawEnemyIcon(ctx, x, y, size) {
    var r = size / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, r - 0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#3b1106';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, size * 0.085);
    ctx.strokeStyle = '#fb923c';
    ctx.stroke();

    // 交叉双剑剪影（与主 Boss 暗红骷髅角冠清晰区分）
    var s = r * 0.54;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#fed7aa';
    ctx.lineWidth = Math.max(1.5, size * 0.085);
    ctx.beginPath();
    ctx.moveTo(-s, -s); ctx.lineTo(s, s);
    ctx.moveTo(s, -s);  ctx.lineTo(-s, s);
    ctx.stroke();
    // 剑格
    var g = s * 0.34;
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = Math.max(1.2, size * 0.075);
    ctx.beginPath();
    ctx.moveTo(-s * 0.58 - g * 0.5, s * 0.58 - g * 0.5);
    ctx.lineTo(-s * 0.58 + g * 0.5, s * 0.58 + g * 0.5);
    ctx.moveTo(s * 0.58 - g * 0.5, s * 0.58 + g * 0.5);
    ctx.lineTo(s * 0.58 + g * 0.5, s * 0.58 - g * 0.5);
    ctx.stroke();
    ctx.restore();
  }

  function drawGateIcon(ctx, x, y, size, subKind) {
    if (subKind === 'turntable') {
      var cr = size * 0.48;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, cr, 0, Math.PI * 2);
      ctx.fillStyle = '#451a03';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#fb923c';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, cr * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = '#fdba74';
      ctx.fill();
      ctx.restore();
      return;
    }
    if (subKind === 'torch') {
      // 火盆：极简小圆点，避免遮挡房间与装备
      var tr = Math.max(2.6, size * 0.22);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, tr, 0, Math.PI * 2);
      ctx.fillStyle = '#fb923c';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#0d0f12';
      ctx.stroke();
      ctx.restore();
      return;
    }
    if (subKind === 'ladder') {
      // 爬梯：两根竖杠 + 三根横档（浅青白，与装备金色清晰区分）
      var lh = Math.max(5.5, size * 0.42);
      var lw = Math.max(2.8, size * 0.21);
      ctx.save();
      ctx.fillStyle = 'rgba(13, 15, 18, 0.88)';
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(6.2, size * 0.48), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#cffafe';
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - lw, y - lh * 0.68); ctx.lineTo(x - lw, y + lh * 0.68);
      ctx.moveTo(x + lw, y - lh * 0.68); ctx.lineTo(x + lw, y + lh * 0.68);
      ctx.moveTo(x - lw, y - lh * 0.34); ctx.lineTo(x + lw, y - lh * 0.34);
      ctx.moveTo(x - lw, y);             ctx.lineTo(x + lw, y);
      ctx.moveTo(x - lw, y + lh * 0.34); ctx.lineTo(x + lw, y + lh * 0.34);
      ctx.stroke();
      ctx.restore();
      return;
    }
    if (subKind === 'enemy') {
      // 强敌：统一尺寸橙红双剑精英徽章（与主 Boss 暗红骷髅角冠区分）
      drawEnemyIcon(ctx, x, y, size);
      return;
    }
    if (subKind === 'statue') {
      // 王座机关雕像：精致金色小菱形
      var sr = Math.max(4.0, size * 0.3);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#3b2406';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-sr, -sr, sr * 2, sr * 2);
      ctx.strokeRect(-sr, -sr, sr * 2, sr * 2);
      ctx.restore();
      return;
    }
    var r = size * 0.42;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    if (subKind === 'switch') {
      ctx.fillStyle = '#451a03';
      ctx.strokeStyle = '#fb923c';
    } else if (subKind === 'lift') {
      ctx.fillStyle = '#2e1065';
      ctx.strokeStyle = '#c084fc';
    } else {
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#94a3b8';
    }
    ctx.lineWidth = 1.6;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.strokeRect(-r, -r, r * 2, r * 2);
    ctx.restore();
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

  /* 供 totk-map-engine.js _drawAreaLabels 避让神殿图标使用：
   * 返回当前层神殿图标（入口 / 传送 / 主控 / Boss / 锁）的屏幕空间碰撞盒 */
  function getIconBoxes(map) {
    if (!activeDgn || !showIcons || !map || !map.view) return [];
    var view = map.view;
    var pts = getInteractivePoints(activeDgn);
    var boxes = [];
    for (var i = 0; i < pts.length; i++) {
      var it = pts[i];
      if (it.floor !== activeFloor) continue;
      var sx = view.x + it.x * view.scale;
      var sy = view.y + it.z * view.scale;
      var hw = ICON_SIZE_ACTIVE / 2 + 4;
      var hhTop = ICON_SIZE_ACTIVE / 2 + 4;
      var hhBot = (it.kind === 'entrance' || it.kind === 'boss') ? (ICON_SIZE_ACTIVE / 2 + 18) : (ICON_SIZE_ACTIVE / 2 + 4);
      boxes.push([sx - hw, sy - hhTop, sx + hw, sy + hhBot]);
    }
    return boxes;
  }

  /* 收集当前神殿所有可交互点位（命中测试与悬停复用） */
  function getInteractivePoints(d) {
    var list = [];
    if (!d) return list;
    var en = isEn();
    if (d.entrance) {
      list.push({
        kind: 'entrance', x: d.entrance.x, z: d.entrance.z, alt: d.entrance.alt, floor: d.entrance.floor,
        dirDeg: d.entrance.dirDeg,
        label: en ? (d.entrance.label_en || 'Entrance') : (d.entrance.label_zh || '入口'),
        title: en ? (d.name_en + ' · Entrance') : (d.name_zh + ' · 出入口'),
        hint: en ? (d.entrance.hint_en || 'Main entrance/exit of this temple.') : (d.entrance.hint_zh || '神殿主出入口位置。')
      });
    }
    if (d.warp) {
      var wTitle = en ? (d.warp.label_en || (d.name_en + ' Warp Point')) : (d.warp.label_zh || (d.name_zh + ' · 传送点'));
      list.push({
        kind: 'warp', x: d.warp.x, z: d.warp.z, alt: d.warp.alt, floor: d.warp.floor_est,
        title: wTitle,
        hint: en ? 'Fast-travel point to enter or exit this area.' : '传送点，解锁后可随时传送进出。'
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
      var bg = en ? (d.bossGuide_en || '') : (d.bossGuide_zh || '');
      list.push({
        kind: 'boss', x: d.boss.x, z: d.boss.z, alt: d.boss.alt, floor: d.boss.floor_est,
        label: bn,
        title: bn,
        hint: bg || (en ? ('Defeat ' + bn + ' to clear the temple and awaken the Sage.') : ('击败「' + bn + '」即可通关神殿并唤醒贤者力量。'))
      });
    }
    if (d.gates && d.gates.length) {
      for (var gi = 0; gi < d.gates.length; gi++) {
        var g = d.gates[gi];
        list.push({
          kind: 'gate', subKind: g.kind || 'gate', x: g.x, z: g.z, alt: g.alt, floor: g.floor,
          title: en ? g.title_en : g.title_zh,
          hint: en ? g.hint_en : g.hint_zh
        });
      }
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
      if (lastAutoBand && lastAutoBand.dgnKey === d.key) {
        activeFloor = lastAutoBand.floor;
      } else if (!activeFloor || !d.floors.some(function (f) { return f.key === activeFloor; })) {
        activeFloor = d.defaultFloor;
      }
      updateFloorBar();
    }

    if (!showBlueprint) return;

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

    if (otherMode === 'dim' && d.outlineImg) {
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
    if (!activeDgn || !showIcons) { activeLinkBadges = []; return; }
    var d = activeDgn;
    var view = map.view;
    drawFloorLinks(ctx, map, d);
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
        ctx.globalAlpha = onFl ? 1.0 : 0.28;
        if (it.kind === 'entrance') {
          drawEntranceIcon(ctx, sx, sy, sz, it.dirDeg);
          drawPointLabel(ctx, sx, sy, it.label, '#fde68a', 'rgba(28,16,4,0.94)', sz / 2 + 3);
        } else if (it.kind === 'warp') {
          drawWarpIcon(ctx, sx, sy, sz);
        } else if (it.kind === 'main') {
          drawMainIcon(ctx, sx, sy, sz);
        } else if (it.kind === 'boss') {
          drawBossIcon(ctx, sx, sy, sz);
          if (isBossDone(d)) {
            ctx.save();
            ctx.beginPath(); ctx.arc(sx + sz * 0.34, sy - sz * 0.34, 6.2, 0, Math.PI * 2);
            ctx.fillStyle = '#14532d'; ctx.fill();
            ctx.lineWidth = 1.4; ctx.strokeStyle = '#4ade80'; ctx.stroke();
            ctx.strokeStyle = '#86efac'; ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(sx + sz * 0.34 - 3, sy - sz * 0.34);
            ctx.lineTo(sx + sz * 0.34 - 0.5, sy - sz * 0.34 + 2.5);
            ctx.lineTo(sx + sz * 0.34 + 3.2, sy - sz * 0.34 - 2.2);
            ctx.stroke();
            ctx.restore();
          }
          drawPointLabel(ctx, sx, sy, it.label, '#fecaca', 'rgba(38,8,8,0.94)', sz / 2 + 3);
        } else if (it.kind === 'gate') {
          var gSz = (it.subKind === 'enemy') ? (onFl ? 22 : 16) : (onFl ? 20 : 14);
          drawGateIcon(ctx, sx, sy, gSz, it.subKind);
        } else {
          drawLockIcon(ctx, sx, sy, sz, d.key, it.term.no, isTermDone(it.term.flag));
        }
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

  /* 彻底复用全站统一 #exploreCard（支持就近弹出 / 拖动 / 坐标标签 / ‹ › 切换 / 导航按钮） */
  function closeTermCard() {
    var ec = document.getElementById('exploreCard');
    if (!ec || ec.classList.contains('hidden')) return;
    /* 仅关闭当前为神殿自定义点位（dgn_*）的卡片，避免误关普通探索卡 */
    var totk = window.TOTK;
    var cur = totk && totk.getCurrent ? totk.getCurrent() : null;
    if (cur && cur.id && String(cur.id).indexOf('dgn_') === 0) {
      ec.classList.add('hidden');
    }
  }

  function pointKindLabel(item, en) {
    if (item.kind === 'entrance') return en ? 'Entrance' : '出入口';
    if (item.kind === 'warp') return en ? 'Warp' : '传送点';
    if (item.kind === 'main') return en ? 'Core' : '主控终端';
    if (item.kind === 'boss') return 'BOSS';
    if (item.kind === 'gate') {
      if (item.subKind === 'turntable') return en ? 'Track Turntable' : '轨道转盘开关';
      if (item.subKind === 'switch') return en ? 'Track Switch' : '轨道开关';
      if (item.subKind === 'lift') return en ? 'Rail Lift' : '矿车升降台';
      if (item.subKind === 'torch') return en ? 'Brazier' : '火盆';
      if (item.subKind === 'ladder') return en ? 'Ladder' : '爬梯';
      if (item.subKind === 'enemy') return en ? 'Strong Enemy' : '强敌';
      return en ? 'Gate' : '机关门';
    }
    return en ? 'Lock' : '解谜锁';
  }

  function openPointCard(dgn, item, evt) {
    var totk = window.TOTK;
    if (!totk || !totk.showExploreCard) return;
    var en = isEn();
    var isLock = (item.kind === 'lock' && item.term);
    var isBoss = (item.kind === 'boss');
    var flag = isLock ? item.term.flag : (isBoss ? bossDoneFlag(dgn) : '');
    var isSave = !!(flag && saveTermDone[flag]);
    var done = !!(flag && (saveTermDone[flag] || manualTermDone[flag]));
    var catLabel = (en ? dgn.name_en : dgn.name_zh) + ' · ' + item.floor + ' · ' + pointKindLabel(item, en);

    // 同一神殿内的同类型列表接入标题栏 ‹ › 翻页（锁 1..5 或所有机关点）
    var seqList = isLock ? dgn.terminals.map(function (t) {
      return {
        kind: 'lock', x: t.x, z: t.z, alt: t.alt, floor: t.floor, term: t,
        title: en ? t.title_en : t.title_zh, hint: en ? t.hint_en : t.hint_zh
      };
    }) : [];
    var seqIdx = -1;
    if (isLock) {
      for (var si = 0; si < seqList.length; si++) {
        if (seqList[si].term.flag === item.term.flag) { seqIdx = si; break; }
      }
    }

    var fakeMarker = {
      id: 'dgn_' + dgn.key + '_' + item.kind + '_' + (isLock ? item.term.no : Math.round(item.x)),
      x: item.z,
      y: item.x,
      z: (item.alt != null && !isNaN(item.alt)) ? Math.round(item.alt - 105) : null,
      layer: dgn.layer,
      name: item.title,
      desc: item.hint || '',
      _dgnSeq: (isLock && seqIdx >= 0) ? { kind: 'dgn', list: seqList, idx: seqIdx } : null,
      _dgnStep: (isLock && seqIdx >= 0) ? function (delta) {
        var ni = seqIdx + delta;
        if (ni < 0 || ni >= seqList.length) return;
        var tgt = seqList[ni];
        focusDungeon(dgn.key, tgt.floor, { x: tgt.x, z: tgt.z });
        openPointCard(dgn, tgt, { keepPos: true });
      } : null,
      _refreshCard: function () {
        openPointCard(dgn, item, { keepPos: true });
      }
    };

    var cardOpts = {
      name: item.title,
      cat: catLabel,
      desc: item.hint || '',
      m: fakeMarker,
      custom: true,
      isDone: done,
      evt: (evt && evt.keepPos) ? null : evt,
      keepPos: !!(evt && evt.keepPos),
      onNav: function () {
        if (totk.liveNavTo) totk.liveNavTo(item.title, fakeMarker.x, fakeMarker.y, dgn.layer, pointKindLabel(item, en));
      }
    };
    if (flag) {
      cardOpts.doneDisabled = isSave;
      cardOpts.doneLabel = isSave
        ? (en ? '✓ Completed (Save)' : '✓ 已完成（存档）')
        : (done ? (en ? 'Mark Undone' : '取消完成') : (en ? 'Mark Done' : '标记完成'));
      cardOpts.onCustomDone = function () {
        if (isSave) return;
        if (manualTermDone[flag]) delete manualTermDone[flag];
        else manualTermDone[flag] = true;
        saveJson(LS_MANUAL, manualTermDone);
        openPointCard(dgn, item, { keepPos: true });
        invalidateMap();
      };
    }
    totk.showExploreCard(cardOpts);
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
    var sig = d.key + '|' + activeFloor + '|' + (showBlueprint ? '1' : '0') + '|' + (showIcons ? '1' : '0') + '|' + otherMode + '|' + (isEn() ? 'en' : 'zh');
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
        '" data-fl="' + fl.key + '"><span>' + (fl.label || fl.key) + '</span>' +
        (cnt > 0 ? '<span class="dgn-fb-cnt">' + cnt + '</span>' : '') + '</button>';
    }
    html += '<button type="button" class="dgn-fb-outline' + (showBlueprint ? ' active' : '') +
      '" data-act="blueprint">' + (en ? 'Floors' : '分层') + '</button>';
    html += '<button type="button" class="dgn-fb-outline' + (showIcons ? ' active' : '') +
      '" data-act="icons">' + (en ? 'Pins' : '标点') + '</button>';
    html += '<button type="button" class="dgn-fb-outline' + (otherMode === 'hide' ? ' active' : '') +
      '" data-act="othermode">' + (otherMode === 'hide' ? (en ? 'Only Fl' : '仅本层') : (en ? 'Dim' : '淡显')) + '</button>';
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
          closeTermCard();
          updateFloorBar();
          invalidateMap();
        }
      });
    }
    var bpBtn = el.querySelector('[data-act="blueprint"]');
    if (bpBtn) {
      bpBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        showBlueprint = !showBlueprint;
        lsSet(LS_BLUEPRINT, showBlueprint ? '1' : '0');
        updateFloorBar();
        invalidateMap();
      });
    }
    var icBtn = el.querySelector('[data-act="icons"]');
    if (icBtn) {
      icBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        showIcons = !showIcons;
        lsSet(LS_ICONS, showIcons ? '1' : '0');
        if (!showIcons) { closeTermCard(); if (tipEl) tipEl.hidden = true; }
        updateFloorBar();
        invalidateMap();
      });
    }
    var om = el.querySelector('[data-act="othermode"]');
    if (om) {
      om.addEventListener('click', function (ev) {
        ev.stopPropagation();
        otherMode = (otherMode === 'hide') ? 'dim' : 'hide';
        lsSet(LS_OTHER_MODE, otherMode);
        updateFloorBar();
        invalidateMap();
      });
    }
  }

  /* ---------------- 点击与悬停命中 ---------------- */
  function hitTest(cx, cy) {
    if (!activeDgn || !showIcons) return null;
    var map = window.TOTK && window.TOTK.map;
    if (!map) return null;
    var view = map.view;
    var pts = getInteractivePoints(activeDgn);
    var bestOn = null, bestOnD = 18;
    var bestOff = null, bestOffD = 16;
    for (var i = 0; i < pts.length; i++) {
      var it = pts[i];
      var onFl = (it.floor === activeFloor);
      if (!onFl && otherMode === 'hide') continue;
      var sx = view.x + it.x * view.scale;
      var sy = view.y + it.z * view.scale;
      var dist = Math.hypot(cx - sx, cy - sy);
      if (onFl) {
        if (dist <= bestOnD) { bestOnD = dist; bestOn = it; }
      } else {
        if (dist <= bestOffD) { bestOffD = dist; bestOff = it; }
      }
    }
    return bestOn || bestOff;
  }

  function hitTestAll(cx, cy, onlyCurrentFloor) {
    if (!activeDgn || !showIcons) return [];
    var map = window.TOTK && window.TOTK.map;
    if (!map) return [];
    var view = map.view;
    var pts = getInteractivePoints(activeDgn);
    var onHits = [];
    var offHits = [];
    for (var i = 0; i < pts.length; i++) {
      var it = pts[i];
      var onFl = (it.floor === activeFloor);
      if (!onFl && (otherMode === 'hide' || onlyCurrentFloor)) continue;
      var sx = view.x + it.x * view.scale;
      var sy = view.y + it.z * view.scale;
      var dist = Math.hypot(cx - sx, cy - sy);
      if (dist <= 20) {
        if (onFl) onHits.push({ it: it, score: dist });
        else offHits.push({ it: it, score: dist });
      }
    }
    onHits.sort(function (a, b) { return a.score - b.score; });
    offHits.sort(function (a, b) { return a.score - b.score; });
    // 严格优先本层标点；仅当允许他层兜底且本层无命中时才考虑他层淡显标点
    var chosen = onHits.length ? onHits : (onlyCurrentFloor ? [] : offHits);
    return chosen.map(function (h) { return h.it; });
  }

  function onMapClick(ev, onlyCurrentFloor) {
    if (!activeDgn || !ev || !ev.containerPoint) return false;
    if (showIcons) {
      var lb = hitTestLinkBadge(ev.containerPoint.x, ev.containerPoint.y);
      if (lb && lb.targetFloor && lb.targetFloor !== activeFloor) {
        ev._markerClicked = true;
        if (ev.originalEvent) ev.originalEvent._markerClicked = true;
        activeFloor = lb.targetFloor;
        manualFloorOverride = true;
        manualAnchor = lastAutoBand ? { wx: lastAutoBand.wx, wz: lastAutoBand.wz, alt: lastAutoBand.alt, bandFloor: lastAutoBand.floor } : null;
        updateFloorBar();
        invalidateMap();
        return true;
      }
    }
    var list = hitTestAll(ev.containerPoint.x, ev.containerPoint.y, !!onlyCurrentFloor);
    if (!list.length) return false;
    ev._markerClicked = true;
    if (ev.originalEvent) ev.originalEvent._markerClicked = true;
    if (list.length > 1 && window.TOTK && window.TOTK.showPickEntries) {
      var en = isEn();
      var dgn = activeDgn;
      var entries = list.map(function (it) {
        return {
          name: it.title,
          cat: pointKindLabel(it, en) + ' · ' + it.floor,
          icon: 'assets/icons/' + (it.kind === 'boss' ? 'origin_3845393_70484.png' : 'origin_3845393_70484.png'),
          done: (it.kind === 'lock' && it.term) ? isTermDone(it.term.flag) : (it.kind === 'boss' ? isBossDone(dgn) : false),
          pick: function () {
            if (it.floor !== activeFloor) {
              activeFloor = it.floor;
              manualFloorOverride = true;
              updateFloorBar();
              invalidateMap();
            }
            openPointCard(dgn, it, ev);
          }
        };
      });
      window.TOTK.showPickEntries(entries, ev);
      return true;
    }
    var best = list[0];
    if (best.floor !== activeFloor) {
      activeFloor = best.floor;
      manualFloorOverride = true;
      updateFloorBar();
      invalidateMap();
    }
    openPointCard(activeDgn, best, ev);
    return true;
  }

  function onNativeMove(e) {
    var tip = ensureTip();
    var totk = window.TOTK;
    if (!activeDgn || !showIcons || !totk || !totk.map || !totk.map._canvas) {
      tip.hidden = true;
      return;
    }
    var rect = totk.map._canvas.getBoundingClientRect();
    var cx = e.clientX - rect.left;
    var cy = e.clientY - rect.top;
    var lb = hitTestLinkBadge(cx, cy);
    if (lb) {
      tip.textContent = lb.tip;
      tip.style.left = e.clientX + 'px';
      tip.style.top = (e.clientY - 14) + 'px';
      tip.hidden = false;
      return;
    }
    var best = hitTest(cx, cy);
    if (!best) { tip.hidden = true; return; }
    tip.textContent = best.title + ' · ' + best.floor;
    tip.style.left = e.clientX + 'px';
    tip.style.top = (e.clientY - 14) + 'px';
    tip.hidden = false;
  }

  function onNativeLeave() {
    if (tipEl) tipEl.hidden = true;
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
    manualAnchor = (lastAutoBand && lastAutoBand.dgnKey === d.key)
      ? { wx: lastAutoBand.wx, wz: lastAutoBand.wz, alt: lastAutoBand.alt, bandFloor: lastAutoBand.floor }
      : null;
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
      '<a href="javascript:void(0)" class="dgn-cs-jump" data-dgn-jump="' + d.key + '">' +
        (en ? 'Open Floor Map' : '进入分层地图') + '</a>' +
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
      var dropLabel = (en && window.I18N && window.I18N.nameOf && ch.drop_zh)
        ? (window.I18N.nameOf(ch.drop_zh) || ch.drop_zh || ch.drop)
        : (ch.drop_zh || ch.drop);
      html += '<button type="button" class="dgn-cs-item' + (cd ? ' done' : '') + '" data-dgn-chest="' + c + '">' +
        '<span class="dgn-cs-no chest">' + (cd ? '✓' : (en ? 'C' : '箱')) + '</span>' +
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
        if (oc && window.TOTK) {
          if (window.TOTK.openChestDetail) window.TOTK.openChestDetail(oc, null);
          else if (window.TOTK.openDetail) window.TOTK.openDetail(oc);
        }
      });
    }
  }

  /* ---------------- 存档同步（ROMFS 实证：Bool / BoolArray 位图 / 主线阶段哈希） ---------------- */
  var BOOL_ARRAY_TERM_MAP = {
    LargeDungeonWind_Terminal_1: { arr: 0xafa587fb, bit: 0 },
    LargeDungeonWind_Terminal_2: { arr: 0xafa587fb, bit: 1 },
    LargeDungeonWind_Terminal_3: { arr: 0xafa587fb, bit: 2 },
    LargeDungeonWind_Terminal_4: { arr: 0xafa587fb, bit: 3 },
    LargeDungeonWind_Terminal_5: { arr: 0xafa587fb, bit: 4 },
    LargeDungeonFire_Terminal_1: { arr: 0xd75e52e7, bit: 0 },
    LargeDungeonFire_Terminal_2: { arr: 0xd75e52e7, bit: 1 },
    LargeDungeonFire_Terminal_3: { arr: 0xd75e52e7, bit: 2 },
    LargeDungeonFire_Terminal_4: { arr: 0xd75e52e7, bit: 3 },
    LargeDungeonFire_Terminal_5: { arr: 0xd75e52e7, bit: 4 }
  };

  var QUEST_AFTER_TERM_MAP = {
    SageOfGerudo_IsAfter_DungeonStart_Exp: { quest: 'SageOfGerudo', afterStage: 'DungeonStart' },
    HyruleCastleIncident_IsAfter_ResearchCastle_Exp: { quest: 'HyruleCastleIncident', afterStage: 'ResearchCastle' }
  };

  var BOSS_STAGE_RULE = {
    wind: { quest: 'SageOfWind', minStage: 'DefeatBoss' },
    fire: { quest: 'SageOfFire', minStage: 'DefeatBoss' },
    water: { quest: 'SageOfZora', minStage: 'DefeatBoss' },
    thunder: { quest: 'SageOfGerudo', minStage: 'DungeonBossDead' },
    castle: { quest: 'HyruleCastleIncident', minStage: 'DefeatBlackZelda' }
  };

  function readBoolArrayBit(parsed, arrHash, idx) {
    if (!parsed || !parsed.hashes || !parsed.dv) return false;
    var ptr = parsed.hashes[arrHash >>> 0];
    if (ptr === undefined || ptr <= 0 || ptr + 8 > parsed.dv.byteLength) return false;
    var cnt = parsed.dv.getUint32(ptr, true);
    if (idx < 0 || idx >= cnt) return false;
    var wordOff = ptr + 4 + ((idx >>> 5) * 4);
    if (wordOff + 4 > parsed.dv.byteLength) return false;
    var word = parsed.dv.getUint32(wordOff, true);
    return ((word >>> (idx & 31)) & 1) === 1;
  }

  function questStageNeedIdx(questKey, stageName) {
    var ts = window.TOTK_TASK_SAVE;
    var entry = ts && ts[questKey];
    var stages = entry && entry.stages;
    if (!Array.isArray(stages)) return -1;
    return stages.indexOf(stageName);
  }

  function questAtLeast(qMap, questKey, stageName) {
    var q = qMap && qMap[questKey];
    if (!q) return false;
    if (q.done) return true;
    var need = questStageNeedIdx(questKey, stageName);
    return need >= 0 && q.idx >= need;
  }

  function questAfter(qMap, questKey, stageName) {
    var q = qMap && qMap[questKey];
    if (!q) return false;
    if (q.done) return true;
    var need = questStageNeedIdx(questKey, stageName);
    return need >= 0 && q.idx > need;
  }

  function syncFromSave(parsed) {
    if (!parsed || !parsed.hashes || typeof hash !== 'function') return;
    var qMap = (window.TOTKSaveParser && typeof window.TOTKSaveParser.questDone === 'function')
      ? window.TOTKSaveParser.questDone(parsed) : {};
    var next = {};
    for (var i = 0; i < DUNGEONS.length; i++) {
      var d = DUNGEONS[i];
      var terms = d.terminals;
      for (var j = 0; j < terms.length; j++) {
        var flag = terms[j].flag;
        var ba = BOOL_ARRAY_TERM_MAP[flag];
        var qa = QUEST_AFTER_TERM_MAP[flag];
        if (ba) {
          if (readBoolArrayBit(parsed, ba.arr, ba.bit)) next[flag] = true;
        } else if (qa) {
          if (questAfter(qMap, qa.quest, qa.afterStage)) next[flag] = true;
        } else if (parsed.hashes[hash(flag) >>> 0] === 1) {
          next[flag] = true;
        }
      }
      var bf = bossDoneFlag(d);
      var rule = BOSS_STAGE_RULE[d.key];
      if (bf) {
        if (rule) {
          if (questAtLeast(qMap, rule.quest, rule.minStage)) next[bf] = true;
        } else if (parsed.hashes[hash(bf) >>> 0] === 1) {
          next[bf] = true;
        }
      }
    }
    saveTermDone = next;
    saveJson(LS_SAVE, saveTermDone);
    invalidateMap();
    var cur = window.TOTK && window.TOTK.state && window.TOTK.state.current;
    if (cur && typeof cur._refreshCard === 'function' && String(cur.id || '').indexOf('dgn_') === 0) {
      cur._refreshCard();
    }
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

  /* 精确三维盒判定（用于海拉鲁城堡等与地表重叠的立体结构）：
   * floorBoxes 格式：[cx, cz, hx, hz, ryRad, altMin, altMax, floorKey]
   * 已按优先级（B3F → B2F → B1F → 1F，同层小体积优先）排序，绝不单靠高度误触发 */
  function resolveFloorBy3DBoxes(d, wx, wz, alt, curFloor) {
    var boxes = d && d.floorBoxes;
    if (!boxes || !boxes.length) return null;
    var firstHit = null;
    var curMatch = false;
    var curHyst = false;
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      var dx = wx - b[0], dz = wz - b[1];
      var c = Math.cos(b[4]), s = Math.sin(b[4]);
      var rx = dx * c - dz * s;
      var rz = dx * s + dz * c;
      if (Math.abs(rx) <= b[2] && Math.abs(rz) <= b[3]) {
        if (alt >= b[5] && alt <= b[6]) {
          if (!firstHit) firstHit = b[7];
          if (curFloor && b[7] === curFloor) { curMatch = true; break; }
        } else if (curFloor && b[7] === curFloor && alt >= b[5] - 1.5 && alt <= b[6] + 1.5) {
          curHyst = true;
        }
      }
    }
    if (curMatch) return curFloor;
    if (firstHit) return firstHit;
    return curHyst ? curFloor : null;
  }

  function onPlayerPos(wx, wz, alt, layer) {
    var hitDgn = null;
    var boxFloor = null;
    for (var i = 0; i < DUNGEONS.length; i++) {
      var d = DUNGEONS[i];
      if (d.layer !== layer) continue;
      var curFl = (lastAutoBand && lastAutoBand.dgnKey === d.key)
        ? lastAutoBand.floor
        : ((activeDgn === d) ? activeFloor : null);
      if (d.floorBoxes && d.floorBoxes.length) {
        var bf = resolveFloorBy3DBoxes(d, wx, wz, alt, curFl);
        if (bf) { hitDgn = d; boxFloor = bf; break; }
        continue;
      }
      var rad = d.sizeM * 0.55;
      if (Math.abs(wx - d.cx) <= rad && Math.abs(wz - d.cz) <= rad) { hitDgn = d; break; }
    }
    if (!hitDgn) {
      lastAutoBand = null;
      return;
    }
    var prevFl = (lastAutoBand && lastAutoBand.dgnKey === hitDgn.key)
      ? lastAutoBand.floor
      : ((activeDgn === hitDgn) ? activeFloor : hitDgn.defaultFloor);
    var targetFl = boxFloor || resolveFloorWithHysteresis(hitDgn, alt, prevFl);
    lastAutoBand = { dgnKey: hitDgn.key, wx: wx, wz: wz, alt: alt, floor: targetFl };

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

    var viewDgn = detectActiveDungeon();
    if (viewDgn !== hitDgn) return; // 视野未对准该神殿时不抢写 activeDgn，杜绝楼层栏闪烁与缓存抖动

    if (activeDgn !== hitDgn || activeFloor !== targetFl) {
      activeDgn = hitDgn;
      activeFloor = targetFl;
      closeTermCard();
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
    var mapEl = totk.map._canvas || (totk.map.getContainer && totk.map.getContainer()) || document.getElementById('map');
    if (mapEl) {
      mapEl.addEventListener('mousemove', onNativeMove);
      mapEl.addEventListener('mouseleave', onNativeLeave);
    }
    if (window.I18N && typeof window.I18N.onChange === 'function') {
      window.I18N.onChange(function () {
        lastRenderSig = '';
        updateFloorBar();
        invalidateMap();
      });
    }
    totk.map.on('zoomend moveend', function () {
      var d = detectActiveDungeon();
      if (d !== activeDgn) {
        activeDgn = d;
        manualFloorOverride = false;
        manualAnchor = null;
        if (d) {
          if (lastAutoBand && lastAutoBand.dgnKey === d.key) {
            activeFloor = lastAutoBand.floor;
          } else if (!activeFloor || !d.floors.some(function (f) { return f.key === activeFloor; })) {
            activeFloor = d.defaultFloor;
          }
        }
        updateFloorBar();
        invalidateMap();
      }
    });
  }

  window.TOTK_DUNGEON_LAYER = {
    getDungeonByMarker: getDungeonByMarker,
    getDungeonByKey: getDungeonByKey,
    shouldHideMarker: shouldHideMarker,
    getChestRenderState: getChestRenderState,
    getMarkerRenderState: getMarkerRenderState,
    getMarkerDungeonInfo: getMarkerDungeonInfo,
    getAreaRenderState: getAreaRenderState,
    getIconBoxes: getIconBoxes,
    focusDungeon: focusDungeon,
    renderCardSection: renderCardSection,
    bindCardSection: bindCardSection,
    syncFromSave: syncFromSave,
    onPlayerPos: onPlayerPos,
    handleMapClick: onMapClick,
    getActiveFloor: function () { return activeFloor; },
    getActiveDungeon: function () { return activeDgn; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  else attach();
})();
