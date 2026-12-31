/* ============ TOTKMAP · 实时定位 + 导航面板（V1.8.0 M2） ============
 *
 * 对接本地定位服务（totknavi，端口 8766）：
 *   GET  /pos     玩家位置 + 目标（600ms 轮询）
 *   POST /target  设置 / 清除导航目标（含 layer，判断是否跨层）
 *
 * 坐标：/pos 的 mx/my = Leaflet latlng = (Z, X)；Z 北负南正（与游戏地图一致），X 东正
 * 能力：
 *   1. 玩家红点 + 移动轨迹（会话内，不保存路线）
 *   2. 目标金色引导线 + 距离（游戏单位 ≈ m）
 *   3. 跟随玩家 Z 自动切层（天空 / 地上 / 地底），不跨层
 *   4. 导航面板：状态 / 目标 / 距离 / 到达提示 / 暂停 / 结束 / 清除目标 /
 *      到达阈值（可调）/ 自动切层开关 / 视图跟随
 *   5. 服务离线时静默降级，普通地图功能不受影响
 */
(function () {
  'use strict';

  /* V2.4.1 手机防息屏（双层 + 手势续命）：
   * ① Screen Wake Lock —— secure context（localhost / https 隧道）标准 API；Android Chrome /
   *    iOS 16.4+ Safari 生效，**无需用户手势**，页面加载即请求，回前台自动续（visibilitychange 可用）；
   * ② 静音视频保亮降级 —— 局域网 http（非 secure context）时 wakeLock 不可用 → 播放 keep_awake.mp4。
   *    ★ V2.4.1 修正：视频改 1px 可见（index.html），并借用户手势续播 —— Chrome Android 会挂起
   *      display:none 的隐藏视频（V2.4.0 版约 5 分钟息屏的可疑主因），且部分浏览器要求手势内 play。
   * 手势事件里再 enable 一次 = NoSleep.js 同款「必须在用户手势中激活」策略的兜底。 */
  (function wakeLockKeeper() {
    var sentinel = null;
    function keepOn() {
      try {
        if ('wakeLock' in navigator && navigator.wakeLock) {
          navigator.wakeLock.request('screen').then(function (s) {
            sentinel = s;
            s.addEventListener('release', function () { sentinel = null; });
          }).catch(function () {});
        }
      } catch (e) {}
    }
    function onGesture() {
      if (sentinel == null && 'wakeLock' in navigator) keepOn();
    }
    document.addEventListener('pointerdown', onGesture, true);
    document.addEventListener('touchstart', onGesture, { passive: true, capture: true });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') keepOn();
    });
    keepOn();
  })();

  /* V2.4.0 手机镜像：/botw/ 镜像页（手机/iPad 同 WiFi 访问，host=PC 局域网 IP，或 V2.4.1 https 隧道）
   * → 同源 location.origin；其余（PC 本机打开、在线站导航跳转 https://totk.yalin.site/?follow=1）→
   * 保持旧版写死 http://127.0.0.1:8766 跨域连本机 totknavi。
   * ★ 2026-10-09 真机实测回退：不能用「非本机即同源」判定 —— 导航跳转打开的是在线站，
   *   同源判定会把 API 指到在线站自身（无 /pos）→ 定位失效（红点错/不跟随）。
   *   回归最初逻辑：只有 /botw/ 镜像页走同源，其余一律 127.0.0.1:8766。
   * ★ V2.4.1：放开 protocol 限制（去掉了 === 'http:'）—— /botw/ 前缀只有 totknavi 静态托管会挂
   *   （在线站部署在根路径，不会命中），https 隧道（cloudflared）同样由 totknavi 托管 /botw/，
   *   必须同源，否则隧道页定位连到 127.0.0.1 失效。 */
  var LIVE_API = (location.pathname.indexOf('/botw/') === 0)
    ? location.origin : 'http://127.0.0.1:8766';
  var LS_FOLLOW = 'totkmap.live.follow.v1';
  var LS_AUTOLAYER = 'totkmap.live.autolayer.v1';
  var LS_ARRIVE = 'totkmap.live.arrive.v1';
  var LS_HOLD = 'totkmap.live.hold.v1';
  var ARRIVE_DEF = 30;                 // 到达阈值：游戏单位 ≈ m（可调）
  var HOLD_DEF = 2;                    // 到达停留自动标记：秒（0-10，0=到达即标，面板可调）
  var LAYER_NAME = { 18: '地上', 19: '地下', 20: '天空' };

  var map = null, T = null;
  var pos = { online: false, mx: null, my: null, gx: 0, gy: 0, gz: 0,
              layer: 18, verified: false, source: '-' };
  var target = null;                  // {x,y,name,type,layer} 服务端目标
  var follow = false, followDrifted = false, driftPos = null, autoLayer = true, arriveM = ARRIVE_DEF, holdSec = HOLD_DEF, paused = false;
  var lastProgGen = null, lastProgFetch = 0, progFetching = false;   // 存档进度代次（服务端 /pos.progressGen）
  var lastManualGen = -1, lastManualFetch = 0, manualSyncInit = false, manualFetching = false; // 手动标记代次（/pos.manualMarksGen）
  var lastUiPrefsGen = -1, lastUiPrefsFetch = 0, uiPrefsInit = false, uiPrefsFetching = false, uiPrefsPushTimer = null, applyingUiPrefs = false;
  var isMiniWindow = /[?&]mini=1(?:&|$)/.test(location.search);
  var isUiPrefsReceiver = isMiniWindow;
  var uiPrefsSyncEnabled = (function () {
    if (/[?&]sync=0(?:&|$)/.test(location.search)) return false;
    if (/[?&]sync=1(?:&|$)/.test(location.search)) return true;
    try { return localStorage.getItem('totkmap.syncDisplay.v1') !== '0'; } catch (e) { return true; }
  })();
  var mirrorShown = false, lastLanUrl = '';      // V2.4.0 手机镜像面板状态 / 服务端 lanUrl
  var arrivedShown = false;
  var singleCardArrived = false;                 // 单点导航 100m 自动弹卡状态
  var lastTargetSetTS = 0;                       // 前端最近一次设置/清除目标的时间戳（防轮询旧 /pos 覆盖）
  var layerLock = null;                        // 临时手动查看层：null=自动，18/19/20=临时查看该层（角色移动>=2.5m/跨层/点回本层自动恢复）
  var layerDriftPos = null;                    // 手动切层瞬间记录的玩家位置（同 followDrifted 机制）
  var lastMX = null, lastMY = null;            // 上一采样位置
  var lastLayer = null;                        // 上一采样层
  var autoLayerWarned = false;                 // 自动切层关闭提示（只提示一次）
  var teleportTS = 0;                           // 最近一次传送解锁时间戳（抑制紧随的切层 toast）

  /* ★ 2026-11-01 图层判定（双保险）：
   * 服务端有 layer 则 100% 信任服务端；若服务端只传裸坐标 (layer==null)，
   * 前端直接基于 TOTK_AREA_SKY 多边形 + TOTK_MARKERS 3D点云进行四级漏斗判定。 */
  function inClientSkyPoly(x, y) {
    var polys = window.TOTK_AREA_SKY;
    if (!polys || !polys.length) return false;
    for (var i = 0; i < polys.length; i++) {
      var rings = polys[i].rings;
      if (!rings) continue;
      for (var r = 0; r < rings.length; r++) {
        var pts = rings[r];
        var inside = false;
        for (var j = 0, k = pts.length - 1; j < pts.length; k = j++) {
          var xi = pts[j][0], yi = pts[j][1];
          var xk = pts[k][0], yk = pts[k][1];
          if (((yi > y) !== (yk > y)) && (x < (xk - xi) * (y - yi) / (yk - yi) + xi)) {
            inside = !inside;
          }
        }
        if (inside) return true;
      }
    }
    return false;
  }

  function nearestClientMarker(wx, wz, h, maxDist) {
    var mks = window.TOTK_MARKERS;
    if (!mks || !mks.length) return null;
    var bestD2 = maxDist * maxDist;
    var best = null;
    for (var i = 0; i < mks.length; i++) {
      var m = mks[i];
      if (m.z == null) continue;
      var dx = m.y - wx;
      var dz = m.x - wz;
      var dh = m.z - h;
      var d2 = dx*dx + dz*dz + dh*dh;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = m;
      }
    }
    return best;
  }

  function calcClientLayer(gx, gy, gz) {
    var h = gz;
    var wx = gx;
    var wz = -gy;

    if (h >= 400.0) {
      // 1. 身边 250m 内最近的 3D 标点优先裁决（区分高海拔雪山顶 layer=18 与低空空岛 layer=20）
      var mRes = nearestClientMarker(wx, wz, h, 250.0);
      if (mRes && mRes.layer === 20) return 20;
      if (mRes && mRes.layer === 18) return 18;
      // 2. 高于海拉鲁地表最高山峰（~750m），高空空岛与跨岛飞行稳归天空 20
      if (h >= 750.0) return 20;
      // 3. 400~750m 命中空岛多边形边界（TOTK_AREA_SKY 坐标轴为地图序 [wz, wx]）
      if (inClientSkyPoly(wz, wx)) return 20;
      // 4. 其余跳离空岛下坠或高海拔地表归地上 18
      return 18;
    }

    if (h <= -150.0) {
      if (h < -250.0) return 19;
      var mResU = nearestClientMarker(wx, wz, h, 250.0);
      if (mResU && mResU.layer === 19) return 19;
      return 18;
    }

    return 18;
  }

  /* 前端神庙入口防漂移兜底（复用 TOTK_MARKERS 的 152 座神庙 + 15 座鸟望台，不依赖后端 data/shrine_entrances.json） */
  var _shrineLandmarks = null;
  var _towerLandmarks = null;
  var clientShrineHold = null;
  var prevRawPos = null;

  function ensureShrineLandmarks() {
    if (_shrineLandmarks) return;
    var mks = window.TOTK_MARKERS;
    if (!Array.isArray(mks) || !mks.length) return;
    _shrineLandmarks = [];
    _towerLandmarks = [];
    for (var i = 0; i < mks.length; i++) {
      var m = mks[i];
      if (m.cat === 63 || m.cat === 109) _shrineLandmarks.push(m);
      else if (m.cat === 62) _towerLandmarks.push(m);
    }
  }
  function nearLandmark2D(mx, my, list, radius) {
    if (!list || !list.length) return null;
    var r2 = radius * radius;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var dx = m.x - mx, dy = m.y - my;
      if (dx * dx + dy * dy <= r2) return m;
    }
    return null;
  }
  function isClientShrineScale(gx, gy, gz) {
    return Math.abs(gx) < 450 && Math.abs(gy) < 450 && Math.abs(gz) < 800;
  }
  function applyClientShrineHold(raw) {
    if (raw.source === 'shrine') {
      clientShrineHold = null;
      return raw;
    }
    ensureShrineLandmarks();
    var inScale = isClientShrineScale(raw.gx, raw.gy, raw.gz);
    if (clientShrineHold) {
      var dEnt = Math.hypot(raw.mx - clientShrineHold.mx, raw.my - clientShrineHold.my, raw.gz - clientShrineHold.gz);
      if (!inScale || dEnt < 35 || nearLandmark2D(raw.mx, raw.my, _shrineLandmarks, 45) || nearLandmark2D(raw.mx, raw.my, _towerLandmarks, 60)) {
        clientShrineHold = null;
        prevRawPos = raw;
        return raw;
      }
      return clientShrineHold;
    }
    if (inScale && prevRawPos) {
      var jump = Math.hypot(raw.mx - prevRawPos.mx, raw.my - prevRawPos.my, raw.gz - prevRawPos.gz);
      if (jump > 100 && nearLandmark2D(prevRawPos.mx, prevRawPos.my, _shrineLandmarks, 45) &&
          !nearLandmark2D(raw.mx, raw.my, _shrineLandmarks, 45) &&
          !nearLandmark2D(raw.mx, raw.my, _towerLandmarks, 60)) {
        clientShrineHold = {
          mx: prevRawPos.mx, my: prevRawPos.my,
          gx: prevRawPos.gx, gy: prevRawPos.gy, gz: prevRawPos.gz,
          source: 'shrine'
        };
        return clientShrineHold;
      }
    }
    prevRawPos = raw;
    return raw;
  }

  var trail = [];
  var lastPosKey = null;
  var lastDrawKey = '';
  var offlineStreak = 0;              // 连续离线轮询数（≥2 才清实时图层，防抖动）

  /* ---------------- 角色方向箭头（移植自 BOTWmap xnavi v3.1.1 现款） ----------------
   * 纯前端位移推算（不读游戏内角度，避免历史定位失效问题）：
   * heading = atan2(东向位移, 北向位移)，0°=北顺时针（罗盘角，箭头 SVG 基准朝北直接 rotate）。
   * 位移 <0.8px 不算（防微抖）、>120px 不算（防传送跳变）；
   * 每拍向目标角靠近 45%（最短弧）。
   * ★ heading 保持连续累积（不做 %360 归零）：取模会让角度从 359.x 跳回 0.x，
   *   CSS transition 插值走 358° 大圈 —— 表现为箭头"乱转"，2026-10-17 实测修复。
   * 断线 ≥5 次清空回退圆点。静止保持上次方向（老大 2026-10-17 拍板）。 */
  var heading = null;                 // 当前目标角色朝向（度，罗盘角 0=北顺时针；null=无朝向）
  var camFacing = null;               // 相机视野朝向（度，罗盘角 0=北顺时针；来自 /pos.camFacing，缺失回退 heading）
  var hdLastX = null, hdLastY = null; // 位移推算用的上一帧位置（与传送检测的 lastMX 分开）

  /* ---------------- 60Hz 解耦渲染与时间步长 dt 指数平滑（移植自 BOTWmap v1.8.0） ---------------- */
  var SMOOTH_RATE = 14;               // 帧率无关指数收敛速度（约 150ms 贴合）
  var smooth = {
    hasPos: false,
    mx: 0, my: 0,
    targetMx: 0, targetMy: 0,
    heading: null, targetHeading: null,
    camFacing: null, targetCamFacing: null,
    rafId: 0,
    lastStepAt: 0,
    lastDrawAt: 0,
    followActive: false
  };

  function lerpAngleDeg(cur, tgt, alpha) {
    var diff = ((tgt - cur + 540) % 360 + 360) % 360 - 180;
    return ((cur + diff * alpha) % 360 + 360) % 360;
  }

  function angleDiffAbs(a, b) {
    if (a == null || b == null) return 0;
    var d = ((b - a + 540) % 360 + 360) % 360 - 180;
    return d < 0 ? -d : d;
  }

  /* V2.6.0：轨迹显示开关（设置面板三选项）；隐藏时不绘制轨迹线，采样仍在继续 */
  function trailShowOn() {
    var s = window.TOTK_SETTINGS;
    return !s || s.trailShow !== false;
  }

  /* Canvas 顶层动态覆盖层绘制器（仅由 map.draw({ dynamicOnly: true }) 触发，0 静态重建） */
  function drawLiveOverlay(ctx, mapInst) {
    if (!pos.located || !smooth.hasPos) return;
    var view = mapInst.view;
    var px = view.x + smooth.my * view.scale;
    var py = view.y + smooth.mx * view.scale;

    /* 1. 红色虚线移动轨迹 */
    if (trailShowOn() && trail.length >= 1) {
      ctx.save();
      ctx.beginPath();
      for (var i = 0; i < trail.length; i++) {
        var tx = view.x + trail[i][1] * view.scale;
        var ty = view.y + trail[i][0] * view.scale;
        if (i === 0) ctx.moveTo(tx, ty); else ctx.lineTo(tx, ty);
      }
      ctx.lineTo(px, py);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(255, 90, 90, 0.55)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    /* 2. 目标金色虚线引导线 + 距离胶囊（不跨层） */
    if (target && pos.online && (!target.layer || target.layer === renderLayer())) {
      var gx = view.x + target.y * view.scale;
      var gy = view.y + target.x * view.scale;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(gx, gy);
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = 'rgba(255, 183, 3, 0.92)';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      var d = distToTarget();
      if (d != null && isFinite(d)) {
        var txt = Math.round(d) + 'm';
        ctx.save();
        ctx.font = '700 11px Consolas, "PingFang SC", sans-serif';
        var tw = ctx.measureText(txt).width;
        var bw = tw + 10, bh = 16;
        var bx = px - bw / 2, by = py + 14;
        ctx.fillStyle = 'rgba(12, 16, 14, 0.82)';
        ctx.strokeStyle = 'rgba(255, 183, 3, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 4) : ctx.rect(bx, by, bw, bh);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffd166';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, px, by + bh / 2 + 0.5);
        ctx.restore();
      }
    }

    /* 3. 视野扇形锥 + 导航箭头（罗盘角 0=北 → Canvas 角 0=东，统一 -90°） */
    var canvasHd = (typeof smooth.heading === 'number' && isFinite(smooth.heading))
      ? (smooth.heading - 90) : null;
    var rawFov = (typeof smooth.camFacing === 'number' && isFinite(smooth.camFacing))
      ? smooth.camFacing : smooth.heading;
    var canvasFov = (typeof rawFov === 'number' && isFinite(rawFov))
      ? (rawFov - 90) : null;

    if (window.TOTK_ADV && typeof window.TOTK_ADV.drawPlayer === 'function') {
      window.TOTK_ADV.drawPlayer(ctx, px, py, {
        verified: pos.verified,
        heading: canvasHd,
        fovAngle: canvasFov
      });
    } else {
      ctx.save();
      ctx.fillStyle = '#ff3b3b';
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();
    }
  }

  function wakeRenderLoop() {
    if (smooth.rafId || !map) return;
    smooth.lastStepAt = 0;
    smooth.rafId = requestAnimationFrame(renderLoopStep);
  }

  function renderLoopStep(now) {
    smooth.rafId = 0;
    if (!map || !pos.located || !smooth.hasPos) return;

    var fps = (window.TOTK_ADV && window.TOTK_ADV.getFpsCap) ? window.TOTK_ADV.getFpsCap() : 60;
    var minFrameMs = fps > 0 ? (1000 / fps) * 0.92 : 0;
    if (minFrameMs > 0 && smooth.lastDrawAt && (now - smooth.lastDrawAt) < minFrameMs) {
      smooth.rafId = requestAnimationFrame(renderLoopStep);
      return;
    }

    var dt = smooth.lastStepAt
      ? Math.min(0.1, Math.max(0.008, (now - smooth.lastStepAt) / 1000))
      : (1 / 60);
    smooth.lastStepAt = now;
    smooth.lastDrawAt = now;

    var alpha = 1 - Math.exp(-SMOOTH_RATE * dt);
    smooth.mx += (smooth.targetMx - smooth.mx) * alpha;
    smooth.my += (smooth.targetMy - smooth.my) * alpha;

    if (smooth.targetHeading != null) {
      smooth.heading = (smooth.heading == null)
        ? smooth.targetHeading
        : lerpAngleDeg(smooth.heading, smooth.targetHeading, alpha);
    }
    if (smooth.targetCamFacing != null) {
      smooth.camFacing = (smooth.camFacing == null)
        ? smooth.targetCamFacing
        : lerpAngleDeg(smooth.camFacing, smooth.targetCamFacing, alpha);
    }

    /* 平滑视图跟随（在 rAF 中同帧平移 view，彻底消灭 panTo 300ms 拉扯） */
    var followMoving = false;
    if (follow && !followDrifted && !paused && !map._isDragging && !map._flyRaf && smooth.followActive) {
      var view = map.view;
      var px = view.x + smooth.my * view.scale;
      var py = view.y + smooth.mx * view.scale;
      var cx = map._w / 2, cy = getFollowAnchorY();
      var dx = cx - px, dy = cy - py;
      if (Math.abs(dx) > 0.35 || Math.abs(dy) > 0.35) {
        view.x += dx * alpha;
        view.y += dy * alpha;
        map._syncCenterFromView();
        followMoving = (Math.abs(dx) > 0.8 || Math.abs(dy) > 0.8);
      } else {
        smooth.followActive = false;
      }
    }

    map.draw({ dynamicOnly: true });

    /* 静止自动休眠：位置误差 < 0.05px 且角度误差 < 0.2° 且无需跟随平移时停止 rAF（0 功耗） */
    var scale = map.view.scale || 1;
    var posErrPx = Math.hypot((smooth.targetMy - smooth.my) * scale, (smooth.targetMx - smooth.mx) * scale);
    var hdErr = angleDiffAbs(smooth.heading, smooth.targetHeading);
    var camErr = angleDiffAbs(smooth.camFacing, smooth.targetCamFacing);
    if (posErrPx >= 0.05 || hdErr >= 0.2 || camErr >= 0.2 || followMoving) {
      smooth.rafId = requestAnimationFrame(renderLoopStep);
    }
  }

  /* ---------------- 面板元素 ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var panel = null;

  function lsGet(k, def) { try { var v = localStorage.getItem(k); return v === null ? def : v; } catch (e) { return def; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var lastTargetMeta = null;
  function resolveTargetZ(t) {
    if (!t || typeof t.x !== 'number' || typeof t.y !== 'number') return null;
    if (t.z != null && !isNaN(t.z)) return Number(t.z);
    if (lastTargetMeta && Math.abs(t.x - lastTargetMeta.x) < 0.05 && Math.abs(t.y - lastTargetMeta.y) < 0.05 && lastTargetMeta.z != null) {
      return lastTargetMeta.z;
    }
    var ms = window.TOTK_MARKERS || [];
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i];
      if (Math.abs(m.x - t.x) < 0.05 && Math.abs(m.y - t.y) < 0.05 && m.z != null) {
        lastTargetMeta = { x: t.x, y: t.y, z: Number(m.z) };
        return Number(m.z);
      }
    }
    var cs = window.TOTK_CHESTS_OFFICIAL || [];
    for (var j = 0; j < cs.length; j++) {
      var c = cs[j];
      if (Math.abs(c.z - t.x) < 0.05 && Math.abs(c.x - t.y) < 0.05 && c.altitude_y != null) {
        lastTargetMeta = { x: t.x, y: t.y, z: Number(c.altitude_y) };
        return Number(c.altitude_y);
      }
    }
    return null;
  }

  function distToTarget() {
    if (!target || pos.mx == null) return null;
    var dx = target.x - pos.mx;
    var dy = target.y - pos.my;
    var tz = resolveTargetZ(target);
    var dz = (tz != null && pos.gz != null) ? (tz - pos.gz) : 0;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  /* ---------------- 状态 / 面板 ---------------- */
  function setStatus() {
    if (!panel) return;
    var rl = renderLayer();
    var el = $('npStatus');
    if (!el) return;
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    var txt, cls;
    if (!pos.online) { txt = isEn ? '● Offline' : '● 离线'; cls = 'off'; }
    else if (!pos.located) { txt = isEn ? '◐ Locating… (enters game to resume)' : '◐ 定位中…（进入游戏后恢复）'; cls = 'warn'; }
    else if (!pos.verified) { txt = isEn ? '◐ Locating… Move character to confirm' : '◐ 定位中… 移动角色确认'; cls = 'warn'; }
    else { txt = isEn ? '● Located' : '● 已定位'; cls = 'on'; }
    if (paused) { txt = isEn ? '⏸ Paused' : '⏸ 已暂停'; cls = 'paused'; }
    if (el.textContent !== txt || el.className.indexOf(cls) < 0) {
      el.textContent = txt;
      el.className = 'np-status ' + cls;
    }
    var posEl = $('npPos');
    if (posEl) {
      var lName = isEn ? window.I18N.t('layer.' + (rl === 20 ? 'sky' : rl === 19 ? 'depths' : 'surface')) : LAYER_NAME[rl];
      var hudX = Math.round(pos.my);
      var hudY = Math.round(-pos.mx);
      var hudZ = Math.round(pos.gz);
      var s = pos.located
        ? (hudX + ', ' + hudY + ', ' + hudZ + ' · ' + lName + (layerLock != null ? ' 🔒' : ''))
        : (pos.online ? (isEn ? 'Coords -- (waiting for player)' : '位置 --（等待玩家位置）')
                      : (isEn ? 'Coords -- (service not connected)' : '位置 --（未连接定位服务）'));
      if (posEl.textContent !== s) posEl.textContent = s;
    }
    var tEl = $('npTargetRow');
    if (tEl) {
      var ts = isEn ? 'Target: Not set' : '目标：未设置';
      if (target && target.name) {
        var d = distToTarget();
        var cross = (target.layer && target.layer !== rl);
        var targetName = isEn ? (window.I18N.nameOf(target.name) || target.name) : target.name;
        var targetType = target.type ? (isEn ? (window.I18N.catOf(target.type) || target.type) : target.type) : '';
        ts = isEn ? ('Target: ' + targetName + (targetType ? ' (' + targetType + ')' : ''))
                  : ('目标：' + target.name + (target.type ? '（' + target.type + '）' : ''));
        if (cross) {
          var tLayerName = isEn ? window.I18N.t('layer.' + (target.layer === 20 ? 'sky' : target.layer === 19 ? 'depths' : 'surface')) : LAYER_NAME[target.layer];
          ts += isEn ? (' · On ' + tLayerName + ' layer, click layer button to switch') : (' · 在' + LAYER_NAME[target.layer] + '层，点击左侧层按钮切换');
        } else if (d != null) {
          ts += isEn ? (' · Dist ' + Math.round(d) + 'm') : (' · 距离 ' + Math.round(d) + 'm');
        }
      }
      if (tEl.textContent !== ts) tEl.textContent = ts;
    }
    var aEl = $('npArrive');
    if (aEl) aEl.classList.toggle('hidden', !arrivedShown || paused);
  }

  function tr(key, fb, args) {
    var s = (window.I18N && typeof window.I18N.t === 'function') ? window.I18N.t(key, fb) : fb;
    if (args && args.length) {
      for (var i = 0; i < args.length; i++) s = String(s).replace('{' + i + '}', args[i]);
    }
    return s;
  }
  function toast(msg) {
    if (T && T.state) {
      // 复用 app.js 的 toast
      var t = $('toast');
      if (t) { t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2400); return; }
    }
    alert(msg);
  }
  var toastTimer = null;

  /* ---------------- 轮询 ----------------
   * ★ 定位服务（totknavi）没启动时，浏览器会在控制台里
   *   每 600ms 刷一条红色的 GET /pos  ERR_CONNECTION_REFUSED，
   *   刷一整天，人看着以为页面坏了。
   *
   *   这里**只改探测方式与节奏，不改对接逻辑**：
   *     - 拿到过服务之前用 fetch 的 no-cors 模式探测。
   *       no-cors 的网络错误 Chrome 不打控制台（opaque 响应，status=0），
   *       但 resolve/reject 语义与普通 fetch 一致，reachable 判定完全相同。
   *     - 连不上时退避到 5s 一次，不再高频刷。
   *     - 一旦成功过（sawOnline），恢复 600ms 并走原来的普通 fetch，
   *       这样 /pos 的字段解析、进度代次、传送检测等逻辑一行都没动。
   *
   *   反过来用「HEAD 请求探测 + GET 正常取」也行，但那样多发一次请求；
   *   no-cors 一次搞定，且失败不落控制台。
   */
  var sawOnline = false;       // 本次会话是否成功连上过服务
  var offlineSince = 0;        // 首次离线时刻
  var probeFail = 0;           // 连续失败次数（用于退避）
  var POLL_MS = 80;            // 在线时的串行轮询间隔（60Hz 解耦架构）
  var OFFLINE_MAX_MS = 5000;   // 离线时的退避间隔

  async function fetchPos() {
    /* 已连上过 → 走普通 fetch（拿完整 JSON，字段齐全）。
       ★ 这条路径必须保持原样，否则定位/进度/传送检测会失效。 */
    if (sawOnline) {
      var r = await fetch(LIVE_API + '/pos?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    }
    /* 从未连上过 → no-cors 静默探测，避免控制台刷红 */
    var r2 = await fetch(LIVE_API + '/pos?t=' + Date.now(), {
      cache: 'no-store', mode: 'no-cors'
    });
    if (!r2 || r2.type !== 'opaque' && !r2.ok) throw new Error('probe failed');
    /* opaque 响应读不出 body —— 这时按「可能已上线」处理，
       下一轮切回普通 fetch 就能拿到真数据。 */
    return { __opaque: true };
  }

  async function poll() {
    var p = null;
    var reachable = true;
    try {
      var got = await fetchPos();
      if (got && got.__opaque) {
        /* 探测通了但拿不到内容 → 先标记在线并立刻用普通 fetch 取一次 */
        reachable = true;
        try {
          var real = await fetch(LIVE_API + '/pos?t=' + Date.now(), { cache: 'no-store' });
          if (real.ok) p = await real.json();
          else { p = null; reachable = false; }
        } catch (e2) { p = null; reachable = false; }
      } else {
        p = got;
      }
    } catch (e) { p = null; reachable = false; }

    if (reachable) {
      if (!sawOnline) { sawOnline = true; offlineSince = 0; }
      probeFail = 0;
    } else {
      /* 服务不可达：退避，别再高频刷 */
      probeFail++;
      /* sawOnline 不复位 —— totknavi 关掉后重新打开要能自动接回去，
         所以不做「一旦离线就永久降级」的判断。 */
    }

    pos.online = reachable;                 // 服务可达
    pos.located = !!(p && p.ok);            // 已拿到有效玩家位置
    if (pos.located) {
      offlineStreak = 0;
      var eff = applyClientShrineHold({
        mx: p.mx, my: p.my, gx: p.gx, gy: p.gy, gz: p.gz, source: p.source || '-'
      });
      pos.mx = eff.mx; pos.my = eff.my;
      pos.gx = eff.gx; pos.gy = eff.gy; pos.gz = eff.gz;
      /* 图层判定：统一由网页端基于裸坐标 + TOTK_AREA_SKY + TOTK_MARKERS 判定，
       * 不受导航独立版缺失高度图的影响；仅缺三维坐标时回退服务端 layer。 */
      var srvLayer = (typeof p.layer === 'number' && (p.layer === 18 || p.layer === 19 || p.layer === 20)) ? p.layer : null;
      if (pos.gx != null && pos.gy != null && pos.gz != null) {
        pos.layer = calcClientLayer(pos.gx, pos.gy, pos.gz);
      } else if (srvLayer != null) {
        pos.layer = srvLayer;
      } else {
        pos.layer = 18;
      }
      pos.verified = !!p.verified;
      pos.source = eff.source || p.source || '-';

      /* 方向箭头：位移推算（参数 = BOTWmap v3.1.1 已验证值，见文件头注释）。
       * mx/my 口径：mx=北向、my=东向 → 东向位移=d(my)，北向位移=d(mx)。 */
      /* ★ 2026-10-31：服务端若提供真实朝向（PC 重编译版能直接从内存读角色朝向矩阵），
       * 优先采用；模拟器版不输出 heading → srvHd 为 null → 自动回退到下面的位移推算，
       * 行为与改动前完全一致（兼容铁律：老核心配新网页必须照常工作）。
       * 角度口径两端一致：0°=北、顺时针（罗盘角），箭头 SVG 基准朝北可直接 rotate。 */
      var srvHd = (typeof p.heading === 'number' && isFinite(p.heading)) ? p.heading : null;
      if (srvHd != null) {
        heading = ((srvHd % 360) + 360) % 360;
        hdLastX = pos.mx; hdLastY = pos.my;
      } else if (hdLastX == null) {
        hdLastX = pos.mx; hdLastY = pos.my;
      } else {
        var dE = pos.my - hdLastY, dN = hdLastX - pos.mx;
        var hdLen = Math.sqrt(dE * dE + dN * dN);
        if (hdLen > 120) {
          /* 传送大跳变：重置基准点不改方向 */
          hdLastX = pos.mx; hdLastY = pos.my;
        } else if (hdLen >= 0.8) {
          /* 累积位移满 0.8m 才更新方向并推进基准点，避免 80ms 高频轮询下小步被阈值吞掉 */
          heading = ((Math.atan2(dE, dN) * 180 / Math.PI) % 360 + 360) % 360;
          hdLastX = pos.mx; hdLastY = pos.my;
        }
      }
      /* 相机视野朝向（/pos.camFacing，单位度；罗盘角 0=北顺时针，缺失时自动回退 heading） */
      if (typeof p.camFacing === 'number' && isFinite(p.camFacing)) {
        camFacing = ((p.camFacing % 360) + 360) % 360;
      } else {
        camFacing = null;
      }
      if (Date.now() - lastTargetSetTS >= 1800) {
        if (p.target && typeof p.target.x === 'number') {
          if (!target || Math.abs(target.x - p.target.x) > 0.05 || Math.abs(target.y - p.target.y) > 0.05) {
            target = p.target;
          }
          var _tz = resolveTargetZ(target);
          if (_tz != null) target.z = _tz;
        } else {
          target = null;
        }
      }
      arrivedShown = arrivedShown && (target != null);

      /* 临时手动查看层自动恢复：角色真实移动 >= 2.5m（含跳洞/通天术垂直位移）或发生跨层，立刻恢复自动切层 */
      if (layerLock != null) {
        var lc = (lastLayer != null && pos.layer !== lastLayer);
        var movedLayerDist = layerDriftPos
          ? Math.hypot(pos.mx - layerDriftPos.mx, pos.my - layerDriftPos.my, (pos.gz || 0) - layerDriftPos.gz)
          : Infinity;
        if (lc || movedLayerDist >= 2.5) {
          layerLock = null;
          layerDriftPos = null;
          teleportTS = Date.now();
          updateLockUI();
        }
      }
      lastMX = pos.mx; lastMY = pos.my;
      lastLayer = pos.layer;

      var key = Math.round(p.mx) + ',' + Math.round(p.my);
      if (key !== lastPosKey) {
        lastPosKey = key;
        trail.push([p.mx, p.my]);
        if (trail.length > 600) trail.shift();
        if (follow && !paused) {
          if (followDrifted) {
            var movedDist = driftPos ? Math.hypot(p.mx - driftPos.mx, p.my - driftPos.my) : Infinity;
            if (movedDist >= 2.5) {
              followDrifted = false;
              driftPos = null;
              setLocateBtns();
              followCenter();
            }
          } else {
            followCenter();
          }
        }
      }
      if (!autoLayer && !autoLayerWarned) {
        autoLayerWarned = true;
        toast(tr('toast.liveAutoLayerOffHint', '提示：自动切层已关闭，不会跟随玩家切换层级'));
      }
      autoSwitchLayer();
    } else {
      offlineStreak++;
      lastPosKey = null;
      if (offlineStreak >= 5) {
        heading = null;
        camFacing = null;
        hdLastX = hdLastY = null;
      }
    }
    /* V2.4.0 手机镜像：服务端 lanUrl 变化 → 更新面板；
       ★ 2026-10-09：面板开着时，服务不可达 / 未定位 → 降级提示「未检测到本地定位服务」
       （原逻辑只在 URL 变化时更新，totknavi 关闭后面板仍挂旧链接，用户无感知） */
    if (mirrorShown) {
      var lanOk = !!(p && p.ok && typeof p.lanUrl === 'string' && p.lanUrl);
      if (lanOk) {
        if (p.lanUrl !== lastLanUrl) { lastLanUrl = p.lanUrl; renderMirror(p.lanUrl, false); }
      } else if (lastLanUrl !== '') {
        lastLanUrl = '';
        renderMirror('', true);
      }
    }
    if (p && typeof p.manualMarksGen === 'number') {
      var _appMM = window.TOTK_APP || {};
      var localMp = (typeof _appMM.getManualProfiles === 'function') ? _appMM.getManualProfiles() : null;
      var localTs = (localMp && Number(localMp.updatedAt)) || 0;
      var srvGen = p.manualMarksGen;
      var nowMM = Date.now();
      if (srvGen > localTs && srvGen !== lastManualGen && !manualFetching && nowMM - lastManualFetch > 800) {
        var reqManualGen = srvGen;
        manualFetching = true;
        lastManualFetch = nowMM;
        fetch(LIVE_API + '/manual-marks?t=' + nowMM, { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (res) {
            if (res && res.ok && res.data && typeof _appMM.applyRemoteManualProfiles === 'function') {
              res.data.updatedAt = res.updatedAt || reqManualGen;
              _appMM.applyRemoteManualProfiles(res.data);
              lastManualGen = reqManualGen;
            }
            manualFetching = false;
          })
          .catch(function () { manualFetching = false; });
      } else if (!manualSyncInit && localMp && localTs > srvGen) {
        manualSyncInit = true;
        pushManualMarks(localMp);
      }
      manualSyncInit = true;
    }
    /* 显示分类/设置对等双向同步（受开关控制，启动先拉后推） */
    if (uiPrefsSyncEnabled && p && typeof p.uiPrefsGen === 'number') {
      var _appUP = window.TOTK_APP || {};
      var srvUPGen = p.uiPrefsGen;
      var nowUP = Date.now();
      if (!uiPrefsInit) {
        if (srvUPGen > 0) {
          if (!uiPrefsFetching && nowUP - lastUiPrefsFetch > 600) {
            var reqUPInitGen = srvUPGen;
            uiPrefsFetching = true;
            lastUiPrefsFetch = nowUP;
            fetch(LIVE_API + '/ui-prefs?t=' + nowUP, { cache: 'no-store' })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (res) {
                if (res && res.ok && res.data && typeof _appUP.applyRemoteUiPrefs === 'function') {
                  applyingUiPrefs = true;
                  try { _appUP.applyRemoteUiPrefs(res.data); } finally { applyingUiPrefs = false; }
                  lastUiPrefsGen = reqUPInitGen;
                  uiPrefsInit = true;
                }
                uiPrefsFetching = false;
              }).catch(function () { uiPrefsFetching = false; });
          }
        } else {
          uiPrefsInit = true;
          if (typeof _appUP.getUiPrefs === 'function') pushUiPrefs(_appUP.getUiPrefs());
        }
      } else if (srvUPGen > 0 && srvUPGen !== lastUiPrefsGen && !uiPrefsFetching && nowUP - lastUiPrefsFetch > 600) {
        var reqUPGen = srvUPGen;
        uiPrefsFetching = true;
        lastUiPrefsFetch = nowUP;
        fetch(LIVE_API + '/ui-prefs?t=' + nowUP, { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (res) {
            if (res && res.ok && res.data && typeof _appUP.applyRemoteUiPrefs === 'function') {
              applyingUiPrefs = true;
              try { _appUP.applyRemoteUiPrefs(res.data); } finally { applyingUiPrefs = false; }
              lastUiPrefsGen = reqUPGen;
            }
            uiPrefsFetching = false;
          }).catch(function () { uiPrefsFetching = false; });
      }
    }
    if (typeof window.TOTK_CLEAN_COORD === 'function') {
      window.TOTK_CLEAN_COORD(p);
    }
    /* 进度代次变化（游戏内保存 → 存档更新）→ 立即重新拉取存档进度（回归 BOTWmap 方式） */
    if (p && typeof p.progressGen === 'string' && p.progressGen && p.progressGen !== lastProgGen) {
      var _n = Date.now();
      if (!progFetching && _n - lastProgFetch > 1000) {
        var reqProgGen = p.progressGen;
        progFetching = true;
        lastProgFetch = _n;
        var _app = window.TOTK_APP || {};
        fetch(LIVE_API + '/save?t=' + _n, { cache: 'no-store' })
          .then(function (r) {
            if (!r.ok) return null;
            var slot = r.headers.get('X-Save-Slot') || '';
            return r.arrayBuffer().then(function (buf) { return { buf: buf, slot: slot }; });
          })
          .then(function (o) {
            if (o && window.TOTKSaveParser && typeof _app.applyAutoSave === 'function') {
              var parsed = window.TOTKSaveParser.parse(o.buf);
              if (parsed && parsed.ok) {
                _app.applyAutoSave(parsed, window.TOTKSaveParser.collect(parsed), o.slot);
                lastProgGen = reqProgGen;
              }
            }
            progFetching = false;
          })
          .catch(function () { progFetching = false; });
      }
    }
    if (!paused && window.EXPLORE_AUTO && typeof window.EXPLORE_AUTO.onTick === 'function') {
      window.EXPLORE_AUTO.onTick();
    }
    if (!paused && window.VoiceNav && typeof window.VoiceNav.feed === 'function') {
      window.VoiceNav.feed({
        player: { x: pos.mx, y: pos.my, z: pos.gz, layer: renderLayer(), located: pos.located },
        target: target
      });
    }
    if (!paused && window.VoiceMemories && typeof window.VoiceMemories.feedPos === 'function') {
      window.VoiceMemories.feedPos({
        x: pos.mx, y: pos.my, z: pos.gz, layer: renderLayer(), located: pos.located
      });
    }
    if (!paused && pos.located && window.TOTK_DUNGEON_LAYER && typeof window.TOTK_DUNGEON_LAYER.onPlayerPos === 'function') {
      window.TOTK_DUNGEON_LAYER.onPlayerPos(pos.gx, -pos.gy, pos.gz + 105, renderLayer());
    }
    tickArrival();
    redraw();
    if (window.TOTK_APP && typeof window.TOTK_APP.dodgeExploreCardIfNeeded === 'function') {
      window.TOTK_APP.dodgeExploreCardIfNeeded();
    }
    setStatus();
  }

  /* ---------------- 临时手动切层（同拖动地图：角色移动/跨层/点回本层即恢复自动切层） ---------------- */
  function renderLayer() {
    return pos.layer;
  }
  function updateLockUI() {
    var sw = document.getElementById('layerSwitch');
    if (!sw) return;
    Array.prototype.forEach.call(sw.querySelectorAll('button'), function (b) {
      b.classList.toggle('locked', Number(b.getAttribute('data-layer')) === layerLock);
    });
  }
  function setLayerLock(id) {
    if (!pos.online || !pos.located || !autoLayer || id === pos.layer || layerLock === id) {
      layerLock = null;
      layerDriftPos = null;
    } else {
      layerLock = id;
      layerDriftPos = (pos.mx != null && pos.my != null)
        ? { mx: pos.mx, my: pos.my, gz: pos.gz || 0 }
        : null;
    }
    lastDrawKey = '';
    redraw();
    setStatus();
    updateLockUI();
  }

  /* 跟随玩家 Z 自动切层（天空/地上/地底），不跨层 */
  var pendingSwitchLayer = null;
  var pendingSwitchCount = 0;

  /* 跟随玩家 Z 自动切层（天空/地上/地底），增加 3 次采样防抖平滑 */
  function autoSwitchLayer() {
    if (paused || !autoLayer || !pos.online || !pos.located) {
      pendingSwitchLayer = null;
      pendingSwitchCount = 0;
      return;
    }
    if (layerLock != null) return;   // 手动锁定期间不自动切层
    if (!pos.layer || pos.layer === T.state.layer) {
      pendingSwitchLayer = null;
      pendingSwitchCount = 0;
      return;
    }
    // 连续 3 次轮询采样一致才触发切层，避免临界点抖动
    if (pendingSwitchLayer === pos.layer) {
      pendingSwitchCount++;
    } else {
      pendingSwitchLayer = pos.layer;
      pendingSwitchCount = 1;
    }
    if (pendingSwitchCount < 3) return;

    var targetLayer = pos.layer;
    pendingSwitchLayer = null;
    pendingSwitchCount = 0;
    T.switchLayer(targetLayer, true);
    if (Date.now() - teleportTS > 2000) {
      var lKey = targetLayer === 20 ? 'layer.sky' : (targetLayer === 19 ? 'layer.depths' : 'layer.surface');
      var lNm = tr(lKey, LAYER_NAME[targetLayer] || String(targetLayer));
      toast(tr('toast.liveAutoLayerSwitched', '已自动切换到{0}层', [lNm]));
    }
    if (follow && !paused) followCenter();
    return;
  }

  /* 到达检测：
   *   1. 探索收集模式运行中：由 explore-auto.onTick 统一管理 100m 弹卡与续导；
   *   2. 单点导航（非收集模式）：统一按 <= 100m 自动弹出标点卡片、> 120m 自动收起、完成后自动结束导航；
   *   3. 材料队列兼容：保留 arrivedShown 布尔值供 mat-auto.js 查询，不再弹出 30m 重复提示。 */
  function tickArrival() {
    if (paused || !pos.online || !pos.located || !target) {
      arrivedShown = false;
      singleCardArrived = false;
      return;
    }
    if (target.layer && target.layer !== renderLayer()) {
      arrivedShown = false;
      singleCardArrived = false;
      return;
    }
    /* 多点克洛格独立接力推进（由 korok-nav.js 管理，与单点导航解耦） */
    if (window.KOROK_NAV && typeof window.KOROK_NAV.tick === 'function') {
      var kStep = window.KOROK_NAV.tick(pos, target, renderLayer());
      if (kStep && kStep.nextTarget) {
        var nextTarget = kStep.nextTarget;
        if (nextTarget.z != null) lastTargetMeta = { x: nextTarget.x, y: nextTarget.y, z: nextTarget.z };
        target = nextTarget;
        lastTargetSetTS = Date.now();
        arrivedShown = false;
        lastDrawKey = '';
        redraw();
        setStatus();
        if (kStep.toastMsg) toast(kStep.toastMsg);
        if (kStep.voiceEvent && window.VoiceNav && typeof window.VoiceNav.feed === 'function') {
          window.VoiceNav.feed({
            player: { x: pos.mx, y: pos.my, z: pos.gz, layer: renderLayer(), located: pos.located },
            target: nextTarget,
            event: kStep.voiceEvent
          });
        }
        fetch(LIVE_API + '/target', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextTarget)
        }).catch(function () {});
        return;
      }
    }
    var d = distToTarget();
    if (d == null) return;
    if (arrivedShown && d > arriveM * 1.5) arrivedShown = false;
    if (d <= arriveM && !arrivedShown) arrivedShown = true;

    var expRunning = !!(window.EXPLORE_AUTO && window.EXPLORE_AUTO.isRunning && window.EXPLORE_AUTO.isRunning());
    var matRunning = !!(window.MAT_AUTO && window.MAT_AUTO.isRunning && window.MAT_AUTO.isRunning());
    if (!expRunning && !matRunning && target.id != null && window.TOTK_APP) {
      if (window.TOTK_APP.isMarkerDone && window.TOTK_APP.isMarkerDone(target.id)) {
        if (window.TOTK_APP.hideCard) window.TOTK_APP.hideCard();
        clearNav();
        return;
      }
      if (d <= 100) {
        if (!singleCardArrived) {
          singleCardArrived = true;
          if (window.TOTK_APP.showCardById) window.TOTK_APP.showCardById(target.id);
        }
      } else if (d > 120) {
        if (singleCardArrived) {
          singleCardArrived = false;
          if (window.TOTK_APP.hideCard) window.TOTK_APP.hideCard();
        }
      }
    }
  }

  /* 重绘：更新 60Hz 平滑插值目标并唤醒 rAF 动态层渲染（0 静态层重绘） */
  function redraw() {
    if (!pos.located || pos.mx == null) {
      if (offlineStreak < 2) return;
      smooth.hasPos = false;
      smooth.heading = smooth.targetHeading = null;
      smooth.camFacing = smooth.targetCamFacing = null;
      smooth.followActive = false;
      if (smooth.rafId) { cancelAnimationFrame(smooth.rafId); smooth.rafId = 0; }
      trail = [];
      if (map && map.draw) map.draw({ dynamicOnly: true });
      return;
    }

    var jumpDist = smooth.hasPos
      ? Math.hypot(pos.mx - smooth.mx, pos.my - smooth.my)
      : Infinity;
    if (!smooth.hasPos || jumpDist > 150) {
      smooth.mx = pos.mx;
      smooth.my = pos.my;
      smooth.hasPos = true;
    }
    smooth.targetMx = pos.mx;
    smooth.targetMy = pos.my;
    smooth.targetHeading = heading;
    smooth.targetCamFacing = camFacing;
    wakeRenderLoop();
  }

  /* ---------------- 视图跟随（60Hz rAF 丝滑跟随，无 panTo 拉扯） ---------------- */
  function hasVisibleMobileCard() {
    var ids = ['exploreCard', 'detail', 'taskCard', 'vmCard'];
    for (var i = 0; i < ids.length; i++) {
      var el = $(ids[i]);
      if (el && !el.classList.contains('hidden') && !el.classList.contains('vm-hidden')) return true;
    }
    return false;
  }
  function getFollowAnchorY() {
    var h = (map && map._h) || window.innerHeight || 600;
    if (window.innerWidth <= 720) {
      return Math.round(h * (hasVisibleMobileCard() ? 0.70 : 0.60));
    }
    return h / 2;
  }
  function centerOnPlayer() {
    if (pos.mx == null || !map) return;
    var z = Math.max(map.getZoom(), 6);
    var anchorY = getFollowAnchorY();
    var h = map._h || window.innerHeight || 600;
    if (window.innerWidth <= 720 && Math.abs(anchorY - h / 2) > 4 && map.view) {
      var curZoom = (typeof map.getZoom === 'function') ? map.getZoom() : z;
      var targetScale = (map.view.scale || 1) * Math.pow(2, z - curZoom);
      var dyPx = (h / 2) - anchorY;
      var targetLat = pos.mx + dyPx / targetScale;
      map.flyTo([targetLat, pos.my], z, { duration: 0.45 });
      return;
    }
    map.flyTo([pos.mx, pos.my], z, { duration: 0.45 });
  }
  function followCenter() {
    if (pos.mx == null || !map || map._isDragging) return;
    if (follow && followDrifted) return;
    var cp = map.latLngToContainerPoint([pos.mx, pos.my]);
    var cx = (map._w || window.innerWidth) / 2;
    var cy = getFollowAnchorY();
    var lim = Math.min(map.getSize().x, map.getSize().y) * 0.08;
    if (Math.abs(cp.x - cx) > lim || Math.abs(cp.y - cy) > lim) {
      smooth.followActive = true;
      wakeRenderLoop();
    }
  }
  function setLocateBtns() {
    var active = !!(follow && !followDrifted);
    if ($('npLocate')) $('npLocate').classList.toggle('active', active);
    if ($('zoomLocate')) $('zoomLocate').classList.toggle('active', active);
  }
  function toggleFollow() {
    if (pos.mx == null) { toast(tr('toast.liveNoPos', '尚未获取玩家位置')); return false; }
    if (!follow) {
      follow = true;
      lsSet(LS_FOLLOW, '1');
      if ($('npFollow')) $('npFollow').checked = true;
      toast(tr('toast.liveFollowOnTip', '已开启：视图跟随玩家（拖动可暂离，点击定位恢复）'));
    }
    followDrifted = false;
    driftPos = null;
    setLocateBtns();
    centerOnPlayer();
    return follow;
  }
  /* 拖动地图时暂时熄灭定位按钮高亮，后台保持待命，角色真实移动(>=2.5m)自动复亮并回中 */
  function bindFollowDrag() {
    if (!map || !map.on) return;
    map.on('dragstart', function () {
      if (follow && !followDrifted) {
        followDrifted = true;
        driftPos = (pos.mx != null && pos.my != null) ? { mx: pos.mx, my: pos.my } : null;
        smooth.followActive = false;
        setLocateBtns();
      }
    });
  }
  /* 导航结束广播：材料/探索队列同步停止（防队列状态残留，防重入：队列 stop 先置 running=false） */
  function notifyQueueEnd() {
    if (window.MAT_AUTO && window.MAT_AUTO.onNavEnd) window.MAT_AUTO.onNavEnd();
    if (window.EXPLORE_AUTO && window.EXPLORE_AUTO.onNavEnd) window.EXPLORE_AUTO.onNavEnd();
  }

  /* ---------------- 导航目标 ---------------- */
  function navigate(opts) {
    if (!pos.online) { toast(tr('toast.liveOffline', '实时定位服务未连接（TOTKNavi 未启动）')); return false; }
    if (!pos.located) { toast(tr('toast.liveNoPosGame', '尚未获取玩家位置（请先进入游戏可操作）')); return false; }
    var tz = (opts.z != null && !isNaN(opts.z)) ? Number(opts.z) : null;
    var body = {
      id: opts.id != null ? opts.id : null,
      name: opts.name || '目标', x: opts.x, y: opts.y, z: tz,
      type: opts.type || '', layer: (opts.layer != null ? opts.layer : null)
    };
    var voiceEv = opts.voiceEvent || (opts.silent ? null : 'start_nav');
    var navToast = opts.silent ? null : ('已设置导航：' + body.name);

    /* 若为多点克洛格，交由独立模块 KOROK_NAV 接管航点；否则清空多点态走标准单点 */
    var kRes = (window.KOROK_NAV && typeof window.KOROK_NAV.start === 'function')
      ? window.KOROK_NAV.start(opts, pos, renderLayer())
      : null;
    if (kRes && kRes.body) {
      body = kRes.body;
      if (kRes.voiceEvent) voiceEv = kRes.voiceEvent;
      if (kRes.toastMsg) navToast = kRes.toastMsg;
    } else if (window.KOROK_NAV && typeof window.KOROK_NAV.clear === 'function') {
      window.KOROK_NAV.clear();
    }

    if (body.z != null) lastTargetMeta = { x: body.x, y: body.y, z: body.z };
    target = body;
    lastTargetSetTS = Date.now();
    arrivedShown = false;
    var d0 = distToTarget();
    singleCardArrived = (d0 != null && d0 <= 100);
    lastDrawKey = '';
    redraw();
    setStatus();
    if (navToast) toast(navToast);
    if (window.VoiceNav && typeof window.VoiceNav.feed === 'function') {
      window.VoiceNav.feed({
        player: { x: pos.mx, y: pos.my, z: pos.gz, layer: renderLayer(), located: pos.located },
        target: body,
        event: voiceEv
      });
    }
    fetch(LIVE_API + '/target', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).catch(function () {});
    return true;
  }

  function clearNav() {
    if (window.KOROK_NAV && typeof window.KOROK_NAV.clear === 'function') {
      window.KOROK_NAV.clear();
    }
    if (window.VoiceNav && typeof window.VoiceNav.feed === 'function') {
      window.VoiceNav.feed({ event: 'clear' });
    }
    fetch(LIVE_API + '/target', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clear: true })
    }).catch(function () {});
    target = null;
    lastTargetSetTS = Date.now();
    arrivedShown = false;
    singleCardArrived = false;
    lastDrawKey = '';
    redraw();
    if (map && map.draw) map.draw({ dynamicOnly: true });
    setStatus();
    notifyQueueEnd();
    if (window.TOTK_APP && typeof window.TOTK_APP.refreshOpenCard === 'function') {
      window.TOTK_APP.refreshOpenCard();
    }
  }

  /* ---------------- 手机镜像面板（V2.4.0，BOTW V1.5.0 同款） ---------------- */
  function toggleMirror() {
    var b = $('btnMirror');
    var el = $('mirrorPanel');
    if (!b || !el) return;
    if (mirrorShown) { hideMirror(); return; }
    mirrorShown = true;
    el.classList.remove('hidden');
    b.classList.add('on');
    if (!lastLanUrl) toast(tr('toast.mirrorNoService', '未检测到本地定位服务，请先启动 TOTKnavi'));
  }
  function hideMirror() {
    mirrorShown = false;
    var el = $('mirrorPanel');
    var b = $('btnMirror');
    if (el) el.classList.add('hidden');
    if (b) b.classList.remove('on');
  }
  function renderMirror(url, offline) {
    var el = $('mirrorPanel');
    if (!el) return;
    var input = $('mirrorUrl');
    var img = $('mirrorQr');
    var hint = $('mirrorHint');
    if (!input || !img) return;
    if (!url || offline) {
      input.value = '';
      img.removeAttribute('src');
      img.style.display = 'none';
      if (hint) hint.textContent = tr('mirror.hintOffline', '未检测到本地定位服务，请先启动 TOTKnavi');
      return;
    }
    input.value = url;
    img.style.display = '';
    img.onerror = function () { img.style.display = 'none'; };
    img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=6&data=' + encodeURIComponent(url);
    if (hint) hint.textContent = tr('mirror.hintOnline', '手机打开后：红点跟随 / 点图标导航 / 收集进度与电脑一致');
  }
  function copyMirrorUrl() {
    var input = $('mirrorUrl');
    if (!input || !input.value) { toast(tr('toast.mirrorNoUrl', '暂无可复制的链接')); return; }
    input.focus();
    input.select();
    input.setSelectionRange(0, 99999);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    toast(ok ? tr('toast.mirrorCopied', '链接已复制 · 手机需与电脑在同一 WiFi') : tr('toast.mirrorCopyFail', '复制失败，请长按选择复制'));
  }

  /* 导航按钮切换：同一目标再次点击 = 停止导航 */
  function toggleNav(opts) {
    if (!pos.online) { toast(tr('toast.liveOffline', '实时定位服务未连接（TOTKNavi 未启动）')); return 'offline'; }
    if (!pos.located) { toast(tr('toast.liveNoPosGame', '尚未获取玩家位置（请先进入游戏可操作）')); return 'offline'; }
    var cur = target;
    var sameById = (cur && cur.id != null && opts.id != null && cur.id === opts.id);
    if (cur && (sameById || (cur.name === (opts.name || '') && cur.x === opts.x && cur.y === opts.y))) {
      clearNav();
      toast(tr('toast.liveNavStopped', '已停止导航：{0}', [opts.name || '']));
      return 'stopped';
    }
    navigate(opts);
    return 'navigating';
  }
  function currentTarget() { return target; }

  function endNav() {
    paused = false;
    if ($('npPause')) $('npPause').textContent = tr('nav.pause', '暂停');
    clearNav();
    toast(tr('toast.liveNavEnded', '已结束导航'));
  }

  function togglePause() {
    paused = !paused;
    if ($('npPause')) $('npPause').textContent = paused ? tr('nav.resume', '继续') : tr('nav.pause', '暂停');
    if (paused) arrivedShown = false;
    setStatus();
    toast(paused ? tr('toast.livePaused', '已暂停自动行为') : tr('toast.liveResumed', '已继续'));
  }

  /* ---------------- 面板装配 ---------------- */
  function buildPanel() {
    panel = $('navPanel');
    if (!panel) return;

    function anchorNavPanel() {
      if (!panel || panel.dataset.dragged === '1') return;
      if (window.innerWidth <= 720) {
        panel.style.left = '';
        panel.style.top = '';
        panel.style.bottom = '';
        return;
      }
      var anchor = $('vmBottomBtn') || btn;
      if (!anchor) return;
      var r = anchor.getBoundingClientRect();
      var w = panel.offsetWidth || 270;
      panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
      panel.style.top = 'auto';
      panel.style.bottom = '52px';
    }
    var btn = $('navBtn');
    if (btn) btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var h = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !h);
      btn.classList.toggle('active', h);
      // 三底栏入口互斥：打开导航时收起声之记忆面板/剧情卡与显示设置
      if (h) {
        var vmModal = $('vmSettingsModal');
        if (vmModal) vmModal.classList.add('hidden');
        var setModal = $('settingsModal');
        if (setModal) setModal.classList.add('hidden');
        var vmCard = $('vmCard');
        if (vmCard) vmCard.classList.add('vm-hidden');
        anchorNavPanel();
      }
    });
    document.addEventListener('click', function (e) {
      if (!panel || panel.classList.contains('hidden')) return;
      if (panel.contains(e.target)) return;
      if (btn && (e.target === btn || btn.contains(e.target))) return;
      panel.classList.add('hidden');
      if (btn) btn.classList.remove('active');
    });

    /* V2.4.0 手机镜像面板按钮 */
    var bMir = $('btnMirror');
    if (bMir) bMir.addEventListener('click', toggleMirror);
    var bClose = $('mirrorClose');
    if (bClose) bClose.addEventListener('click', hideMirror);
    var bCopy = $('mirrorCopy');
    if (bCopy) bCopy.addEventListener('click', copyMirrorUrl);

    var mini = $('npToggle');
    if (mini) mini.addEventListener('click', function () {
      var b = $('npBody');
      var collapsed = b.classList.toggle('collapsed');
      mini.textContent = collapsed ? '＋' : '－';
    });


    var cAuto = $('npAutoLayer');
    if (cAuto) {
      cAuto.checked = autoLayer;
      cAuto.addEventListener('change', function () {
        autoLayer = this.checked;
        lsSet(LS_AUTOLAYER, autoLayer ? '1' : '0');
        toast(autoLayer ? tr('toast.liveAutoLayerOn', '已开启：跟随玩家自动切层') : tr('toast.liveAutoLayerOff', '已关闭自动切层'));
      });
    }
    var cFol = $('npFollow');
    if (cFol) {
      cFol.checked = follow;
      cFol.addEventListener('change', function () {
        follow = this.checked;
        followDrifted = false;
        driftPos = null;
        lsSet(LS_FOLLOW, follow ? '1' : '0');
        if (follow && pos.mx != null) centerOnPlayer();
        setLocateBtns();
        toast(follow ? tr('toast.liveFollowOn', '已开启：视图跟随玩家') : tr('toast.liveFollowOff', '已关闭视图跟随'));
      });
    }
    var bPause = $('npPause');
    if (bPause) bPause.addEventListener('click', togglePause);
    var bEnd = $('npEnd');
    if (bEnd) bEnd.addEventListener('click', endNav);
    var bClear = $('npClear');
    if (bClear) bClear.addEventListener('click', function () { clearNav(); toast(tr('toast.liveTargetCleared', '已清除目标')); });
    var bLoc = $('npLocate');
    if (bLoc) bLoc.addEventListener('click', toggleFollow);
    /* 面板可拖动（按住头部；收起按钮除外），拖动后转为 left/top 定位 */
    var head = panel.querySelector('.np-head');
    if (head) {
      var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
      function down(e) {
        if (e.target.closest && e.target.closest('.np-min')) return;
        dragging = true;
        sx = e.clientX; sy = e.clientY;
        ox = panel.offsetLeft; oy = panel.offsetTop;
        if (!panel.style.top || panel.style.top === 'auto') {
          oy = window.innerHeight - panel.offsetHeight - 52;
        }
      }
      function move(e) {
        if (!dragging) return;
        panel.dataset.dragged = '1';
        var left = Math.max(0, Math.min(ox + e.clientX - sx, window.innerWidth - panel.offsetWidth));
        var top = Math.max(0, Math.min(oy + e.clientY - sy, window.innerHeight - 40));
        panel.style.left = left + 'px';
        panel.style.top = top + 'px';
        panel.style.bottom = 'auto';
      }
      function up() { dragging = false; }
      head.addEventListener('mousedown', down);
      head.addEventListener('touchstart', function (e) {
        if (e.touches && e.touches[0]) down(e.touches[0]);
      }, { passive: true });
      document.addEventListener('mousemove', move);
      document.addEventListener('touchmove', function (e) {
        if (e.touches && e.touches[0]) move(e.touches[0]);
      }, { passive: true });
      document.addEventListener('mouseup', up);
      document.addEventListener('touchend', up);
    }
    setStatus();
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    if (isMiniWindow && document.body) {
      document.body.classList.add('totk-mini-mode');
    }
    map = window.TOTK.map;
    T = window.TOTK;
    try { follow = lsGet(LS_FOLLOW, '0') !== '0'; } catch (e) {}
    /* V1.9.2 URL 上下文（totknavi 导航程序打开地图时带参，见《BOTWmap导航配合接口协议 v1》）：
     *   ?follow=1 → 导航启动，强制开启视图跟随并持久化（用户手动设置让位于导航启动意图）
     *   无 follow 参数 → 完全尊重本地持久化设置（手动打开行为不变） */
    try {
      var _sp = new URLSearchParams(location.search);
      if (_sp.get('follow') === '1') {
        follow = true;
        lsSet(LS_FOLLOW, '1');
        /* V2.4.0：导航程序跳转地图 → 直接放大到 800%（z6）并跟随（原 400% 太小）。
           ★ 用 setView(animate:false) 而非 setZoom：setZoom 走缩放动画，会被 poll 的
           panTo 打断导致 zoom 卡死在中途值（实测日志 after z=3 / 5.5），必须瞬时生效 */
        /* V2.4.0：导航程序跳转地图 → 直接放大到 800%（z6）并跟随（原 400% 太小）。
           ★ 必须延后到 app.js 初始化 zoom 动画结束后再放大（2026-10-09 实测定位）：
             app.js 初始化 setView(CENTER,3) 走 Leaflet 缩放动画，动画进行中
             _animatingZoom=true → 此时任何 setZoom/setView 都被 _tryAnimatedZoom 的
             "已在动画"分支吞掉 → zoom 卡 3（400%），这就是此前手动点 2 次才 800% 的根因。
           ★ 放大用 setView(animate:false) 而非 setZoom：setZoom 的缩放动画同样会被
             poll 的 panTo 打断卡死在中途值。
           ★ 同时直接 panTo 玩家居中（avoid poll 首拍被吞导致的 center 不动）。 */
        setTimeout(function () {
          try {
            if (map._animatingZoom) { map._stop(); map._animatingZoom = false; map._tempFireZoomEvent = false; }
          } catch (e) {}
          if (map && map.setView) map.setView(map.getCenter(), 6, { animate: false });
          if (map && map.panTo && pos.mx != null && pos.my != null) {
            map.panTo([pos.mx, pos.my], { animate: false });
          }
        }, 400);
      }
    } catch (e) {}
    try { autoLayer = lsGet(LS_AUTOLAYER, '1') !== '0'; } catch (e) {}
    var a = parseInt(lsGet(LS_ARRIVE, String(ARRIVE_DEF)), 10);
    arriveM = (isNaN(a) || a < 1) ? ARRIVE_DEF : Math.min(a, 500);
    var h = parseInt(lsGet(LS_HOLD, String(HOLD_DEF)), 10);
    holdSec = (isNaN(h) || h < 0) ? HOLD_DEF : Math.min(h, 10);

    if (map && typeof map.setLiveOverlay === 'function') {
      map.setLiveOverlay(drawLiveOverlay);
    }
    buildPanel();
    setLocateBtns();
    bindFollowDrag();
    /* 自调度轮询（取代 setInterval）：离线时自动退避到 5s，
   ★ 这样 totknavi 没启动也不会一直高频打 8766 端口。
   用 setInterval 的话离线期间永远是 600ms，节流无从谈起。
   poll 内部即使抛错也不能断链，所以 catch 后仍继续排下一次。 */
    function scheduleNext() {
      var delay = probeFail > 0 ? OFFLINE_MAX_MS : POLL_MS;
      /* 有连续失败时再往后推一点，避免刚关 totknavi 时的抖动 */
      if (probeFail > 3) delay = Math.min(OFFLINE_MAX_MS * 2, 10000);
      setTimeout(function () {
        var pr;
        try { pr = poll(); } catch (e) { pr = Promise.resolve(); }
        Promise.resolve(pr).catch(function () { /* 单次失败不影响后续 */ })
          .then(scheduleNext);
      }, delay);
    }
    scheduleNext();
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) poll();
    });
    poll();
    function pushManualMarks(mp) {
      if (!mp || typeof mp !== 'object') return;
      var ts = Number(mp.updatedAt) || Date.now();
      fetch(LIVE_API + '/manual-marks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updatedAt: ts, data: mp })
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (res) {
          if (res && res.ok && typeof res.updatedAt === 'number') {
            lastManualGen = res.updatedAt;
            mp.updatedAt = res.updatedAt;
          }
        }).catch(function () {});
    }
    function pushUiPrefs(prefs) {
      if (!prefs || typeof prefs !== 'object') return;
      fetch(LIVE_API + '/ui-prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updatedAt: Date.now(), data: prefs })
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (res) {
          if (res && res.ok && typeof res.updatedAt === 'number') {
            lastUiPrefsGen = res.updatedAt;
          }
        }).catch(function () {});
    }
    window.addEventListener('totk-ui-prefs-changed', function () {
      if (!uiPrefsSyncEnabled || applyingUiPrefs) return;
      if (uiPrefsPushTimer) clearTimeout(uiPrefsPushTimer);
      uiPrefsPushTimer = setTimeout(function () {
        if (!uiPrefsSyncEnabled || applyingUiPrefs) return;
        var _appUP = window.TOTK_APP || {};
        if (typeof _appUP.getUiPrefs === 'function') pushUiPrefs(_appUP.getUiPrefs());
      }, 250);
    });
    window.TOTK_SET_DISPLAY_SYNC = function (on) {
      uiPrefsSyncEnabled = !!on;
      try { localStorage.setItem('totkmap.syncDisplay.v1', uiPrefsSyncEnabled ? '1' : '0'); } catch (e) {}
      if (uiPrefsSyncEnabled) {
        uiPrefsInit = false;
        lastUiPrefsGen = -1;
        lastUiPrefsFetch = 0;
      }
    };
    window.LIVENAV = {
      online: function () { return pos.online; },
      navigate: navigate,
      toggleNav: toggleNav,
      currentTarget: currentTarget,
      clearNav: clearNav,
      centerOnPlayer: centerOnPlayer,
      endNav: endNav,
      /* V1.8.0 M3: 探索队列需要的位置/到达状态 */
      pos: function () { return { online: pos.online, located: pos.located, mx: pos.mx, my: pos.my, z: pos.gz, gz: pos.gz, layer: pos.layer, verified: pos.verified }; },
      arrived: function () { return arrivedShown; },
      arriveM: function () { return arriveM; },
      holdSec: function () { return holdSec; },
      paused: function () { return paused; },
      toggleFollow: toggleFollow,
      setLocateBtns: setLocateBtns,
      /* V1.8.1: 手动层级锁定 */
      setLayerLock: setLayerLock,
      lockLayer: function () { return layerLock; },
      /* V2.6.0：移动轨迹（设置面板 显示 / 隐藏 / 清除） */
      clearTrail: function () {
        trail = [];
        lastPosKey = null;
        if (map && map.draw) map.draw({ dynamicOnly: true });
      },
      refreshTrail: function () {
        if (map && map.draw) map.draw({ dynamicOnly: true });
      },
      pushManualMarks: pushManualMarks
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
