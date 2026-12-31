/* ============================================================
   TOTKMAP · 塞尔达传说：王国之泪 互动地图
   复刻游民星空互动地图交互：图层切换 / 分类筛选 / 完成状态 /
   区域定位 / 搜索 / 详情弹窗 / 自定义标点
   ============================================================ */
(function () {
  'use strict';

  var LAYERS = window.TOTK_LAYERS || [];
  var CATALOGS = window.TOTK_CATALOGS || [];
  var AREAS = window.TOTK_AREAS || [];
  var MARKERS = window.TOTK_MARKERS || [];

  /* ---------------- 显示设置（V2.5.0，localStorage 持久化） ----------------
   * 设置面板：图标大小 / 定位点大小·颜色·透明度 / 已完成标记。实时生效。
   * 重置默认（老大定）：图标 28、定位点 28、红色、不透明、完成标记显示。 */
  var DEF_HIDE_TYPES = {
    shrine: true, tower: true, root: true, korok: true, chest: true,
    equip: true, sign: true, task: true, boss: true, bubbul: true,
    well: true, fabric: true, sage: true, tmap: true, schematic: true, tear: true,
    cave: false, chasm: false, temple: false, dispenser: false, fairy: false, bargainer: false
  };
  var SETTINGS = (function () {
    var DEF = {
      iconSize: 26, dotSize: 24, dotColor: '#ff3b3b', dotAlpha: 0.7,
      doneMode: 'default', hideDoneTypes: Object.assign({}, DEF_HIDE_TYPES),
      trailShow: true,         /* V2.6.0：玩家移动轨迹（显示 / 隐藏 / 清除，对齐 BOTWmap v1.7.2） */
      showRegionPct: true      /* 原神风区域地图探索度标签（地上 8 大地区 + 天空 8 大空域） */
    };
    var RESET = {
      iconSize: 26, dotSize: 28, dotColor: '#ff3b3b', dotAlpha: 1,
      doneMode: 'default', hideDoneTypes: Object.assign({}, DEF_HIDE_TYPES),
      trailShow: true,
      showRegionPct: true
    };
    var s = Object.assign({}, DEF);
    try {
      var raw = localStorage.getItem('totkmap.settings.v1');
      if (raw) {
        var parsed = JSON.parse(raw);
        s = Object.assign({}, DEF, parsed);
        if (parsed.hideDoneTypes) {
          s.hideDoneTypes = Object.assign({}, DEF_HIDE_TYPES, parsed.hideDoneTypes);
        } else {
          s.hideDoneTypes = Object.assign({}, DEF_HIDE_TYPES);
        }
      }
    } catch (e) {}
    s.reset = function () {
      Object.assign(s, RESET, { hideDoneTypes: Object.assign({}, DEF_HIDE_TYPES) });
      s.save();
    };
    s.save = function () {
      s._rev = (s._rev || 0) + 1; // live.js 据此感知设置变化强制重建红点图标（修 F5 才生效问题）
      try { localStorage.setItem('totkmap.settings.v1', JSON.stringify({
        iconSize: s.iconSize, dotSize: s.dotSize, dotColor: s.dotColor, dotAlpha: s.dotAlpha,
        doneMode: s.doneMode, hideDoneTypes: s.hideDoneTypes, trailShow: s.trailShow !== false,
        showRegionPct: s.showRegionPct !== false
      })); } catch (e) {}
      if (typeof window._totkNotifyUiPrefs === 'function') window._totkNotifyUiPrefs();
    };
    return s;
  })();
  window.TOTK_SETTINGS = SETTINGS; // live.js 红点/箭头读取（颜色/大小/透明度）
  var AREA_CAVE = window.TOTK_AREA_CAVE || [];
  var AREA_SKY = window.TOTK_AREA_SKY || [];
  var AREA_DEPTHS = window.TOTK_AREA_DEPTHS || [];

  var VERSION = 'TOTKMAP V3.2.4';
  /* V2.8 克洛格谜题类型中文名（兜底；正式文案走 i18n 的 korok.type.*）
   * 由 tools/build_korok_info.py 依据 ROMFS 克洛格 actor 自动标注，
   * 分类参考游民星空「呀哈哈机关解密方法汇总」。 */
  var TYPE_CN_FALLBACK = {
    carry: '与朋友见面', burn_ivy: '烧掉藤蔓 / 杂草', dandelion: '抓住蒲公英',
    flower: '追小花', pinwheel: '风车射靶', shoot: '射气球 / 橡果',
    lift_rock: '搬起石头', stone_circle: '补齐石头阵', block_puzzle: '方块拼图',
    repair_roof: '修补屋顶', offering: '供奉水果', pull_plug: '拔出木塞',
    tree_rock: '树杈放石头', chase_spark: '追移动光点', dive: '跳水入圈',
    ascend_plate: '通天术 / 叶子标记', break_pot: '打碎壶罐', race: '限时到达',
    other: '其他'
  };
  /* V2.8 左纳乌装置中文名（兜底；正式文案走 i18n 的 device.*）
   * 官方简中名参考 huijiwiki「左纳乌装置」词条（火龙头/雷龙头/光线头/放水栓等）。 */
  var DEV_CN_FALLBACK = {
    fan: '风扇机', wing: '翼', cart: '平台车', smallwheel: '小轮胎', bigwheel: '大轮胎',
    balloon: '热气球', rocket: '火箭', pot: '便携锅', flame: '火龙头', frost: '冰龙头',
    shock: '雷龙头', beam: '光线头', hydrant: '放水栓', steering: '操纵杆',
    timebomb: '计时炸弹', battery: '备用电池', cannon: '大炮', sled: '滑橇',
    mirror: '镜子', spring: '弹簧', stabilizer: '不倒翁', stake: '桩',
    constructhead: '魔像的头部', hoverstone: '浮游石', light: '灯', homing: '追踪平台车'
  };
  function tr(key, fb, args) {
    var s = (window.I18N && typeof window.I18N.t === 'function') ? window.I18N.t(key, fb) : fb;
    if (args && args.length) {
      for (var i = 0; i < args.length; i++) s = String(s).replace('{' + i + '}', args[i]);
    }
    return s;
  }
  var LS_DONE = 'totkmap_done_v1';
  var LS_SAVE_DONE = 'totkmap_save_done_v1';
  var LS_MANUAL_PROFILES = 'totkmap_manual_profiles_v1';
  var LS_LAYER = 'totkmap_layer_v1';
  var LS_NAMES = 'totkmap_names_v1';
  var LS_TASK_NAMES = 'totkmap_task_names_v1';
  var LS_SAVE = 'totkmap_save_v1';
  var LS_AREA = 'totkmap_area_v1';
  var LS_AREA_AUTO = 'totkmap_area_auto_v1';
  var LS_SELECTED = 'totkmap_selected_v2';   // 各层选中的分类（按层存，切层/刷新均保持）

  var LAYER_KEY = { 18: 'ground', 19: 'depths', 20: 'sky' };
  var LAYER_NAME = { 18: '地上', 19: '地下', 20: '天空' };
  var GROUP_NAME = { 1: '位置', 2: '收集', 3: '装备', 4: '地点', 5: '怪物' };
  var GROUP_ORDER = [1, 2, 3, 4, 5];

  var LABEL_MIN_ZOOM = 6;   // 名称标签显示的最低缩放级别（全分类统一：zoom >= 6 即 800%+ 显示，低于则隐藏）
  var MAX_ZOOM = 7.5;   // +0.5 步长到 2263%（z6=800%, z6.5=1131%, z7=1600%, z7.5=2263%），z6 瓦片平滑超分
  var MIN_ZOOM = 3;

  /* 统一坐标口径工具函数（游戏内 HUD 顺序为唯一对外标准）:
   * 底层存储（markers.js / Leaflet）保持不变: m.x = 内部 Z (北为负), m.y = 内部 X (东为正)
   * 对外 HUD 展示序: X = 东(+), Y = 北(+), Z = 高度(上+)
   */
  window.coordToGame = function (m) {
    if (!m) return { x: 0, y: 0, z: 0, uiZ: 0, h: null };
    var gx = m.y != null ? m.y : 0;
    var gz = m.x != null ? m.x : 0;
    var gh = m.z != null ? m.z : (m.h != null ? m.h : (m.altitude_y != null ? m.altitude_y : null));
    var hudY = -gz;
    return {
      x: gx,            // 游戏 HUD X (东西，东为正)
      y: hudY,          // 游戏 HUD Y (南北，北为正)
      z: gz,            // 兼容旧字段：游戏内部世界 Z (北为负)
      uiZ: hudY,        // 兼容旧字段：游戏 HUD Y (北为正)
      h: gh             // 游戏 HUD Z / 高度 (上为正，可为 null)
    };
  };

  window.gameToLeaflet = function (x, z) {
    // 游戏内部 X, Z 转 Leaflet [lat, lng] -> [z, x]
    return [z, x];
  };

  var state = {
    layer: 18,
    selected: {},          // 当前层选中的分类 catalogId -> true（是 selectedByLayer[layer] 的引用）
    selectedByLayer: {},   // layerId -> {catalogId:true} 各层独立的分类选择，跨切层/刷新保持
    done: {},              // markerId -> true（已完成）
    custom: [],            // 自定义标点 [{id,name,desc,x,y,layer}]
    filter: 'all',         // all | done | undone
    showNames: true,
    showTaskNames: false,
    adding: false,         // 放置自定义标点模式
    groups: {},            // catalogId -> L.LayerGroup
    markers: {},           // markerId -> L.Marker
    customMarks: [],       // 自定义标点 L.Marker
    matExpanded: {},       // V1.9.0: z7 已展开的聚合（mid -> {clusterId:true}），展开后渲染为单点
    areaMarks: [],         // 区域名 L.Marker
    current: null,
    lastSearch: [],
    save: null,            // 存档同步结果 {分类名: {done, total}} 或 null
    saveVersion: null,     // 存档版本（如 v1.1.x/v1.2.x）
    areaOn: false,         // 区域轮廓总开关
    areaLayers: {}         // {current: L.LayerGroup}
  };

  /* ---------------- 工具 ---------------- */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function loadJson(key, def) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? def : v; }
    catch (e) { return def; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  /* ---------------- 数据访问 ---------------- */
  function catsOfLayer(layerId) {
    return CATALOGS.filter(function (c) {
      return c.layer === layerId && c.name && c.name !== '未命名' && !c.hidden && (c.count || 0) > 0;
    });
  }
  function catById(layerId, id) {
    for (var i = 0; i < CATALOGS.length; i++) {
      var c = CATALOGS[i];
      if (c.layer === layerId && c.id === id) return c;
    }
    return null;
  }
  function countDone(catId) {
    var n = 0;
    for (var i = 0; i < MARKERS.length; i++) {
      var m = MARKERS[i];
      if (m.layer === state.layer && m.cat === catId && state.done[m.id]) n++;
    }
    return n;
  }

  /* ---------------- 地图初始化 ---------------- */
  // objmap-totk（zeldamods.org）坐标系：游戏内坐标 X∈[-6000,6000]（东向）、Z∈[-5000,5000]（北为负）。
  // Leaflet latlng = (Z, X)；CRS = CRS.Simple + 站点原版 transformation（scale = 2^zoom）。
  // 瓦片网格 z3=6x5 z4=12x10 z5=24x20 z6=47x40 z7=94x79，与 24000x20000 原图（z7）逐级 1/2 吻合。
  var TOTK_CRS = L.Util.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(4 / 256, 24000 / 256, 4 / 256, 20000 / 256)
  });
  var TILE_BOX = L.latLngBounds([-5000, -6000], [5000, 6000]);
  var CENTER = [-140.80, -298.54]; // 监视堡垒（游戏坐标）

  var map = L.map('map', {
    crs: TOTK_CRS,
    center: CENTER,
    zoom: 5,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.5,
    wheelPxPerZoomLevel: 140,
    doubleClickZoom: false,
    maxBounds: TILE_BOX.pad(0.6), // 宽裕平移缓冲（对齐 BOTWmap，彻底消灭左侧栏遮挡）
    maxBoundsViscosity: 0.2       // 柔性边界，允许自由拖拽露出左下角点位
  });

  /* 右下角缩放控件（百分比 / ＋－ / 全图 / 定位，参考 BOTWmap #zoomControls） */
  function updateZoomPct() {
    var el = $('zoomPct');
    if (!el) return;
    var z = map.getZoom();
    el.textContent = Math.round(Math.pow(2, z - MIN_ZOOM) * 100) + '%';
  }
  $('zoomIn').addEventListener('click', function () { map.zoomIn(); });
  $('zoomOut').addEventListener('click', function () { map.zoomOut(); });
  $('zoomFit').addEventListener('click', function () {
    map.fitBounds(TILE_BOX, { animate: true });
    toast(tr('toast.fitAll', '已回到全图'));
  });
  $('zoomLocate').addEventListener('click', function () {
    // V1.8.3: 实时服务在线时「定位 + 开关视图跟随」；离线回监视堡垒
    if (window.LIVENAV && LIVENAV.online()) {
      LIVENAV.toggleFollow();
      return;
    }
    map.flyTo(CENTER, 5, { duration: 0.6 });
    toast(tr('toast.locatedBase', '已定位到监视堡垒'));
  });
  map.on('zoomend moveend', updateZoomPct);
  updateZoomPct();

    /* 全局 Canvas 高性能标点渲染图层（接管全量常规标点与大世界宝箱，万级标点 60fps） */
  if (typeof TotkCanvasLayer !== 'undefined') {
    state.canvasLayer = new TotkCanvasLayer(map, {
      isDone: function (m) {
        var doneId = m.korokStartId || m.id;
        if (!state.done || !state.done[doneId]) return false;
        return (state.doneSource && state.doneSource[doneId]) || 'save';
      },
      showNames: !!state.showNames,
      showTaskNames: !!state.showTaskNames,
      labelMinZoom: LABEL_MIN_ZOOM,
      getLabel: function (m) {
        var isDone = !!(state.done && state.done[m.korokStartId || m.id]);
        var disp = formatMapLabel(m);
        return (isDone ? '✓ ' : '') + disp;
      },
      getMarkerSize: function (m, zoom) {
        var group = '位置';
        if (m.drop || m.drop_zh || m.type === 'chest' || (m.id && String(m.id).indexOf('c_') === 0)) {
          group = '收集';
        } else {
          var cat = catById(state.layer, m.cat);
          if (cat && cat.groupCn) group = cat.groupCn;
        }
        return (typeof getGroupIconSize === 'function') ? getGroupIconSize(group, zoom) : 24;
      },
      getIconUrl: function (m) {
        if (m.iconUrl) return m.iconUrl;
        if (m.icon) {
          if (m.icon.indexOf('/') !== -1 || m.icon.indexOf('data:') === 0 || m.icon.indexOf('http') === 0) return m.icon;
          return 'assets/icons/' + m.icon;
        }
        if (m.drop || m.drop_zh || m.type === 'chest' || (m.id && String(m.id).indexOf('c_') === 0)) {
          return 'assets/icons/origin_3845393_77466.png';
        }
        var cat = catById(state.layer, m.cat);
        if (cat && cat.icon) return 'assets/icons/' + cat.icon;
        return null;
      }
    });

    state.canvasLayer.on('click', function (m, e) {
      if (m.drop || m.drop_zh || m.type === 'chest' || (m.id && String(m.id).indexOf('c_') === 0)) {
        openChestDetail(m, e);
      } else {
        openDetail(m, e);
      }
    });

    /* 密集/重叠标点：弹候选列表让玩家自己挑（单点仍走上面的直达卡片） */
    state.canvasLayer.on('multiclick', function (cands, e) {
      var list = [];
      for (var i = 0; i < cands.length; i++) list.push(cands[i].marker);
      showPickList(list, e);
    });
  }

  function setTileLayer(layerId) {
    if (map && map.setTileLayerKey) {
      map.setTileLayerKey(LAYER_KEY[layerId] || 'ground');
    }
  }

  /* ---------------- 完成状态（双层分离：存档层 + 多套手动标记方案） ---------------- */
  function defaultManualProfiles() {
    return {
      active: 'default',
      updatedAt: 0,
      profiles: {
        default: { name: '默认方案', done: {}, undone: {} }
      }
    };
  }
  function getActiveManualProfile() {
    if (!state.manualProfiles || !state.manualProfiles.profiles) {
      state.manualProfiles = defaultManualProfiles();
    }
    var mp = state.manualProfiles;
    if (!mp.profiles[mp.active]) {
      mp.active = 'default';
      if (!mp.profiles.default) mp.profiles.default = { name: '默认方案', done: {}, undone: {} };
    }
    var cur = mp.profiles[mp.active];
    if (!cur.done || typeof cur.done !== 'object') cur.done = {};
    if (!cur.undone || typeof cur.undone !== 'object') cur.undone = {};
    return cur;
  }
  function rebuildMergedDone() {
    var set = {};
    var src = {};
    var saveObj = state.saveDone || {};
    for (var sid in saveObj) {
      if (saveObj[sid]) {
        set[sid] = true;
        src[sid] = 'save';
      }
    }
    var cur = getActiveManualProfile();
    for (var did in cur.done) {
      if (cur.done[did]) {
        set[did] = true;
        if (!src[did]) src[did] = 'manual';
      }
    }
    for (var uid in cur.undone) {
      if (cur.undone[uid]) {
        delete set[uid];
        delete src[uid];
      }
    }
    // 运送营地与起点联动：起点完成则目的地营地同步完成并继承来源
    if (Array.isArray(MARKERS)) {
      for (var mi = 0; mi < MARKERS.length; mi++) {
        var mk = MARKERS[mi];
        if (mk && mk.korokStartId && set[mk.korokStartId]) {
          set[mk.id] = true;
          if (!src[mk.id]) src[mk.id] = src[mk.korokStartId] || 'save';
        }
      }
    }
    // 宝箱 ↔ 装备双向完成态联动（仅限同坐标 1:1 绑定的 TOTK_CHEST_TO_EQUIP）
    if (window.TOTK_CHEST_TO_EQUIP) {
      for (var cId in window.TOTK_CHEST_TO_EQUIP) {
        var eqList = window.TOTK_CHEST_TO_EQUIP[cId];
        if (!eqList || !eqList.length) continue;
        if (set[cId]) {
          for (var eki = 0; eki < eqList.length; eki++) {
            var eqId = eqList[eki];
            if (cur.undone[eqId]) continue;
            set[eqId] = true;
            if (!src[eqId]) src[eqId] = src[cId] || 'save';
          }
        } else if (!cur.undone[cId]) {
          for (var eki2 = 0; eki2 < eqList.length; eki2++) {
            var eqId2 = eqList[eki2];
            if (set[eqId2]) {
              set[cId] = true;
              if (!src[cId]) src[cId] = src[eqId2] || 'save';
              break;
            }
          }
        }
      }
    }
    state.done = set;
    state.doneSource = src;
  }
  function dedupeManualAgainstSave() {
    var saveObj = state.saveDone || {};
    var mp = state.manualProfiles;
    if (!mp || !mp.profiles) return false;
    var changed = false;
    Object.keys(mp.profiles).forEach(function (pid) {
      var p = mp.profiles[pid];
      if (!p || !p.done) return;
      Object.keys(p.done).forEach(function (id) {
        if (saveObj[id]) {
          delete p.done[id];
          changed = true;
        }
      });
    });
    return changed;
  }
  function loadDone() {
    var hasSaveKey = localStorage.getItem(LS_SAVE_DONE) !== null;
    var hasMpKey = localStorage.getItem(LS_MANUAL_PROFILES) !== null;
    state.saveDone = loadJson(LS_SAVE_DONE, {});
    var mp = loadJson(LS_MANUAL_PROFILES, null);
    if (!mp || typeof mp !== 'object' || !mp.profiles) {
      mp = defaultManualProfiles();
    }
    if (!hasSaveKey && !hasMpKey) {
      var legacy = loadJson(LS_DONE, null);
      if (legacy && typeof legacy === 'object' && Object.keys(legacy).length > 0) {
        mp.profiles.default.done = legacy;
        saveJson(LS_MANUAL_PROFILES, mp);
      }
    }
    state.manualProfiles = mp;
    getActiveManualProfile();
    if (dedupeManualAgainstSave()) {
      saveJson(LS_MANUAL_PROFILES, state.manualProfiles);
    }
    rebuildMergedDone();
  }
  function saveDone(pushRemote) {
    if (!state.manualProfiles) state.manualProfiles = defaultManualProfiles();
    if (pushRemote) {
      state.manualProfiles.updatedAt = Date.now();
    }
    saveJson(LS_SAVE_DONE, state.saveDone || {});
    saveJson(LS_MANUAL_PROFILES, state.manualProfiles);
    saveJson(LS_DONE, state.done || {});
    if (pushRemote && window.LIVENAV && typeof window.LIVENAV.pushManualMarks === 'function') {
      window.LIVENAV.pushManualMarks(state.manualProfiles);
    }
  }
  function refreshAfterDoneChange(pushRemote) {
    rebuildMergedDone();
    saveDone(pushRemote !== false);
    renderMarkers();
    renderAreas();
    if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
    buildCatalogPanel();
    updateCount();
    renderProgress();
    refreshOpenCard();
    if (typeof window._syncManualProfileUI === 'function') window._syncManualProfileUI();
  }
  function applyRemoteManualProfiles(remote) {
    if (!remote || typeof remote !== 'object' || !remote.profiles) return false;
    var localTs = (state.manualProfiles && state.manualProfiles.updatedAt) || 0;
    var remoteTs = Number(remote.updatedAt) || 0;
    if (remoteTs <= localTs) return false;
    state.manualProfiles = {
      active: (remote.active && remote.profiles[remote.active]) ? remote.active : 'default',
      updatedAt: remoteTs,
      profiles: remote.profiles
    };
    getActiveManualProfile();
    refreshAfterDoneChange(false);
    return true;
  }

  /* ---------------- 分类面板 ---------------- */
  /* 大分类组按钮（V2.6.0）：lastGroupCats = { 组key: [该组分类 id...] }，
     由 buildCatalogPanel() 每次重建时刷新，供组按钮统计与批量勾选使用 */
  var lastGroupCats = {};
  function grpBtnText(on, total, isEn) {
    if (!total) return '';
    if (isEn) return on === total ? 'Clear' : (on === 0 ? 'Select' : 'Select (' + on + '/' + total + ')');
    return on === total ? '清空本组' : (on === 0 ? '全选本组' : '全选（' + on + '/' + total + '）');
  }
  /* 刷新所有组按钮文案与透明度：勾选分类、切语言、重建面板后都要调 */
  function syncGroupBtns() {
    var list = $('catalogList');
    if (!list) return;
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    Array.prototype.forEach.call(list.querySelectorAll('.grp-btn'), function (btn) {
      if (btn.classList.contains('tk-grp-btn')) {
        if (window.TaskPanel && window.TaskPanel.syncBtn) {
          window.TaskPanel.syncBtn(btn);
        }
        return;
      }
      var ids = lastGroupCats[btn.getAttribute('data-grp')] || [];
      var on = ids.filter(function (id) { return !!state.selected[id]; }).length;
      btn.textContent = grpBtnText(on, ids.length, isEn);
      btn.style.opacity = (ids.length && on === ids.length) ? '1' : '0.75';
    });
  }

  /* 计算分类在当前图层的收集进度（已完成 / 总数） */
  function getCatProgress(c) {
    var total = c.count || 0;
    var done = 0;
    var cid = c.id;

    // 1. 官方大世界宝箱 (9901, 9902, 9903)
    if (cid === 9901 || cid === 9902 || cid === 9903) {
      if (window.TOTK_CHESTS_OFFICIAL && Array.isArray(window.TOTK_CHESTS_OFFICIAL)) {
        window.TOTK_CHESTS_OFFICIAL.forEach(function (ch) {
          if (ch.layer === c.layer) {
            if (state.done && state.done[ch.id]) done++;
          }
        });
      }
      return { done: done, total: total };
    }

    // 2. 双倍克洛格 (130 地表 98对/196点, 160 天空 2对/4点)
    if (cid === 130 || cid === 160) {
      var pairDone = 0;
      var pairTotal = 0;
      var checkedPairs = {};
      MARKERS.forEach(function (m) {
        if (m.cat === cid && m.layer === c.layer) {
          var startId = m.korokStartId || m.id;
          if (!checkedPairs[startId]) {
            checkedPairs[startId] = true;
            pairTotal++;
            if (state.done && (state.done[m.id] || (m.korokStartId && state.done[m.korokStartId]))) {
              pairDone++;
            }
          }
        }
      });
      return { done: pairDone, total: pairTotal || total };
    }

    // 3. 常规标点
    MARKERS.forEach(function (m) {
      if (m.cat === cid && m.layer === c.layer) {
        if (state.done && state.done[m.id]) done++;
      }
    });
    return { done: done, total: total };
  }

  function buildCatalogPanel() {
    var list = $('catalogList');
    var cats = catsOfLayer(state.layer);
    var groups = {};
    // 各层 groupIndex 基准不同（layer20 从 0 起，其余从 1 起），
    // 按相对顺序映射到标准分组名
    function gidx(c) {
      return (c.groupIndex === undefined || c.groupIndex === null) ? 1 : c.groupIndex;
    }
    var relIdx = [];
    cats.forEach(function (c) {
      var g = gidx(c);
      if (relIdx.indexOf(g) < 0) relIdx.push(g);
    });
    relIdx.sort(function (a, b) { return a - b; });
    /* ★ V2.1 M0：分组标题优先读分类自带的 groupCn，不再靠「第几组」猜名字。
     *
     * 旧逻辑（已移除）是把该层出现过的 groupIndex 排序后，按下标去
     * GROUP_ORDER 里取名字 —— 也就是「第 1 组叫位置、第 2 组叫收集」。
     * 只要往中间插入一个新组，或某个 count>0 的分类落进中间，
     * 整层标题就会整体错位（玩家会看到「装备」下面写着「克洛格」）。
     *
     * 现在 groupCn 由 tools/add_group_cn.py 按 (layer, groupIndex) 写入，
     * 且脚本内置「与旧渲染逐条比对」的回归校验，保证显示结果零变化。
     * 下面的按下标推断保留作兜底，老数据（没有 groupCn）仍能正常显示。
     */
    var groupName = {};
    var byIndex = {};
    cats.forEach(function (c) { byIndex[gidx(c)] = c; });
    relIdx.forEach(function (g, i) {
      var explicit = byIndex[g] && byIndex[g].groupCn;
      groupName[g] = explicit || GROUP_NAME[GROUP_ORDER[i]] || '其他';
    });

    cats.forEach(function (c) {
      var g = gidx(c);
      if (!groups[g]) groups[g] = [];
      groups[g].push(c);
    });

    var html = '';
    if (window.TaskPanel && window.TaskPanel.getPanelHtml) {
      html += window.TaskPanel.getPanelHtml(state.layer);
    }
    lastGroupCats = {};
    relIdx.forEach(function (g) {
      var cs = groups[g];
      if (!cs || !cs.length) return;
      lastGroupCats[g] = cs.map(function (c) { return c.id; });
      /* V2.6.0：大分类一键全选 / 清空（对齐 BOTWmap ui.js 的 .lg-btn 组按钮）
         ★ title 直接按当前语言取值，不能写死中文：切英文时 onChange 会重建本面板，
           写死值会让 I18N.updateDOM() 之后又变回中文（端到端扫描会报残留）。 */
      var grpTip = window.I18N ? window.I18N.t('cat.groupToggleTip', '一键勾选 / 取消本组全部分类') : '一键勾选 / 取消本组全部分类';
      html += '<div class="group-title"><span class="gt-name">' + esc(window.I18N ? window.I18N.groupOf(groupName[g]) : groupName[g]) + '</span>' +
        '<button type="button" class="grp-btn" data-grp="' + g + '" data-i18n-title="cat.groupToggleTip" title="' + esc(grpTip) + '"></button></div>';
      html += '<div class="cat-grid">';
      var hasSaveData = state.done && Object.keys(state.done).length > 0;
      cs.forEach(function (c) {
        var on = state.selected[c.id] ? ' active' : '';
        var prog = getCatProgress(c);
        var isAllDone = hasSaveData && prog.total > 0 && prog.done >= prog.total;
        var doneClass = isAllDone ? ' cat-done' : '';
        var countText = hasSaveData ? (prog.done + '/' + prog.total) : String(c.count);
        html += '<div class="cat-item' + on + doneClass + '" data-cat="' + c.id + '">' +
          (c.icon ? '<img src="assets/icons/' + esc(c.icon) + '" alt="">' : '<img src="assets/icons/origin_3845393_70484.png" alt="">') +
          '<span class="cat-name">' + esc(window.I18N ? window.I18N.catOf(c.name) : c.name) + '</span>' +
          '<span class="cat-count">' + esc(countText) + '</span>' +
          '</div>';
      });
      html += '</div>';
    });
    if (!html) html = '<div class="sr-empty">当前图层暂无标点分类</div>';
    list.innerHTML = html;
    if (window.TaskPanel && window.TaskPanel.bindEvents) {
      window.TaskPanel.bindEvents(list, state.layer);
    } else if (window.TaskPanel && window.TaskPanel.inject) {
      window.TaskPanel.inject();
    }

    Array.prototype.forEach.call(list.querySelectorAll('.cat-item:not(.tk-cat)'), function (el) {
      el.addEventListener('click', function () {
        var id = Number(el.getAttribute('data-cat'));
        if (state.selected[id]) delete state.selected[id];
        else state.selected[id] = true;
        el.classList.toggle('active');
        saveSelected();          // 按层落盘，切层/刷新后仍保持
        renderMarkers();
        updateCount();
        syncGroupBtns();         // 组内勾选变化 → 组按钮文案跟着变（全选（2/10））
      });
    });

    /* 组按钮：全开时点=清空本组，否则=全选本组（BOTWmap 同款行为） */
    Array.prototype.forEach.call(list.querySelectorAll('.grp-btn:not(.tk-grp-btn)'), function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var ids = lastGroupCats[btn.getAttribute('data-grp')] || [];
        if (!ids.length) return;
        var on = ids.filter(function (id) { return !!state.selected[id]; }).length;
        var turnOn = on < ids.length;
        ids.forEach(function (id) {
          if (turnOn) state.selected[id] = true;
          else delete state.selected[id];
        });
        Array.prototype.forEach.call(list.querySelectorAll('.cat-item'), function (el) {
          var cid = Number(el.getAttribute('data-cat'));
          if (ids.indexOf(cid) >= 0) el.classList.toggle('active', turnOn);
        });
        saveSelected();
        renderMarkers();
        updateCount();
        syncGroupBtns();
      });
    });

    syncGroupBtns();
  }

  /* ---------------- 分类选择（按层保持） ----------------
   * 背景：原先 state.selected 是单一对象，switchLayer() 每次切层都调 selectDefault()
   *   把它清空重建 → 用户在「地上」勾的驿站/村庄，切到地下再切回来就没了。
   * 现在：state.selectedByLayer[layer] 各层独立保存，切层时恢复本层选择；
   *   本层从未选过才回退到默认分类。state.selected 始终指向当前层那份，
   *   渲染逻辑（renderMarkers / buildCatalogPanel 等）无需改动。
   * 同时落盘 localStorage，刷新页面也保持。 */
  var _applyingRemoteUiPrefs = false;
  function notifyUiPrefsChanged() {
    if (_applyingRemoteUiPrefs) return;
    try { window.dispatchEvent(new CustomEvent('totk-ui-prefs-changed')); } catch (e) {}
  }
  window._totkNotifyUiPrefs = notifyUiPrefsChanged;

  var _activeCatSetCache = null;
  function getActiveCatSet() {
    if (_activeCatSetCache) return _activeCatSetCache;
    var set = {};
    var all = window.TOTK_CATALOGS || CATALOGS || [];
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (c && c.id != null) set[String(c.id)] = true;
    }
    /* 明确排除历史废弃分类 */
    ['75', '98', '120', '228', '175'].forEach(function (id) { delete set[id]; });
    _activeCatSetCache = set;
    return set;
  }
  function pruneSelectedMap(sel) {
    if (!sel || typeof sel !== 'object') return sel;
    var active = getActiveCatSet();
    Object.keys(sel).forEach(function (id) {
      if (!active[String(id)]) delete sel[id];
    });
    return sel;
  }

  function saveSelected() {
    saveJson(LS_SELECTED, state.selectedByLayer);
    notifyUiPrefsChanged();
  }
  function loadSelected() {
    state.selectedByLayer = loadJson(LS_SELECTED, {}) || {};
    /* 按 ACTIVE_CATS 白名单统一清洗所有层的历史旧缓存，杜绝废弃分类复活 */
    Object.keys(state.selectedByLayer).forEach(function (k) {
      pruneSelectedMap(state.selectedByLayer[k]);
    });
  }
  /* 保证 state.selected 指向当前层的对象（首次时建空对象） */
  function bindSelected() {
    var l = state.layer;
    if (!state.selectedByLayer[l]) state.selectedByLayer[l] = {};
    state.selected = pruneSelectedMap(state.selectedByLayer[l]);
    delete state.selected[202];
    delete state.selected[216];
    delete state.selected[188];
    delete state.selected[189];
    delete state.selected[203];
    delete state.selected[80];
    delete state.selected[103];
    delete state.selected[125];
  }
  /* 该层是否已经由用户选过（区别于"默认兜底"） */
  function hasUserSelection(l) {
    return !!(state.selectedByLayer[l] && Object.keys(state.selectedByLayer[l]).length);
  }

  function selectDefault() {
    bindSelected();
    if (hasUserSelection(state.layer)) return;   // 已有本层选择，原样恢复
    var def = { 18: [62, 63, 74], 19: [86, 87, 97], 20: [108, 109, 110] };
    var list = def[state.layer] || [];
    catsOfLayer(state.layer).forEach(function (c) {
      if (list.indexOf(c.id) >= 0) state.selected[c.id] = true;
    });
    if (!Object.keys(state.selected).length) {
      // 兜底：默认选中每层前 3 个分类
      catsOfLayer(state.layer).slice(0, 3).forEach(function (c) { state.selected[c.id] = true; });
    }
    saveSelected();
  }

  /* ---------------- 完成隐藏与尺寸分级规范（V2.5.2 · 全存档项覆盖） ---------------- */
  function getMarkerHideType(catName, m) {
    if (!catName) return null;
    if (catName === '神庙') return 'shrine';
    if (catName === '鸟望台') return 'tower';
    if (catName === '破魔之根' || catName === '树根') return 'root';
    if (catName === '克洛格' || catName === '双倍克洛格') return 'korok';
    if (catName === '宝箱' || catName === '大世界宝箱' || catName === '官方宝箱') return 'chest';
    if (catName === '武器' || catName === '弓与箭' || catName === '弓箭' || catName === '盾牌' || catName === '防具') return 'equip';
    if (catName === '卡邦达' || catName === '松达告示牌' || catName === '卡邦达立牌') return 'sign';
    if (catName === '任务') return 'task';
    // 官方格廉斯勋章 6 类 BOSS（明确排除日常刷取的人马/莱尼尔）
    if (catName === '西诺克斯' || catName === '独眼巨人' || catName === '岩石巨人' || catName === '方块魔像' ||
        catName === '莫尔德拉吉克' || catName === '巨霸迦马' || catName === '古栗欧克') return 'boss';
    if (catName === '魔犹伊' || catName === '魔犹伊遗失物') return 'bubbul';
    if (catName === '井') return 'well';
    if (catName === '滑翔帆的布料' || catName === '滑翔伞布料') return 'fabric';
    if (catName === '贤者的遗志') return 'sage';
    if (catName === '残旧的地图') return 'tmap';
    if (catName === '设计图石板') return 'schematic';
    if (catName === '龙之泪') return 'tear';
    if (catName === '洞窟' || catName === '洞穴入口') return 'cave';
    if (catName === '深穴' || catName === '地洞入口') return 'chasm';
    if (catName === '神殿') return 'temple';
    if (catName === '左纳乌制造机') return 'dispenser';
    if (catName === '大妖精之泉') return 'fairy';
    if (catName === '魔人像') return 'bargainer';
    if (catName === '特殊NPC' && m) {
      var nm = String(m.name || '');
      if (nm.indexOf('魔人像') >= 0) return 'bargainer';
      if (nm.indexOf('马神') >= 0 || nm.indexOf('马泷') >= 0) return 'fairy';
    }
    return null;
  }

  function isDoneHidden(hideType) {
    if (SETTINGS.doneMode !== 'hide') return false;
    if (!hideType) return false;
    if (!SETTINGS.hideDoneTypes) return true;
    return !!SETTINGS.hideDoneTypes[hideType];
  }

  /* 3-Tier 视觉阶梯分级（T1地标 / T2任务与BOSS设施 / T3散点装备） */
  function getMarkerTier(catName) {
    if (!catName) return 'T3';
    if (catName === '神庙' || catName === '鸟望台' || catName === '破魔之根' || catName === '树根') {
      return 'T1';
    }
    if (catName === '西诺克斯' || catName === '独眼巨人' || catName === '岩石巨人' || catName === '方块魔像' ||
        catName === '莫尔德拉吉克' || catName === '巨霸迦马' || catName === '古栗欧克' ||
        catName === '古代研究所' || catName === '神殿' || catName === '大妖精之泉' ||
        catName === '左纳乌制造机' || catName === '村庄' || catName === '驿站' ||
        catName === '任务' || catName.startsWith('瘴气魔')) {
      return 'T2';
    }
    return 'T3';
  }

  /* V2.5.2 标准尺寸矩阵（整体≤32px）：
   * T1: z3=24, z4=26, z5=28, z6=30, z7=32
   * T2: z3=22, z4=24, z5=26, z6=28, z7=32
   * T3: z3=20, z4=22, z5=24, z6=26, z7=30 */
  /* 老大定调尺寸阶梯：z3与z4相同，z5与z6相同，z7最大
   * T1: z3/z4=24, z5/z6=28, z7=32
   * T2: z3/z4=22, z5/z6=26, z7=30
   * T3: z3/z4=18, z5/z6=22, z7=26 */
  /* ---------------- 7大分类图标尺寸自定义矩阵（V2.7.0） ----------------
   * 支持左侧 7 大分类（任务、位置、收集、装备、地点、怪物、材料）在 z3-z7 的独立参数配置 */
  var LS_ICON_MATRIX = 'totkmap_icon_matrix_v4';
  var LS_ICON_PRESET = 'totkmap_icon_preset_v3';
  var MATRIX_GROUPS = ['任务', '位置', '收集', '装备', '地点', '怪物', '材料'];
  var MATRIX_ZOOMS = [3, 4, 5, 6, 7];

  function makeUniformPreset(px) {
    var out = {};
    MATRIX_GROUPS.forEach(function (g) {
      out[g] = { 3: px, 4: px, 5: px, 6: px, 7: px };
    });
    return out;
  }

  var PRESET_COMPACT = makeUniformPreset(26);
  var PRESET_UNIFORM = makeUniformPreset(30);
  var PRESET_LARGE = makeUniformPreset(34);

  var iconMatrix = loadJson(LS_ICON_MATRIX, null);
  if (!iconMatrix) {
    iconMatrix = JSON.parse(JSON.stringify(PRESET_UNIFORM));
  }
  var currentIconPreset = localStorage.getItem(LS_ICON_PRESET) || 'uniform';

  function saveIconMatrix() {
    saveJson(LS_ICON_MATRIX, iconMatrix);
    localStorage.setItem(LS_ICON_PRESET, currentIconPreset);
  }

  function getGroupIconSize(group, z) {
    var cz = Math.max(3, Math.min(7, Math.round(z || (map ? map.getZoom() : 5))));
    var grp = iconMatrix[group] || iconMatrix['位置'] || PRESET_UNIFORM['位置'];
    return grp[cz] || 30;
  }

  function calcIconSize(tier, zoom) {
    var z = (typeof zoom === 'number') ? zoom : (map ? map.getZoom() : 5);
    var grpName = tier === 'T1' ? '位置' : (tier === 'T3' ? '收集' : '地点');
    return getGroupIconSize(grpName, z);
  }
  window.TOTK_GET_TIER_SIZE = calcIconSize;
  window.TOTK_GET_GROUP_SIZE = getGroupIconSize;

  function updateCount() {
    var total = 0, done = 0;
    var cats = {};
    catsOfLayer(state.layer).forEach(function (c) { cats[c.id] = c; });
    for (var i = 0; i < MARKERS.length; i++) {
      var m = MARKERS[i];
      if (m.layer !== state.layer || !state.selected[m.cat]) continue;
      if (m.korokStartId) continue;   // 营地图标由 korok-layer 画，不重复计数
      var isDone = !!state.done[m.id];
      var cat = cats[m.cat];
      var hideType = cat ? getMarkerHideType(cat.name, m) : null;
      /* V2.5.2：支持全分类细分选择性隐藏已完成标点 */
      if (isDone && isDoneHidden(hideType)) continue;
      total++;
      if (isDone) done++;
    }
  }

  /* ---------------- 标记渲染 ---------------- */
  /* V2.5.2：3-Tier 尺寸分级与缩放自适应，缓存按 图标+尺寸 双 key */
  var iconCache = {};
  function iconFor(cat, m) {
    var iconName = (m && m.icon) || (cat && cat.icon);
    if (!iconName) return null;
    var tier = getMarkerTier(cat ? cat.name : '');
    var sz = calcIconSize(tier);
    var key = iconName + '#' + sz;
    if (!iconCache[key]) {
      iconCache[key] = L.icon({
        iconUrl: 'assets/icons/' + iconName,
        iconSize: [sz, sz],
        iconAnchor: [sz / 2, sz / 2],
        popupAnchor: [0, -10]
      });
    }
    return iconCache[key];
  }
  /* V1.9.3 完成标记：图标本体 100% 清晰 + 右上角绿色小勾（参考游戏内洞穴「已拿魔犹伊遗失物」打勾，
   * 统一语义：已标记完成 = 右上角打勾）。divIcon 仅用于完成点，未完成仍用 L.icon，无性能负担
   * V2.5.2：尺寸跟随分级与缩放设置 */
  var doneIconCache = {};
  function doneIconFor(cat, m) {
    var iconName = (m && m.icon) || (cat && cat.icon);
    if (!iconName) return null;
    var tier = getMarkerTier(cat ? cat.name : '');
    var sz = calcIconSize(tier);
    var key = iconName + '#' + sz;
    if (!doneIconCache[key]) {
      doneIconCache[key] = L.divIcon({
        className: 'mk-done-icon',
        html: '<img src="assets/icons/' + iconName + '" width="' + sz + '" height="' + sz + '" alt="" style="opacity:0.65;filter:grayscale(35%);">' +
              '<span class="mk-done-check">✓</span>',
        iconSize: [sz, sz],
        iconAnchor: [sz / 2, sz / 2],
        popupAnchor: [0, -10]
      });
    }
    return doneIconCache[key];
  }

    /* Canvas 架构兼容代理：为每个标点提供轻量代理对象，0 DOM 负担且 100% 满足既有系统对 state.markers 的接口调用 */
  function createProxyMarker(m) {
    var lat = (m.x !== undefined && m.y !== undefined) ? Number(m.x) : (m.z !== undefined ? Number(m.z) : 0);
    var lng = (m.x !== undefined && m.y !== undefined) ? Number(m.y) : (m.x !== undefined ? Number(m.x) : 0);
    var ll = (typeof L !== 'undefined' && L.latLng) ? L.latLng(lat, lng) : { lat: lat, lng: lng };
    return {
      _totkMarker: m,
      getLatLng: function () { return ll; },
      setLatLng: function (nll) { ll = nll; },
      isTooltipOpen: function () { return false; },
      openTooltip: function () { return this; },
      closeTooltip: function () { return this; },
      bindTooltip: function () { return this; },
      unbindTooltip: function () { return this; },
      setIcon: function () { return this; },
      getElement: function () { return null; }
    };
  }

  function renderMarkers() {
    Object.keys(state.groups).forEach(function (k) {
      if (map.hasLayer(state.groups[k])) map.removeLayer(state.groups[k]);
    });
    state.groups = {};
    state.markers = {};

    var cats = {};
    catsOfLayer(state.layer).forEach(function (c) { cats[c.id] = c; });

    var activeCatSet = getActiveCatSet();
    var activeMarkers = [];
    MARKERS.forEach(function (m) {
      if (m.layer !== state.layer) return;
      if (!activeCatSet[String(m.cat)]) return;
      if (!state.selected[m.cat]) return;
      /* V2.6.0：朋友的营地（运送终点）由 korok-layer 绘制连线，这里跳过 */
      if (m.korokStartId) return;
      var isDone = !!state.done[m.id];
      var cat = cats[m.cat];
      var hideType = cat ? getMarkerHideType(cat.name, m) : null;
      /* V2.5.2：已完成细分隐藏判断 */
      if (isDone && isDoneHidden(hideType)) return;
      if (state.filter === 'done' && !isDone) return;
      if (state.filter === 'undone' && isDone) return;

      activeMarkers.push(m);
      state.markers[m.id] = createProxyMarker(m);
    });

    /* 官方大世界宝箱分层数据收集 */
    var chestCatId = (state.layer === 20 ? 9903 : (state.layer === 19 ? 9902 : 9901));
    var activeChests = [];
    if (state.selected[chestCatId] && window.TOTK_CHESTS_OFFICIAL && Array.isArray(window.TOTK_CHESTS_OFFICIAL)) {
      window.TOTK_CHESTS_OFFICIAL.forEach(function (ch) {
        if (ch.layer !== state.layer) return;
        var isDone = !!state.done[ch.id];
        var hideType = 'chest';
        if (isDone && isDoneHidden(hideType)) return;
        if (state.filter === 'done' && !isDone) return;
        if (state.filter === 'undone' && isDone) return;
        activeChests.push(ch);
        state.markers[ch.id] = createProxyMarker(ch);
      });
    }

    if (state.canvasLayer) {
      state.canvasLayer.setShowNames(!!state.showNames);
      state.canvasLayer.setData(activeMarkers.concat(activeChests));
    } else {
      // 兼容兜底：若未加载 CanvasLayer 则降级为原生 DOM Marker
      activeMarkers.concat(activeChests).forEach(function (m) {
        var isDone = !!state.done[m.id];
        var cat = cats[m.cat] || (m.drop ? cats[chestCatId] : null);
        var icon = isDone ? doneIconFor(cat, m) : iconFor(cat, m);
        var opt = { riseOnHover: true };
        if (icon) opt.icon = icon;
        var lat = (m.z !== undefined && m.x !== undefined) ? m.z : m.x;
        var lng = (m.z !== undefined && m.x !== undefined) ? m.x : m.y;
        var mk = L.marker([lat, lng], opt);
        mk._totkMarker = m;
        var dispName = window.I18N ? window.I18N.nameOf(m) : (m.name || m.full || m.drop_zh || m.drop);
        mk.bindTooltip((isDone ? '✓ ' : '') + dispName, {
          direction: 'top',
          offset: [0, -12],
          className: 'mk-label' + (isDone ? ' done-label' : '')
        });
        (function (mm) {
          mk.on('click', function (e) {
            if (mm.drop || mm.drop_zh || mm.type === 'chest') openChestDetail(mm, e);
            else openDetail(mm, e);
          });
        })(m);
        var gid = m.cat || chestCatId;
        if (!state.groups[gid]) state.groups[gid] = L.layerGroup();
        state.groups[gid].addLayer(mk);
      });
      Object.keys(state.groups).forEach(function (k) { state.groups[k].addTo(map); });
    }

    refreshLabels();
  }

  /* 地图缩放时同步更新常规标点尺寸（O(1) setIcon，无需重建图层） */
  var lastMarkerZoom = null;
  function updateMarkerSizes() {
    if (state.canvasLayer) state.canvasLayer.redraw();
    var z = Math.round(map.getZoom());
    if (z === lastMarkerZoom) return;
    lastMarkerZoom = z;
    var cats = {};
    catsOfLayer(state.layer).forEach(function (c) { cats[c.id] = c; });
    for (var id in state.markers) {
      var mk = state.markers[id];
      if (!mk || !mk._totkMarker) continue;
      var m = mk._totkMarker;
      var isDone = !!state.done[m.id];
      var cat = cats[m.cat] || (m.id && String(m.id).indexOf('c_') === 0 ? cats[state.layer === 20 ? 9903 : (state.layer === 19 ? 9902 : 9901)] : null);
      var icon = isDone ? doneIconFor(cat, m) : iconFor(cat, m);
      if (icon) mk.setIcon(icon);
    }
    if (window.TaskPanel && window.TaskPanel.updateSizes) {
      window.TaskPanel.updateSizes();
    }
  }
  map.on('zoomend', updateMarkerSizes);

  // 视口内名称标签：缩放级别足够且开启名称时显示
  function refreshLabels() {
    if (state.canvasLayer) {
      state.canvasLayer.setShowNames(!!state.showNames);
      if (state.canvasLayer.setShowTaskNames) state.canvasLayer.setShowTaskNames(!!state.showTaskNames);
    }
    var z = map.getZoom();
    var bounds = map.getBounds();
    for (var id in state.markers) {
      var mk = state.markers[id];
      if (!mk) continue;
      var show = state.showNames && z >= LABEL_MIN_ZOOM && bounds.contains(mk.getLatLng());
      if (show) { if (!mk.isTooltipOpen()) mk.openTooltip(); }
      else { if (mk.isTooltipOpen()) mk.closeTooltip(); }
    }
  }

  var LS_LOC_HL = 'totkmap.locHighlight.v1';

  function isLocHighlightOn() {
    try { return localStorage.getItem(LS_LOC_HL) !== '0'; } catch (e) { return true; }
  }
  function setLocHighlightOn(on) {
    try { localStorage.setItem(LS_LOC_HL, on ? '1' : '0'); } catch (e) {}
  }

  /* ---------------- 区域探索度统计（口径 A：不含宝箱，双倍克洛格按对计 1） ---------------- */
  function computeRegionExploreStats() {
    var idx = window.TOTK_REGION_EXPLORE_INDEX;
    if (!idx || !idx.areaToRegion || !idx.regions) return null;
    var hasProgress = !!(state.save || (Array.isArray(state.visitedLocations) && state.visitedLocations.length > 0) || Object.keys(state.done || {}).length > 0);
    if (!hasProgress) return null;
    var visitedSet = new Set(Array.isArray(state.visitedLocations) ? state.visitedLocations : []);
    var stats = {};
    var prefix = state.layer + ':';
    for (var rk in idx.regions) {
      if (rk.indexOf(prefix) !== 0) continue;
      var bucket = idx.regions[rk];
      var mArr = bucket.m || [];
      var lArr = bucket.l || [];
      var done = 0, total = mArr.length + lArr.length;
      for (var mi = 0; mi < mArr.length; mi++) {
        if (state.done && state.done[mArr[mi]]) done++;
      }
      for (var li = 0; li < lArr.length; li++) {
        if (visitedSet.has(lArr[li])) done++;
      }
      var pct = total > 0 ? Math.round((done / total) * 1000) / 10 : 0;
      stats[rk] = { done: done, total: total, pct: pct };
    }
    return stats;
  }

  /* ---------------- 区域名 ---------------- */
  function renderAreas() {
    state.areaMarks.forEach(function (a) { map.removeLayer(a.mk); });
    state.areaMarks = [];
    if (map.setAreaLabels) {
      var list = [];
      var locTotal = (window.TOTK_LOCATIONS_INDEX && window.TOTK_LOCATIONS_INDEX.length) || 334;
      var hlActive = isLocHighlightOn() && Array.isArray(state.visitedLocations) && state.visitedLocations.length > 0 && state.visitedLocations.length < locTotal;
      var visitedSet = hlActive ? new Set(state.visitedLocations) : null;
      var regIdx = window.TOTK_REGION_EXPLORE_INDEX;
      var showRegPct = SETTINGS.showRegionPct !== false;
      var regStats = (showRegPct && regIdx) ? computeRegionExploreStats() : null;
      var isEn = window.I18N && window.I18N.getLang() === 'en';
      for (var i = 0; i < AREAS.length; i++) {
        var a = AREAS[i];
        if (a.layer !== state.layer || !a.name) continue;
        var vis = a.visible ? String(a.visible).split(',').map(Number) : null;
        var aName = window.I18N ? (window.I18N.nameOf(a.name) || a.name) : a.name;
        var isUnvisited = !!(hlActive && a.locHash && visitedSet && !visitedSet.has(a.locHash));
        var item = { x: a.x, y: a.y, name: aName, vis: vis, size: a.size || 14, prio: a.prio || 5, unvisited: isUnvisited };
        if (regStats && regIdx && regIdx.areaToRegion) {
          var rk = regIdx.areaToRegion[String(a.id)];
          var st = rk ? regStats[rk] : null;
          if (st && st.total > 0) {
            var pctStr = (st.pct === Math.floor(st.pct)) ? String(st.pct) : st.pct.toFixed(1);
            item.subText = isEn ? (pctStr + '%') : ('探索度 ' + pctStr + '%');
            item.subFull = st.done >= st.total;
          }
        }
        list.push(item);
      }
      map.setAreaLabels(list);
      if (map._rebuildStaticCache) { map._rebuildStaticCache(); map._scheduleRender && map._scheduleRender(); }
      return;
    }
    for (var i = 0; i < AREAS.length; i++) {
      var a = AREAS[i];
      if (a.layer !== state.layer || !a.name) continue;
      var vis = a.visible ? String(a.visible).split(',').map(Number) : null;
      var aName = window.I18N ? (window.I18N.nameOf(a.name) || a.name) : a.name;
      var mk = L.marker([a.x, a.y], {
        interactive: false,
        icon: L.divIcon({
          className: 'area-label',
          html: '<div class="area-label-wrap"><div class="area-label-inner" data-prio="' + (a.prio || 5) + '">' + esc(aName) + '</div></div>',
          iconSize: [0, 0]
        })
      });
      mk._vis = vis;
      mk._size = a.size || 14;
      state.areaMarks.push({ mk: mk, vis: vis, size: a.size || 14 });
    }
    updateAreas();
  }

  function updateAreas() {
    if (map.setAreaLabels) return;
    var z = Math.round(map.getZoom());
    for (var i = 0; i < state.areaMarks.length; i++) {
      var a = state.areaMarks[i];
      var show = !a.vis || a.vis.indexOf(z) >= 0;
      if (show && !map.hasLayer(a.mk)) a.mk.addTo(map);
      else if (!show && map.hasLayer(a.mk)) map.removeLayer(a.mk);
      if (show) {
        var el = a.mk.getElement();
        if (el) el.style.fontSize = Math.max(11, a.size * (0.5 + z * 0.13)) + 'px';
      }
    }
  }

  /* 标签防重叠：同缩放级别内重叠的低优先级标签微调或隐藏，防止横屏抽搐乱跳 */
  function avoidOverlap() {
    if (map.setAreaLabels) return;
    var els = [], vw = window.innerWidth, vh = window.innerHeight;
    document.querySelectorAll('.area-label').forEach(function (el) {
      var inner = el.querySelector('.area-label-inner');
      if (!inner) return;
      inner.style.transform = '';
      inner.style.display = '';
      var r = inner.getBoundingClientRect();
      if (r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= vh) return;
      var prio = parseInt(inner.getAttribute('data-prio') || '5', 10);
      var text = (inner.textContent || '').trim();
      els.push({ r: r, inner: inner, prio: prio, text: text });
    });
    els.sort(function (a, b) { return a.prio - b.prio; });
    var tries = [[0,0],[0,-8],[0,8],[-12,0],[12,0]];
    var placed = [];
    var placedNames = {};

    for (var i = 0; i < els.length; i++) {
      var cur = els[i], ok = null;
      var isRiver = cur.text.indexOf('河') >= 0 || cur.text.indexOf('溪') >= 0 || cur.text.indexOf('谷') >= 0;
      if (!isRiver && placedNames[cur.text]) {
        cur.inner.style.display = 'none';
        continue;
      }
      for (var t = 0; t < tries.length && !ok; t++) {
        var dx = tries[t][0], dy = tries[t][1];
        var nb = { x: cur.r.left + dx, y: cur.r.top + dy, w: cur.r.width, h: cur.r.height };
        var hit = false;
        for (var p = 0; p < placed.length; p++) {
          var pb = placed[p];
          if (nb.x < pb.x + pb.w && nb.x + nb.w > pb.x && nb.y < pb.y + pb.h && nb.y + nb.h > pb.y) { hit = true; break; }
        }
        if (!hit) ok = { dx: dx, dy: dy };
      }
      if (ok) {
        if (ok.dx || ok.dy) cur.inner.style.transform = 'translate(' + ok.dx + 'px,' + ok.dy + 'px)';
        placed.push({ x: cur.r.left + ok.dx, y: cur.r.top + ok.dy, w: cur.r.width, h: cur.r.height });
        placedNames[cur.text] = true;
      } else {
        cur.inner.style.display = 'none';
      }
    }
  }

  /* ---------------- 详情弹窗 ---------------- */
  function stripHtml(s) {
    if (!s) return '';
    var d = document.createElement('div');
    d.innerHTML = s;
    return d.textContent || d.innerText || '';
  }

  /* 详情卡片定位：锚定点击位置附近（参考 BOTWmap positionCard：锚点右侧优先，
     放不下转左侧，避让左侧面板；手机用底部抽屉，位置交给 CSS） */
  function positionDetail(ev) {
    var card = $('detail');
    if (!card) return;
    var vw = window.innerWidth, vh = window.innerHeight;
    if (vw <= 720) {
      card.style.left = ''; card.style.top = '';
      card.style.right = ''; card.style.bottom = '';
      card.style.maxHeight = ''; card.style.overflowY = '';
      return;
    }
    var guard = 366;   // 左侧面板 352 + 间距
    var ax = guard + 200, ay = vh * 0.45;
    if (ev && typeof ev.clientX === 'number') { ax = ev.clientX; ay = ev.clientY; }
    var cw = card.offsetWidth || 300;
    var ch = Math.min(card.offsetHeight || 320, vh * 0.7);
    var left = ax + 20;                                   // 锚点右侧
    var top = ay - ch / 2;                                // 纵向居中于锚点
    if (left + cw > vw - 10) left = ax - cw - 20;         // 放不下 → 锚点左侧
    left = Math.max(guard, Math.min(left, vw - cw - 10));
    top = Math.max(10, Math.min(top, vh - 90));
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  }

  /* 详情卡片拖拽（按住头部移动，支持 PC + 手机触摸） */
  function initCardDrag() {
    var card = $('detail');
    var head = $('detailHead');
    if (!head) return;
    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    function down(e, rawEv) {
      var tgt = (rawEv && rawEv.target) || e.target;
      if (tgt && tgt.closest && tgt.closest('.detail-close, .ec-expand-btn, .ec-nav')) return;
      dragging = true;
      sx = e.clientX; sy = e.clientY;
      var rect = card.getBoundingClientRect();
      ox = rect.left; oy = rect.top;
    }
    function move(e) {
      if (!dragging) return;
      card.classList.add('mob-dragged');
      card.style.bottom = 'auto';
      card.style.right = 'auto';
      var left = Math.max(0, Math.min(ox + e.clientX - sx, window.innerWidth - card.offsetWidth));
      var top = Math.max(0, Math.min(oy + e.clientY - sy, window.innerHeight - 60));
      card.style.left = left + 'px';
      card.style.top = top + 'px';
    }
    function up() { dragging = false; }
    head.addEventListener('mousedown', function (e) { down(e, e); });
    head.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches[0]) down(e.touches[0], e);
    }, { passive: true });
    document.addEventListener('mousemove', move);
    document.addEventListener('touchmove', function (e) {
      if (dragging && e.touches && e.touches[0]) { e.preventDefault(); move(e.touches[0]); }
    }, { passive: false });
    document.addEventListener('mouseup', up);
    document.addEventListener('touchend', up);
  }

  /* 详情卡片（克洛格卡式纵向结构）
     opts: {name, cat, desc, isDone, onDone, img, region, coord, posText, usage, collected, onNav, onCollect, evt}
     材料卡片带 img/region/coord/posText/usage/导航/收集；探索标点只有 name/cat/desc/标记完成 */
  function showDetail(opts) {
    $('detailName').textContent = opts.name;
    $('detailChip').textContent = window.I18N ? window.I18N.catOf(opts.cat) : (opts.cat || '');
    $('detailDesc').textContent = stripHtml(opts.desc || '') || (window.I18N ? window.I18N.t('card.noDesc') : '暂无说明。');
    var isMat = !!(opts.img || opts.onNav);
    var meta = $('detailMeta'), img = $('detailImg'), uRow = $('detailUsageRow');
    var nav = $('detailNav'), col = $('detailCollect'), body = $('detailDesc');
    if (isMat) {
      img.src = opts.img; img.style.display = '';
      $('detailRegion').textContent = (window.I18N ? window.I18N.regionOf(opts.region) : opts.region) || '';
      $('detailCoord').textContent = opts.coord || '';
      $('detailPos').textContent = opts.posText || '';
      $('detailUsage').textContent = opts.usage || '';
      meta.style.display = ''; uRow.style.display = '';
      nav.style.display = ''; col.style.display = '';
      nav.onclick = opts.onNav || null;
      col.onclick = opts.onCollect || null;
      var isEn = window.I18N && window.I18N.getLang() === 'en';
      col.textContent = opts.colBtn || (opts.collected ? (isEn ? 'Collected' : '已收集') : (isEn ? 'Collect' : '收集'));
      body.parentElement.style.display = 'none';
    } else {
      meta.style.display = 'none'; img.style.display = 'none'; uRow.style.display = 'none';
      nav.style.display = ''; col.style.display = 'none';
      nav.onclick = opts.onNav || null;
      body.parentElement.style.display = '';
    }
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    nav.textContent = isEn ? 'Navigate' : '导航';
    if (opts.navTarget && window.LIVENAV && LIVENAV.currentTarget) {
      var _cur = LIVENAV.currentTarget();
      if (_cur && _cur.x === opts.navTarget.x && _cur.y === opts.navTarget.y) nav.textContent = isEn ? 'Stop Nav' : '停止导航';
    }
    var btn = $('detailDone');
    if (opts.onDone) {
      btn.style.display = '';
      btn.textContent = opts.isDone ? (isEn ? 'Mark Undone' : '取消完成') : (isEn ? 'Mark Done' : '标记完成');
      btn.className = 'btn primary' + (opts.isDone ? ' done' : '');
      btn.onclick = opts.onDone;
    } else {
      btn.style.display = 'none';
    }
    /* 查看图鉴（联动 totk-site 图鉴站）：统一放在卡片标题栏右侧轻链接「图鉴 ↗」，避免底部按钮拥挤 */
    var compLink = $('detailCompLink');
    if (compLink) {
      if (opts.compendium) {
        compLink.href = opts.compendium;
        compLink.style.display = '';
      } else {
        compLink.style.display = 'none';
      }
    }
    var comp = $('detailComp');
    if (comp) {
      comp.style.display = 'none';
      comp.onclick = null;
    }
    var card = $('detail');
    var wasHidden = card.classList.contains('hidden');
    card.classList.remove('hidden');
    if (wasHidden || opts.evt) {
      card.classList.remove('mob-expanded');
      card.classList.remove('mob-dragged');
      card.style.bottom = '';
      if ($('detailExpand')) $('detailExpand').textContent = '⤢';
      var ds = card.querySelector('.detail-scroll');
      if (ds) ds.scrollTop = 0;
      positionDetail(opts.evt && (opts.evt.originalEvent || opts.evt) || null);
    }
  }

  function findChestById(mid) {
    if (!mid || !Array.isArray(window.TOTK_CHESTS_OFFICIAL)) return null;
    var s = String(mid);
    for (var i = 0; i < window.TOTK_CHESTS_OFFICIAL.length; i++) {
      if (String(window.TOTK_CHESTS_OFFICIAL[i].id) === s) return window.TOTK_CHESTS_OFFICIAL[i];
    }
    return null;
  }

  /* V1.8.0 M3: 探索标点 → 独立探索卡片（与材料卡片完全分离，不共用模板/无图） */
  function openChestDetail(ch, evt) {
    state.current = ch;
    var doneId = ch.id;
    var keepPos = !!(evt && evt.keepPos);
    var reposition = !!(evt && evt.reposition);
    var chestCatId = ch.layer === 20 ? 9903 : (ch.layer === 19 ? 9902 : 9901);
    var t = function (k, fb) { return window.I18N ? window.I18N.t(k, fb) : fb; };
    var isEn = !!(window.I18N && window.I18N.getLang() === 'en');
    var baseCat = window.I18N ? window.I18N.catOf('宝箱') : '宝箱';
    var subCat = (ch.category && ch.category !== 'Other' && ch.category !== 'Empty')
      ? t('chest.cat.' + ch.category, '')
      : '';
    var chipText = subCat ? (baseCat + ' · ' + subCat) : baseCat;
    var chestPlace = ch.dungeon
      ? (t('chest.dungeon.' + ch.dungeon, ch.location_type_zh || '') + (ch.floor ? (' · ' + ch.floor) : ''))
      : (ch.is_cave
        ? t('chest.loc.cave', '洞窟 / 水井内')
        : t('chest.loc.open', '露天可见'));
    var linkedEquip = null;
    var eqIds = (window.TOTK_CHEST_TO_EQUIP || {})[ch.id];
    if (eqIds && eqIds.length && window.TOTK_MARKERS) {
      for (var ei = 0; ei < eqIds.length; ei++) {
        var found = window.TOTK_MARKERS.find(function (mk) { return mk.id === eqIds[ei]; });
        if (found) { linkedEquip = found; break; }
      }
    }
    var tr = (window.TOTK_CHEST_TRIGGER || {})[ch.id] || null;
    var chestType = tr ? t('chest.kind.' + tr.k, '') : '';
    var chestSolve = '';
    if (tr) {
      if (isEn && tr.en) chestSolve = tr.en;
      else if (!isEn && tr.zh) chestSolve = tr.zh;
      else chestSolve = t('chest.solve.' + tr.s, '');
    }
    var chestNote = (tr && tr.m)
      ? t('chest.missable', '⚠ 易错过：完成对应报社剧情事件后该宝箱会永久消失，建议提前开启')
      : '';
    showExploreCard({
      name: ch.drop_zh || ch.drop || '宝箱',
      cat: '宝箱',
      chipText: chipText,
      isChest: true,
      chestPlace: chestPlace,
      chestType: chestType,
      chestSolve: chestSolve,
      chestNote: chestNote,
      linkedEquip: linkedEquip,
      m: { id: ch.id, no: ch.no, cat: chestCatId, isChest: true, x: ch.z, y: ch.x, z: ch.altitude_y, altitude_y: ch.altitude_y, layer: ch.layer, name: ch.drop_zh || '宝箱' },
      isDone: !!state.done[doneId],
      evt: (keepPos || reposition) ? null : evt,
      keepPos: keepPos,
      reposition: reposition
    });
  }

  var _equipToChestCache = null;
  function getEquipToChestMap() {
    if (_equipToChestCache) return _equipToChestCache;
    var rev = {};
    if (window.TOTK_CHEST_TO_EQUIP) {
      for (var cId in window.TOTK_CHEST_TO_EQUIP) {
        var arr = window.TOTK_CHEST_TO_EQUIP[cId];
        if (!arr) continue;
        for (var i = 0; i < arr.length; i++) {
          var mid = String(arr[i]);
          if (!rev[mid]) rev[mid] = [];
          rev[mid].push(cId);
        }
      }
    }
    _equipToChestCache = rev;
    return rev;
  }

  function openDetail(m, evt) {
    state.current = m;
    var cat = catById(state.layer, m.cat);
    /* V2.6.0：营地标点的完成态挂在起点呀哈哈上（korokStartId） */
    var doneId = m.korokStartId || m.id;
    var linkedChest = null;
    var cIds = getEquipToChestMap()[String(m.id)];
    if (cIds && cIds.length && Array.isArray(window.TOTK_CHESTS_OFFICIAL)) {
      for (var ci = 0; ci < cIds.length; ci++) {
        var foundCh = window.TOTK_CHESTS_OFFICIAL.find(function (c) { return c.id === cIds[ci]; });
        if (foundCh) { linkedChest = foundCh; break; }
      }
    }
    showExploreCard({
      name: m.name || m.full,
      cat: cat ? cat.name : '未知分类',
      desc: m.desc || '',
      linkedChest: linkedChest,
      m: m,
      isDone: !!state.done[doneId],
      evt: evt
    });
  }

  /* ---------------- 密集标点候选列表（2026-10-27 新增） ----------------
   * 同一位置叠了好几个标点（任务叠神庙、克洛格叠宝箱…）时，点一下弹这条小列表，
   * 由玩家自己挑要看哪个，而不是永远打开最上面那一个。单点不会走到这里。
   * 层级 z-index:800（UI-MANUAL §6.2「新增标点弹窗」同级），点空白 / Esc 关闭。 */
  var pickPopup = null;
  function pickDocDown(e) {
    if (pickPopup && !pickPopup.contains(e.target)) pickPopupClose();
  }
  function pickEsc(e) {
    if (e.key === 'Escape') pickPopupClose();
  }
  function pickPopupClose() {
    if (pickPopup && pickPopup.parentNode) pickPopup.parentNode.removeChild(pickPopup);
    pickPopup = null;
    document.removeEventListener('mousedown', pickDocDown, true);
    document.removeEventListener('keydown', pickEsc, true);
  }
  function isChestLike(m) {
    return !!(m.drop || m.drop_zh || m.type === 'chest' || (m.id && String(m.id).indexOf('c_') === 0));
  }
  /* 统一格式化标点展示名（悬停 Tooltip / 搜索结果 / 重叠候选列表共用）：
   * - 宝箱：Gc-001 左纳尼乌姆之硬盾
   * - 克洛格：No.0858 克洛格果实（去掉「呀哈哈」俗称，营地类保留描述）
   * - 其他：官方名 */
  function formatMarkerDisplay(m) {
    if (!m) return '';
    if (isChestLike(m)) {
      var dropDisp = m.drop_zh || m.drop || (window.I18N ? window.I18N.catOf('宝箱') : '宝箱');
      if (window.I18N && m.drop_zh) dropDisp = window.I18N.nameOf(m.drop_zh) || dropDisp;
      return (m.no ? m.no + ' ' : '') + dropDisp;
    }
    var KI = window.TOTK_KOROK_INFO || {};
    var kInfo = KI[String(m.id)];
    var dispName = window.I18N ? window.I18N.nameOf(m) : (m.name || m.full || '');
    if (kInfo && kInfo.no != null) {
      if (/呀哈哈|克洛格/.test(m.name || '')) {
        dispName = window.I18N ? window.I18N.t('card.korokName', '克洛格果实') : '克洛格果实';
      }
      return 'No.' + String(kInfo.no).padStart(4, '0') + ' ' + dispName;
    }
    var baseName = dispName || ('ID ' + m.id);
    return m.no ? (m.no + ' ' + baseName) : baseName;
  }
  /* 地图 Canvas 双行标签：名字第一行，编号第二行，避免超长单行互相打架 */
  function formatMapLabel(m) {
    if (isChestLike(m)) {
      var dropDisp = m.drop_zh || m.drop || (window.I18N ? window.I18N.catOf('宝箱') : '宝箱');
      if (window.I18N && m.drop_zh) dropDisp = window.I18N.nameOf(m.drop_zh) || dropDisp;
      return m.no ? (dropDisp + '\n' + m.no) : dropDisp;
    }
    var KI = window.TOTK_KOROK_INFO || {};
    var kInfo = KI[String(m.id)];
    var dispName = window.I18N ? window.I18N.nameOf(m) : (m.name || m.full || '');
    if (kInfo && kInfo.no != null) {
      if (/呀哈哈|克洛格/.test(m.name || '')) {
        dispName = window.I18N ? window.I18N.t('card.korokName', '克洛格果实') : '克洛格果实';
      }
      return dispName + '\nNo.' + String(kInfo.no).padStart(4, '0');
    }
    var baseName = dispName || ('ID ' + m.id);
    return m.no ? (baseName + '\n' + m.no) : baseName;
  }
  function pickIconOf(m) {
    if (m.iconUrl) return m.iconUrl;
    if (m.icon) {
      if (m.icon.indexOf('/') !== -1 || m.icon.indexOf('data:') === 0 || m.icon.indexOf('http') === 0) return m.icon;
      return 'assets/icons/' + m.icon;
    }
    if (isChestLike(m)) return 'assets/icons/origin_3845393_77466.png';
    var cat = catById(state.layer, m.cat);
    return (cat && cat.icon) ? ('assets/icons/' + cat.icon) : 'assets/icons/origin_3845393_70484.png';
  }
  function pickCatOf(m) {
    if (isChestLike(m)) {
      var base = window.I18N ? window.I18N.t('cat.宝箱', '宝箱') : '宝箱';
      return (m.dungeon && m.floor) ? (base + ' · ' + m.floor) : base;
    }
    var cat = catById(state.layer, m.cat);
    if (!cat) return '';
    var cName = window.I18N ? window.I18N.catOf(cat.name) : cat.name;
    if (window.TOTK_DUNGEON_LAYER && typeof window.TOTK_DUNGEON_LAYER.getMarkerDungeonInfo === 'function') {
      var di = window.TOTK_DUNGEON_LAYER.getMarkerDungeonInfo(m);
      if (di && di.floor) return cName + ' · ' + di.floor;
    }
    return cName;
  }
  /* 把 Canvas 标点转成候选列表的统一条目格式。
   * entries = { name, cat, icon, done, pick() } —— 任务侧（task-panel.js）也构造同格式，
   * 两边共用同一个浮层，见 showPickEntries()。 */
  function markerEntries(markers) {
    return markers.map(function (m) {
      var chest = isChestLike(m);
      return {
        name: formatMarkerDisplay(m),
        cat: pickCatOf(m),
        icon: pickIconOf(m),
        done: !!state.done[m.korokStartId || m.id],
        pick: function () { if (chest) openChestDetail(m, null); else openDetail(m, null); }
      };
    });
  }

  /* 通用候选列表（2026-10-27）：entries 可以是 Canvas 标点，也可以是任务（task-panel 组装）。
   * 任务图标是独立的 DOM marker，点它的事件不会传到 Canvas 层，所以那侧主动调本函数。 */
  function showPickEntries(entries, evt) {
    if (!entries || !entries.length) return;
    pickPopupClose();
    var oe = evt && evt.originalEvent;
    var cx = (oe && oe.clientX) || window.innerWidth / 2;
    var cy = (oe && oe.clientY) || window.innerHeight / 2;
    var box = document.createElement('div');
    box.className = 'tk-pick';
    entries.forEach(function (it) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'tk-pick-row' + (it.done ? ' done' : '');
      row.innerHTML = '<img src="' + esc(it.icon || '') + '" alt="">' +
        '<span class="tk-pick-name">' + esc(it.name || '') + '</span>' +
        '<span class="tk-pick-cat">' + esc(it.cat || '') + '</span>';
      row.addEventListener('click', function (ev) {
        ev.stopPropagation();
        pickPopupClose();
        if (typeof it.pick === 'function') it.pick();
      });
      box.appendChild(row);
    });
    document.body.appendChild(box);
    pickPopup = box;
    /* 定位：优先落点击点右下，越界翻到另一侧，别顶出屏幕 */
    var w = box.offsetWidth, h = box.offsetHeight;
    var x = cx + 8, y = cy + 8;
    if (x + w > window.innerWidth - 8) x = Math.max(8, cx - w - 8);
    if (y + h > window.innerHeight - 8) y = Math.max(8, cy - h - 8);
    box.style.left = x + 'px';
    box.style.top = y + 'px';
    /* 延后一拍再挂外部点击监听：否则触发本次弹出的那次点击会立刻把它关掉 */
    setTimeout(function () {
      document.addEventListener('mousedown', pickDocDown, true);
      document.addEventListener('keydown', pickEsc, true);
    }, 0);
  }

  function showPickList(markers, evt) {
    showPickEntries(markerEntries(markers), evt);
  }

  /* 供 task-panel.js 取「点击位置的 Canvas 标点候选」（任务与标点叠在一起时合并展示） */
  function pickCanvasEntries(evt) {
    var lp = evt && evt.layerPoint;
    if (!lp || !state.canvasLayer || !state.canvasLayer._pickCandidates) return [];
    var mInst = state.canvasLayer._map || map;
    var spt = (mInst && typeof mInst._screenToStaticPt === 'function') ? mInst._screenToStaticPt(lp) : lp;
    var cands = state.canvasLayer._pickCandidates(spt.x, spt.y);
    var markers = [];
    for (var i = 0; i < cands.length; i++) markers.push(cands[i].marker);
    return markerEntries(markers);
  }

  function openCustomDetail(c, opts) {
    var cm = {
      id: c.id,
      x: c.x,
      y: c.y,
      layer: c.layer,
      name: c.name,
      _isCustomCard: true,
      _refreshCard: function () { openCustomDetail(c, { keepPos: true }); }
    };
    state.current = cm;
    showExploreCard({
      name: c.name,
      cat: window.I18N ? window.I18N.t('pin.customCat').replace('{0}', window.I18N.t('layer.' + state.layer)) : ('自定义标点 · ' + LAYER_NAME[state.layer]),
      desc: c.desc || (window.I18N ? window.I18N.t('card.noDesc') : '暂无说明。'),
      m: cm,
      isDone: false,
      custom: true,
      evt: null,
      keepPos: !!(opts && opts.keepPos)
    });
  }

  $('detailClose').addEventListener('click', function () {
    $('detail').classList.add('hidden');
    state.current = null;
    state.openDetailRefresh = null;
  });
  initCardDrag();
  /* 材料卡片图标点击 -> 查看 256px 原图（克洛格卡「查看原图」同款） */
  $('detailImg').addEventListener('click', function () {
    var src = this.src;
    if (!src) return;
    $('imgPreviewImg').src = src;
    $('imgPreview').classList.remove('hidden');
  });
  $('imgPreview').addEventListener('click', function () {
    this.classList.add('hidden');
  });

  /* ---------------- 搜索（全三层跨层 + 当前层筛选胶囊 + 地名/防具套装/材料联动 + 分页展开 + 最近搜索） ---------------- */
  var SEARCH_HIST_KEY = 'totkmap_search_history_v1';
  var SEARCH_HIST_MAX = 10;
  var SEARCH_PAGE_SIZE = 50;
  var searchScope = 'all'; // 'all' | 'layer'
  var searchLimit = SEARCH_PAGE_SIZE;
  var searchLastQuery = '';
  var searchShowDesc = false;
  var searchCachedAll = [];
  var searchCachedCoord = null;
  var searchActiveIdx = -1;

  function loadSearchHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(function (s) { return typeof s === 'string' && s.trim(); }) : [];
    } catch (e) { return []; }
  }
  function saveSearchHistory(arr) {
    try { localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(arr.slice(0, SEARCH_HIST_MAX))); } catch (e) {}
  }
  function addSearchHistory(q) {
    var s = String(q || '').trim();
    if (!s) return;
    var arr = loadSearchHistory().filter(function (item) { return item !== s; });
    arr.unshift(s);
    saveSearchHistory(arr);
  }
  function removeSearchHistory(q) {
    var arr = loadSearchHistory().filter(function (item) { return item !== q; });
    saveSearchHistory(arr);
    return arr;
  }

  /* 预构建防具套装/效果别名索引：name -> 额外检索词（支持搜“能源”命中左纳尼乌姆套装等） */
  var armorExtraByName = (function () {
    var map = {};
    var SET_ALIASES = {
      '左纳尼乌姆之': '能源 左纳乌 电池 energy zonaite',
      '左纳尼乌姆': '能源 左纳乌 电池 energy zonaite',
      '滑翔': '飞天 飞行 免摔 glide',
      '蛙': '防滑 攀岩 青蛙 froggy',
      '鬼神': '攻击 fierce deity',
      '蛮族': '攻击 barbarian',
      '异次元恶灵': '潜行 骨武器 evil spirit',
      '幻影': '攻击 phantom',
      '矿工': '发光 照明 miner',
      '暗黑': '黑暗 夜间 dark'
    };
    var list = window.TOTK_ARMORS || [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || !a.name) continue;
      var extra = [];
      if (a.set) {
        extra.push(a.set + '套装', a.set);
        if (SET_ALIASES[a.set]) extra.push(SET_ALIASES[a.set]);
      }
      if (a.effect) extra.push(a.effect);
      if (a.desc) extra.push(a.desc);
      if (extra.length) {
        map[a.name] = (map[a.name] ? map[a.name] + ' ' : '') + extra.join(' ');
      }
    }
    return map;
  })();

  function layerLabelOf(layer) {
    return window.I18N
      ? window.I18N.t('layer.' + (layer === 20 ? 'sky' : layer === 19 ? 'depths' : 'surface'))
      : (layer === 20 ? '天空' : layer === 19 ? '地下' : '地上');
  }

  function highlightMatch(text, q) {
    var s = String(text || '');
    var ql = String(q || '').trim().toLowerCase();
    if (!ql) return esc(s);
    var idx = s.toLowerCase().indexOf(ql);
    if (idx < 0) return esc(s);
    return esc(s.slice(0, idx)) + '<mark class="sr-hl">' + esc(s.slice(idx, idx + ql.length)) + '</mark>' + esc(s.slice(idx + ql.length));
  }

  /* 宽松解析游戏小地图坐标（支持 x,y,z / x y z / (x, y, z) / X1619 Z2888 H518 / 复制卡片坐标等）
   * 游戏 HUD 顺序：uiX(东+) , uiY(北+, 即 map.x = -uiY) , [可选 uiH(高度)] */
  function parseCoordQuery(raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    if (!s) return null;
    var stripped = s
      .replace(/高度|海拔|坐标|alt(?:itude)?/gi, ' ')
      .replace(/[()（）\[\]【】]/g, ' ')
      .replace(/[xXyYzZhH]\s*[:：=]?/g, ' ')
      .replace(/[,，、;；·\/\\|]+/g, ' ')
      .trim();
    if (!stripped) return null;
    var parts = stripped.split(/\s+/);
    if (parts.length < 2 || parts.length > 3) return null;
    var nums = [];
    for (var i = 0; i < parts.length; i++) {
      if (!/^[+-]?\d+(?:\.\d+)?$/.test(parts[i])) return null;
      var v = parseFloat(parts[i]);
      if (!isFinite(v)) return null;
      nums.push(v);
    }
    var uiX = nums[0], uiY = nums[1], hasH = nums.length === 3, uiH = hasH ? nums[2] : null;
    if (uiX < -6000 || uiX > 6000 || uiY < -5000 || uiY > 5000) return null;
    if (hasH && (uiH < -3000 || uiH > 4000)) return null;
    var targetLayer = state.layer;
    if (hasH) {
      targetLayer = uiH >= 600 ? 20 : (uiH <= -200 ? 19 : 18);
    }
    return {
      uiX: uiX, uiY: uiY, uiH: uiH, hasH: hasH,
      mapX: -uiY, mapY: uiX, layer: targetLayer
    };
  }
  window.TOTK_PARSE_COORD = parseCoordQuery;

  function jumpToParsedCoord(c, rawQuery) {
    if (!c) return;
    addSearchHistory(rawQuery || (c.hasH ? (c.uiX + ', ' + c.uiY + ', ' + c.uiH) : (c.uiX + ', ' + c.uiY)));
    var box = $('searchResult');
    if (box) box.classList.add('hidden');
    var label = Math.round(c.uiX) + ', ' + Math.round(c.uiY) + (c.hasH ? ', ' + Math.round(c.uiH) : '');
    gotoMarker({ x: c.mapX, y: c.mapY, layer: c.layer, cat: null, name: label });
    var prefix = window.I18N ? window.I18N.t('search.coordToast', '已定位至坐标') : '已定位至坐标';
    toast(prefix + ' (' + label + ')');
  }

  function renderSearchHistory() {
    var box = $('searchResult');
    if (!box) return;
    searchActiveIdx = -1;
    var hist = loadSearchHistory();
    if (!hist.length) { box.classList.add('hidden'); return; }
    var titleTxt = window.I18N ? window.I18N.t('search.historyTitle', '最近搜索') : '最近搜索';
    var clearTxt = window.I18N ? window.I18N.t('search.historyClear', '清空') : '清空';
    var html = '<div class="sr-hist-head"><span>' + esc(titleTxt) + '</span>' +
      '<button type="button" class="sr-hist-clear" id="srHistClear">' + esc(clearTxt) + '</button></div>';
    hist.forEach(function (item) {
      html += '<div class="sr-item sr-hist-item" data-hist="' + esc(item) + '">' +
        '<span class="sr-hist-ic">🕘</span>' +
        '<span class="sr-name">' + esc(item) + '</span>' +
        '<button type="button" class="sr-hist-del" data-hist-del="' + esc(item) + '" title="删除">×</button>' +
        '</div>';
    });
    box.innerHTML = html;
    box.classList.remove('hidden');

    var clearBtn = $('srHistClear');
    if (clearBtn) {
      clearBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        saveSearchHistory([]);
        box.classList.add('hidden');
      });
    }
    Array.prototype.forEach.call(box.querySelectorAll('[data-hist-del]'), function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        removeSearchHistory(btn.getAttribute('data-hist-del'));
        renderSearchHistory();
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll('.sr-hist-item'), function (el) {
      el.addEventListener('click', function (e) {
        /* 阻止冒泡到 document，避免 innerHTML 重绘后游离节点触发外部关闭 */
        e.stopPropagation();
        var val = el.getAttribute('data-hist') || '';
        var inp = $('searchInput');
        if (inp) { inp.value = val; inp.focus(); }
        doSearch(val);
      });
    });
  }

  function setSearchActiveByEl(box, el) {
    if (!box) return;
    var items = box.querySelectorAll('.sr-item');
    searchActiveIdx = -1;
    for (var i = 0; i < items.length; i++) {
      var hit = (items[i] === el);
      items[i].classList.toggle('sr-active', hit);
      items[i].classList.remove('active');
      if (hit) searchActiveIdx = i;
    }
  }

  function updateSearchActiveItem() {
    var box = $('searchResult');
    if (!box) return;
    var items = box.querySelectorAll('.sr-item');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('sr-active', i === searchActiveIdx);
    }
    if (searchActiveIdx >= 0 && items[searchActiveIdx]) {
      try { items[searchActiveIdx].scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
  }

  var searchTimer = null;
  function reopenSearchOnFocus() {
    var val = $('searchInput').value.trim();
    if (!val) {
      renderSearchHistory();
    } else {
      var box = $('searchResult');
      if (box && box.classList.contains('hidden')) {
        doSearch(val);
      }
    }
  }
  $('searchInput').addEventListener('focus', reopenSearchOnFocus);
  $('searchInput').addEventListener('click', reopenSearchOnFocus);
  $('searchInput').addEventListener('keydown', function (e) {
    var box = $('searchResult');
    var isOpen = box && !box.classList.contains('hidden');
    if (e.key === 'Escape') {
      if (box) box.classList.add('hidden');
      searchActiveIdx = -1;
      return;
    }
    if (isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      var items = box.querySelectorAll('.sr-item');
      if (items.length) {
        e.preventDefault();
        if (e.key === 'ArrowDown') {
          searchActiveIdx = (searchActiveIdx + 1) % items.length;
        } else {
          searchActiveIdx = (searchActiveIdx - 1 + items.length) % items.length;
        }
        updateSearchActiveItem();
      }
      return;
    }
    if (e.key === 'Enter') {
      var q = this.value.trim();
      if (!q) return;
      if (isOpen && searchActiveIdx >= 0) {
        var activeItems = box.querySelectorAll('.sr-item');
        if (activeItems[searchActiveIdx]) {
          e.preventDefault();
          activeItems[searchActiveIdx].click();
          return;
        }
      }
      var parsed = parseCoordQuery(q);
      if (parsed) {
        e.preventDefault();
        jumpToParsedCoord(parsed, q);
      } else {
        if (searchTimer) clearTimeout(searchTimer);
        doSearch(q);
      }
    }
  });
  $('searchInput').addEventListener('input', function () {
    var q = this.value.trim();
    if (searchTimer) clearTimeout(searchTimer);
    if (!q) { renderSearchHistory(); return; }
    searchTimer = setTimeout(function () { doSearch(q); }, 180);
  });

  /* 分类旧俗名 → 搜索别名（官中改名后，玩家旧叫法仍可搜到，2026-12-15） */
  var CAT_SEARCH_ALIAS = {
    '破魔之根': '树根 lightroot',
    '深穴': '地洞入口 地洞 chasm',
    '洞窟': '洞穴入口 洞穴 cave',
    '女神像': '女神雕像 goddess',
    '滑翔帆的布料': '滑翔伞布料 滑翔伞 fabric',
    '松达告示牌': '卡邦达立牌 卡邦达 sign',
    '莱尼尔': '人马 莱尼尔 lynel',
    '西诺克斯': '独眼巨人 西诺克斯 hinox',
    '近卫武器': '近卫单手剑 近卫之剑',
    '王族武器': '王族单手剑 王族之剑',
    '卓拉武器': '卓拉单手剑 卓拉双手剑 卓拉长枪',
    '格鲁德武器': '格鲁德兵 格鲁德单手剑 格鲁德长枪',
    '碎岩武器': '碎岩双手剑 碎岩巨剑',
    '森民·戒心': '森民戒心 森民戒心单手 森民戒心双手 戒心小刀 戒心长刀',
    '利特武器': '海布拉羽 海布拉斩风剑 海布拉飞燕剑 飞燕剑 海布拉长枪'
  };

  function scoreTextMatch(primary, secondary, ql) {
    var p = String(primary || '').toLowerCase();
    if (p === ql) return 0;            // 精确匹配
    if (p.indexOf(ql) === 0) return 1; // 前缀匹配
    if (p.indexOf(ql) >= 0) return 2;  // 名称包含
    var s = String(secondary || '').toLowerCase();
    if (s.indexOf(ql) >= 0) return 3;  // 别名/套装/编号/英文包含
    return 99;
  }

  function doSearch(q, keepLimit) {
    var rawQ = String(q || '').trim();
    if (!rawQ) { renderSearchHistory(); return; }
    var ql = rawQ.toLowerCase();
    if (!keepLimit || rawQ !== searchLastQuery) {
      searchLimit = SEARCH_PAGE_SIZE;
      searchShowDesc = false;
    }
    searchLastQuery = rawQ;
    searchActiveIdx = -1;

    var coordHit = parseCoordQuery(rawQ);
    var allHits = []; // { type, score, layer, curLayer, item, matchTag, order }
    var seenMarkerIds = {};

    /* 1. 标点全三层全量扫描（无早停截断，含克洛格编号 / 分类编号 / 残影武器池 / 防具套装别名） */
    var KI = window.TOTK_KOROK_INFO || {};
    var korokNoMatch = /^(?:no\.?\s*)?0*(\d{1,4})$/i.exec(rawQ);
    var korokTargetNo = korokNoMatch ? parseInt(korokNoMatch[1], 10) : null;
    var markerCodeMatch = /^([gds])([mkowt])-?0*(\d{1,3})$/i.exec(rawQ);
    var targetCode = markerCodeMatch
      ? (markerCodeMatch[1].toUpperCase() + markerCodeMatch[2].toLowerCase() + '-' + String(parseInt(markerCodeMatch[3], 10)).padStart(3, '0'))
      : null;

    for (var i = 0; i < MARKERS.length; i++) {
      var m = MARKERS[i];
      if (seenMarkerIds[m.id]) continue;
      var kInfo = KI[m.id];
      var mScore = 99;
      var mTag = '';

      if (korokTargetNo != null && korokTargetNo > 0 && korokTargetNo <= 1000 && kInfo && kInfo.no === korokTargetNo) {
        mScore = 0;
      } else if (targetCode && m.no === targetCode) {
        mScore = 0;
      } else {
        var enName = window.I18N ? window.I18N.nameOf(m) : '';
        var secondary = (m.no || '') + ' ' + (m.full || '') + ' ' + enName;
        var mCat = catById(m.layer, m.cat);
        if (mCat && CAT_SEARCH_ALIAS[mCat.name]) secondary += ' ' + CAT_SEARCH_ALIAS[mCat.name];
        if (kInfo && kInfo.no != null) {
          secondary += ' no.' + String(kInfo.no).padStart(4, '0') + ' ' + kInfo.no;
        }
        /* 防具套装名 & 别名联动（如“能源” -> 左纳尼乌姆三件套，兼容带括号别名） */
        if (m.name) {
          var baseArmorName = m.name.replace(/[（(][^）)]*[）)]/g, '').trim();
          if (armorExtraByName[m.name]) secondary += ' ' + armorExtraByName[m.name];
          else if (baseArmorName && armorExtraByName[baseArmorName]) secondary += ' ' + armorExtraByName[baseArmorName];
        }
        /* 残影士兵武器池检索 */
        if ((m.cat >= 241 && m.cat <= 248) && window.TOTK_SHADOW_WEAPONS) {
          var SW_POOL = window.TOTK_SHADOW_WEAPONS.pools;
          var pList = (SW_POOL[m.macro] && SW_POOL[m.macro][m.kind]) || (SW_POOL['中央海拉鲁'] && SW_POOL['中央海拉鲁'][m.kind]) || [];
          for (var pi = 0; pi < pList.length; pi++) {
            secondary += ' ' + pList[pi].name + ' ' + pList[pi].nameEn;
          }
          secondary += ' 洁净 无腐蚀 残影 阴影 pristine shadow';
        }
        mScore = scoreTextMatch(m.name || '', secondary, ql);
        if (mScore === 99 && m.desc && m.desc.toLowerCase().indexOf(ql) >= 0) {
          mScore = 5;
          mTag = 'desc';
        }
      }
      if (mScore < 99) {
        seenMarkerIds[m.id] = true;
        allHits.push({
          type: 'marker',
          score: mScore,
          layer: m.layer,
          curLayer: m.layer === state.layer ? 0 : 1,
          typeRank: 1,
          item: m,
          matchTag: mTag
        });
      }
    }

    /* 2. 任务搜索（全三层，含 #N 档内序号） */
    var TD = window.TaskData;
    var taskHits = [];
    var hashNo = /^#\s*(\d{1,3})$/.exec(rawQ);
    if (hashNo && TD && TD.byNo) {
      taskHits = TD.byNo(parseInt(hashNo[1], 10)) || [];
    } else if (TD && TD.search) {
      taskHits = TD.search(rawQ) || [];
    }
    for (var ti = 0; ti < taskHits.length; ti++) {
      var t = taskHits[ti];
      var tLayer = t.layer || 18;
      var tInCur = (t.layers && t.layers.indexOf(state.layer) >= 0) || tLayer === state.layer;
      var tEn = window.I18N ? (window.I18N.nameOf(t.name) || '') : '';
      var tScore = hashNo ? 0 : scoreTextMatch(t.name || '', (t.key || '') + ' ' + tEn, ql);
      if (tScore === 99) tScore = 3;
      allHits.push({
        type: 'task',
        score: tScore,
        layer: tInCur ? state.layer : tLayer,
        curLayer: tInCur ? 0 : 1,
        typeRank: 2,
        item: t
      });
    }

    /* 3. 官方地名搜索（areas.js 1,312 处，全三层） */
    var seenAreaKey = {};
    for (var ai = 0; ai < AREAS.length; ai++) {
      var ar = AREAS[ai];
      if (!ar || !ar.name) continue;
      var arKey = ar.layer + '|' + ar.name;
      if (seenAreaKey[arKey]) continue;
      var arEn = window.I18N ? (window.I18N.nameOf(ar.name) || '') : '';
      var aScore = scoreTextMatch(ar.name, arEn, ql);
      if (aScore < 99) {
        seenAreaKey[arKey] = true;
        allHits.push({
          type: 'area',
          score: aScore,
          layer: ar.layer,
          curLayer: ar.layer === state.layer ? 0 : 1,
          typeRank: 3,
          item: ar
        });
      }
    }

    /* 4. 宝箱搜索（全三层，支持 Gc-001/Dc-001/Sc-001 编号 + 掉落物中英文） */
    var CHESTS = window.TOTK_CHESTS_OFFICIAL;
    if (CHESTS && Array.isArray(CHESTS)) {
      var chestCodeMatch = /^([gds])c?-?0*(\d{1,3})$/i.exec(rawQ);
      if (chestCodeMatch) {
        var cLayerChar = chestCodeMatch[1].toUpperCase();
        var cNum = parseInt(chestCodeMatch[2], 10);
        var cTargetLayer = cLayerChar === 'G' ? 18 : (cLayerChar === 'D' ? 19 : 20);
        for (var ci = 0; ci < CHESTS.length; ci++) {
          var ch = CHESTS[ci];
          if (ch.layer !== cTargetLayer || !ch.no) continue;
          var chParts = ch.no.split('-');
          if (parseInt(chParts[1] || '0', 10) === cNum) {
            allHits.push({
              type: 'chest',
              score: 0,
              layer: ch.layer,
              curLayer: ch.layer === state.layer ? 0 : 1,
              typeRank: 4,
              item: ch
            });
          }
        }
      } else {
        for (var ci2 = 0; ci2 < CHESTS.length; ci2++) {
          var ch2 = CHESTS[ci2];
          var enDrop = window.I18N && ch2.drop_zh ? (window.I18N.nameOf(ch2.drop_zh) || '') : '';
          var chSec = (ch2.no || '') + ' ' + (ch2.drop || '') + ' ' + enDrop + ' ' + (ch2.location_type_zh || '') + ' 宝箱 chest';
          if (ch2.drop_zh && armorExtraByName[ch2.drop_zh]) {
            chSec += ' ' + armorExtraByName[ch2.drop_zh];
          }
          var chScore = scoreTextMatch(ch2.drop_zh || ch2.drop || '', chSec, ql);
          if (chScore < 99) {
            allHits.push({
              type: 'chest',
              score: chScore + (chScore <= 2 ? 0.5 : 0), // 同为名称命中时，标点/地名略优先于普通杂物宝箱
              layer: ch2.layer,
              curLayer: ch2.layer === state.layer ? 0 : 1,
              typeRank: 4,
              item: ch2
            });
          }
        }
      }
    }

    /* 5. 材料追踪快捷入口（110 种材料，全三层统计） */
    var curMats = window.TOTK_MATERIALS || MATS;
    if (curMats && Array.isArray(curMats.materials)) {
      for (var mti = 0; mti < curMats.materials.length; mti++) {
        var mat = curMats.materials[mti];
        if (!mat || !mat.cn) continue;
        var matEn = window.I18N ? (window.I18N.nameOf(mat.cn) || '') : '';
        var matScore = scoreTextMatch(mat.cn, matEn + ' ' + (mat.cat || ''), ql);
        if (matScore < 99) {
          var cntCur = typeof matCountOnLayer === 'function' ? matCountOnLayer(mat.id, state.layer) : 0;
          var cnt18 = typeof matCountOnLayer === 'function' ? matCountOnLayer(mat.id, 18) : 0;
          var cnt19 = typeof matCountOnLayer === 'function' ? matCountOnLayer(mat.id, 19) : 0;
          var cnt20 = typeof matCountOnLayer === 'function' ? matCountOnLayer(mat.id, 20) : 0;
          var totMat = cnt18 + cnt19 + cnt20;
          if (totMat <= 0) continue;
          var bestLayer = cntCur > 0 ? state.layer : (cnt18 >= cnt19 && cnt18 >= cnt20 ? 18 : (cnt19 >= cnt20 ? 19 : 20));
          allHits.push({
            type: 'material',
            score: matScore,
            layer: bestLayer,
            curLayer: cntCur > 0 ? 0 : 1,
            typeRank: 0.5, // 材料快捷跳转精准命中时排靠前
            item: mat,
            matTotal: totMat,
            matCurCount: cntCur,
            matBestLayer: bestLayer
          });
        }
      }
    }

    /* 6. 声之记忆（240 条，全三层；支持 标题/地名/EN/No.编号 检索） */
    var VMS = (window.VoiceMemories && typeof window.VoiceMemories.getData === 'function')
      ? window.VoiceMemories.getData() : (window.TOTK_VM_DATA || []);
    if (VMS && VMS.length) {
      for (var vi = 0; vi < VMS.length; vi++) {
        var v = VMS[vi];
        if (!v) continue;
        var vZh = v.title_zh || v.title_en || '';
        var vSec = (v.no || '') + ' ' + (v.title_en || '') + ' ' + (v.place_zh || '') + ' ' + (v.place_en || '') + ' ' + (v.id || '') + ' 声之记忆 voicememory';
        var vScore = scoreTextMatch(vZh, vSec, ql);
        if (vScore === 99 && v.place_zh && v.place_zh.toLowerCase().indexOf(ql) >= 0) vScore = 5;
        if (vScore < 99) {
          allHits.push({
            type: 'vmem',
            score: vScore,
            layer: v.layer,
            curLayer: v.layer === state.layer ? 0 : 1,
            typeRank: 3.5,
            item: v
          });
        }
      }
    }

    /* 7. 无独立 marker 的大型分层区域（如海拉鲁城堡） */
    if (Array.isArray(window.TOTK_DUNGEONS)) {
      for (var di = 0; di < window.TOTK_DUNGEONS.length; di++) {
        var dgn = window.TOTK_DUNGEONS[di];
        if (!dgn || dgn.markerId >= 0) continue;
        var dZh = dgn.name_zh || dgn.name_en || '';
        var dSec = (dgn.name_en || '') + ' ' + dgn.key + ' 城堡 神殿 dungeon castle';
        var dScore = scoreTextMatch(dZh, dSec, ql);
        if (dScore < 99) {
          allHits.push({
            type: 'dungeon',
            score: dScore,
            layer: dgn.layer,
            curLayer: dgn.layer === state.layer ? 0 : 1,
            typeRank: 1.5,
            item: dgn
          });
        }
      }
    }

    /* 排序：匹配度 > (score=2 名称包含时：结尾命中/贴近关键词长度优先) > 当前层优先 > 类型权重 */
    var isEnSort = !!(window.I18N && window.I18N.getLang && window.I18N.getLang() === 'en');
    allHits.sort(function (a, b) {
      if (a.score !== b.score) return a.score - b.score;
      if (a.score === 2) {
        var anRaw = (a.item && (a.item.name || a.item.cn || a.item.title_zh)) || '';
        var bnRaw = (b.item && (b.item.name || b.item.cn || b.item.title_zh)) || '';
        var an = isEnSort && window.I18N && window.I18N.nameOf ? String(window.I18N.nameOf(a.item || anRaw) || anRaw) : String(anRaw);
        var bn = isEnSort && window.I18N && window.I18N.nameOf ? String(window.I18N.nameOf(b.item || bnRaw) || bnRaw) : String(bnRaw);
        var aEnd = an.toLowerCase().endsWith(ql) ? 0 : 1;
        var bEnd = bn.toLowerCase().endsWith(ql) ? 0 : 1;
        if (aEnd !== bEnd) return aEnd - bEnd;
        if (an.length !== bn.length) return an.length - bn.length;
      }
      if (a.curLayer !== b.curLayer) return a.curLayer - b.curLayer;
      return a.typeRank - b.typeRank;
    });

    searchCachedAll = allHits;
    searchCachedCoord = coordHit;
    renderSearchResults(rawQ);
  }

  function renderSearchResults(q) {
    var box = $('searchResult');
    if (!box) return;
    var TD = window.TaskData;
    var allHits = searchCachedAll || [];
    var coordHit = searchCachedCoord;
    var layerHits = allHits.filter(function (h) { return h.curLayer === 0; });
    var filteredAll = searchScope === 'layer' ? layerHits : allHits;
    var mainHits = filteredAll.filter(function (h) { return h.score < 5; });
    var descHits = filteredAll.filter(function (h) { return h.score >= 5; });
    var showDescNow = searchShowDesc || mainHits.length === 0;
    var filtered = showDescNow ? mainHits.concat(descHits) : mainHits;
    var totalAll = allHits.length;
    var totalLayer = layerHits.length;
    var totalShown = filtered.length;
    var isEn = window.I18N && window.I18N.getLang() === 'en';

    /* 顶部控制条：总命中数 + 全部 / 仅当前层 快速切换胶囊 */
    var headHtml = '<div class="sr-toolbar">' +
      '<span class="sr-count">' + esc(isEn ? (totalShown + ' results') : ('共 ' + totalShown + ' 条')) + '</span>' +
      '<div class="sr-scope">' +
        '<button type="button" class="sr-pill' + (searchScope === 'all' ? ' active' : '') + '" data-scope="all">' +
          esc(isEn ? ('All (' + totalAll + ')') : ('全部 ' + totalAll)) + '</button>' +
        '<button type="button" class="sr-pill' + (searchScope === 'layer' ? ' active' : '') + '" data-scope="layer">' +
          esc(isEn ? ('Current (' + totalLayer + ')') : ('仅' + layerLabelOf(state.layer) + ' ' + totalLayer)) + '</button>' +
      '</div></div>';

    if (!coordHit && !totalShown) {
      var emptyMsg = searchScope === 'layer' && totalAll > 0
        ? (isEn ? 'No results on current layer — try "All"' : '当前图层无结果，可切换「全部」查看其他图层')
        : (window.I18N ? window.I18N.t('search.empty') : '未找到相关标点、地名、任务或材料');
      box.innerHTML = (totalAll > 0 ? headHtml : '') + '<div class="sr-empty">' + esc(emptyMsg) + '</div>';
      box.classList.remove('hidden');
      bindSearchToolbar(q);
      return;
    }

    var html = headHtml;
    if (coordHit) {
      var cGoTxt = window.I18N ? window.I18N.t('search.coordGo', '定位到坐标') : '定位到坐标';
      var cLabel = Math.round(coordHit.uiX) + ', ' + Math.round(coordHit.uiY) + (coordHit.hasH ? ', ' + Math.round(coordHit.uiH) : '');
      html += '<div class="sr-item" id="srCoordGo">' +
        '<span class="sr-hist-ic">📍</span>' +
        '<span class="sr-name">' + esc(cGoTxt + ' (' + cLabel + ')') + '</span>' +
        '<span class="sr-cat sr-cat-coord">' + esc(layerLabelOf(coordHit.layer)) + '</span>' +
        '</div>';
    }

    var page = filtered.slice(0, searchLimit);
    for (var i = 0; i < page.length; i++) {
      var h = page[i];
      if (h.type === 'marker') {
        var m = h.item;
        var cat = catById(m.layer, m.cat);
        var catName = cat ? (window.I18N ? window.I18N.catOf(cat.name) : cat.name) : '';
        if (m.layer !== state.layer) {
          catName += (catName ? ' · ' : '') + layerLabelOf(m.layer);
        }
        if (h.matchTag === 'desc') {
          catName += (catName ? ' · ' : '') + (isEn ? 'Desc' : '描述匹配');
        }
        var dispName = formatMarkerDisplay(m);
        html += '<div class="sr-item" data-id="' + m.id + '">' +
          (cat && cat.icon ? '<img src="assets/icons/' + esc(cat.icon) + '" alt="">' : '') +
          '<span class="sr-name">' + highlightMatch(dispName, q) + '</span>' +
          '<span class="sr-cat' + (m.layer !== state.layer ? ' sr-cat-cross' : '') + '">' + esc(catName) + '</span>' +
          '</div>';
      } else if (h.type === 'task') {
        var t = h.item;
        var tLayerTxt = layerLabelOf(h.layer);
        var noPre = t.no ? '#' + t.no + ' ' : '';
        var tDisp = noPre + (window.I18N ? (window.I18N.nameOf(t.name) || t.name) : t.name);
        html += '<div class="sr-item" data-tk-search="' + esc(t.key || t.name) + '">' +
          '<span class="sr-name">' + highlightMatch(tDisp, q) + '</span>' +
          '<span class="sr-cat sr-cat-task">' + esc(window.I18N ? window.I18N.catOf(t.group || '任务') : (t.group || '任务')) +
          (tLayerTxt ? ' · ' + esc(tLayerTxt) : '') + '</span>' +
          '</div>';
      } else if (h.type === 'area') {
        var ar = h.item;
        var arDisp = window.I18N ? (window.I18N.nameOf(ar.name) || ar.name) : ar.name;
        var arTag = (isEn ? 'Area' : '地名') + ' · ' + layerLabelOf(ar.layer);
        html += '<div class="sr-item" data-area-idx="' + i + '">' +
          '<span class="sr-hist-ic">🗺️</span>' +
          '<span class="sr-name">' + highlightMatch(arDisp, q) + '</span>' +
          '<span class="sr-cat sr-cat-area">' + esc(arTag) + '</span>' +
          '</div>';
      } else if (h.type === 'chest') {
        var ch = h.item;
        var dropDisp = ch.drop_zh || ch.drop || '宝箱';
        if (window.I18N && ch.drop_zh) dropDisp = window.I18N.nameOf(ch.drop_zh) || dropDisp;
        var cDisp = (ch.no ? ch.no + ' ' : '') + dropDisp;
        var cCat = window.I18N ? window.I18N.catOf('宝箱') : '宝箱';
        if (ch.layer !== state.layer) cCat += ' · ' + layerLabelOf(ch.layer);
        html += '<div class="sr-item" data-chest-id="' + esc(ch.id) + '">' +
          '<img src="assets/icons/origin_3845393_77466.png" alt="">' +
          '<span class="sr-name">' + highlightMatch(cDisp, q) + '</span>' +
          '<span class="sr-cat' + (ch.layer !== state.layer ? ' sr-cat-cross' : '') + '">' + esc(cCat) + '</span>' +
          '</div>';
      } else if (h.type === 'material') {
        var mat = h.item;
        var matDisp = window.I18N ? (window.I18N.nameOf(mat.cn) || mat.cn) : mat.cn;
        var matTag = (isEn ? 'Material' : '材料追踪') + ' · ' + h.matTotal + (isEn ? ' pts' : '点');
        html += '<div class="sr-item" data-mat-jump="' + mat.id + '" data-mat-layer="' + h.matBestLayer + '">' +
          '<span class="sr-hist-ic">🌿</span>' +
          '<span class="sr-name">' + highlightMatch(matDisp, q) + '</span>' +
          '<span class="sr-cat sr-cat-mat">' + esc(matTag) + '</span>' +
          '</div>';
      } else if (h.type === 'vmem') {
        var v = h.item;
        var vTitle = isEn ? (v.title_en || v.title_zh) : (v.title_zh || v.title_en);
        var vDisp = (v.no ? v.no + ' ' : '') + (vTitle || '');
        var vCat = (isEn ? 'Voice Memory' : '声之记忆') + ' · ' + layerLabelOf(v.layer);
        html += '<div class="sr-item" data-vm-id="' + esc(v.id) + '">' +
          '<span class="sr-hist-ic">🎙</span>' +
          '<span class="sr-name">' + highlightMatch(vDisp, q) + '</span>' +
          '<span class="sr-cat' + (v.layer !== state.layer ? ' sr-cat-cross' : '') + '">' + esc(vCat) + '</span>' +
          '</div>';
      } else if (h.type === 'dungeon') {
        var dgn = h.item;
        var dTitle = isEn ? (dgn.name_en || dgn.name_zh) : (dgn.name_zh || dgn.name_en);
        var dCat = (isEn ? 'Dungeon Map' : '分层地图') + ' · ' + layerLabelOf(dgn.layer);
        html += '<div class="sr-item" data-dgn-key="' + esc(dgn.key) + '">' +
          '<span class="sr-hist-ic">🏰</span>' +
          '<span class="sr-name">' + highlightMatch(dTitle, q) + '</span>' +
          '<span class="sr-cat' + (dgn.layer !== state.layer ? ' sr-cat-cross' : '') + '">' + esc(dCat) + '</span>' +
          '</div>';
      }

    }

    var remain = totalShown - page.length;
    if (remain > 0) {
      var moreTxt = isEn
        ? ('Show more (' + remain + ' remaining)')
        : ('显示更多（还有 ' + remain + ' 条）');
      html += '<button type="button" class="sr-more-btn" id="srLoadMore">' + esc(moreTxt) + '</button>';
    }
    if (descHits.length > 0 && mainHits.length > 0) {
      var descTxt = searchShowDesc
        ? (isEn ? ('Hide ' + descHits.length + ' description matches') : ('收起正文描述匹配（' + descHits.length + ' 条）'))
        : (isEn ? ('Show ' + descHits.length + ' matches in descriptions') : ('展开正文描述包含「' + q + '」的 ' + descHits.length + ' 条'));
      html += '<button type="button" class="sr-more-btn" id="srToggleDesc">' + esc(descTxt) + '</button>';
    }

    box.innerHTML = html;
    box.classList.remove('hidden');

    bindSearchToolbar(q);

    var toggleDescBtn = $('srToggleDesc');
    if (toggleDescBtn) {
      toggleDescBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var prevScroll = box.scrollTop;
        searchShowDesc = !searchShowDesc;
        renderSearchResults(q);
        box.scrollTop = prevScroll;
      });
    }

    /* 显示更多（每次 +50） */
    var moreBtn = $('srLoadMore');
    if (moreBtn) {
      moreBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var prevScroll = box.scrollTop;
        searchLimit += SEARCH_PAGE_SIZE;
        renderSearchResults(q);
        box.scrollTop = prevScroll;
      });
    }

    /* 坐标直达结果 */
    var coordEl = $('srCoordGo');
    if (coordEl && coordHit) {
      coordEl.addEventListener('click', function () {
        jumpToParsedCoord(coordHit, q);
      });
    }

    /* 官方地名结果：切层 → 飞行定位 */
    Array.prototype.forEach.call(box.querySelectorAll('[data-area-idx]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var idx = Number(el.getAttribute('data-area-idx'));
        var hit = page[idx];
        if (!hit || !hit.item) return;
        var ar = hit.item;
        setSearchActiveByEl(box, el);
        state._keepSearchOnSwitch = true;
        gotoMarker({ x: ar.x, y: ar.y, layer: ar.layer, cat: null, name: ar.name });
        state._keepSearchOnSwitch = false;
        toast((isEn ? 'Located: ' : '已定位至地名：') + (window.I18N ? (window.I18N.nameOf(ar.name) || ar.name) : ar.name));
      });
    });

    /* 材料快捷跳转：切材料 Tab + 勾选该材料 + 必要时切层 */
    Array.prototype.forEach.call(box.querySelectorAll('[data-mat-jump]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var mid = Number(el.getAttribute('data-mat-jump'));
        var targetLayer = Number(el.getAttribute('data-mat-layer')) || state.layer;
        box.classList.add('hidden');
        $('searchInput').value = '';
        if (targetLayer !== state.layer) switchLayer(targetLayer);
        state.matSelected[mid] = true;
        saveJson(LS_MAT, state.matSelected);
        setTab('material');
        if (typeof renderMatLayer === 'function') renderMatLayer(mid);
        var mObj = (typeof matById !== 'undefined' && matById[mid]) ? matById[mid] : null;
        var mName = mObj ? (window.I18N ? (window.I18N.nameOf(mObj.cn) || mObj.cn) : mObj.cn) : '';
        toast(tr('toast.matTracked', '已勾选「{0}」，放大地图查看具体位置', [mName]));
      });
    });

    /* 宝箱结果：切层 → 勾宝箱分类 → 飞行 + 光圈 → 开卡片 */
    Array.prototype.forEach.call(box.querySelectorAll('[data-chest-id]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var cid = el.getAttribute('data-chest-id');
        var ch = null;
        if (window.TOTK_CHESTS_OFFICIAL) {
          for (var i = 0; i < window.TOTK_CHESTS_OFFICIAL.length; i++) {
            if (window.TOTK_CHESTS_OFFICIAL[i].id === cid) { ch = window.TOTK_CHESTS_OFFICIAL[i]; break; }
          }
        }
        if (!ch) return;
        setSearchActiveByEl(box, el);
        var chestCatId = ch.layer === 20 ? 9903 : (ch.layer === 19 ? 9902 : 9901);
        state._keepSearchOnSwitch = true;
        gotoMarker({ id: ch.id, x: ch.z, y: ch.x, layer: ch.layer, cat: chestCatId, name: ch.drop_zh || '宝箱' });
        state._keepSearchOnSwitch = false;
        setTimeout(function () {
          openChestDetail(ch);
        }, 750);
      });
    });

    /* 任务结果：切层 → 勾分类 → 飞行 + 光圈 → 开卡片 */
    Array.prototype.forEach.call(box.querySelectorAll('[data-tk-search]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var key = el.getAttribute('data-tk-search');
        var t = window.TaskData.byKey ? window.TaskData.byKey(key) : null;
        if (!t) return;
        setSearchActiveByEl(box, el);
        state._keepSearchOnSwitch = true;
        if (window.TaskPanel && window.TaskPanel.locate) {
          var prefer = 18;
          (t.layers || []).forEach(function (x) { if (x > prefer) prefer = x; });
          var ll = window.TaskPanel.locate(t, { preferLayer: prefer });
          if (ll && window.TOTK.gotoMarker) {
            window.TOTK.gotoMarker({
              x: ll.gz, y: ll.gx, cat: null, name: t.name,
              marker: ll.marker || null
            });
          }
        }
        state._keepSearchOnSwitch = false;
        setTimeout(function () {
          if (window.TaskCard) window.TaskCard.open(t, null);
        }, 820);
      });
    });

    /* 声之记忆结果：显示声之记忆标点 + 切层 + 飞行 + 打开卡片（不自动播放） */
    Array.prototype.forEach.call(box.querySelectorAll('[data-vm-id]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var vid = el.getAttribute('data-vm-id');
        var v = (window.VoiceMemories && typeof window.VoiceMemories.getById === 'function')
          ? window.VoiceMemories.getById(vid) : null;
        if (!v) return;
        setSearchActiveByEl(box, el);
        state._keepSearchOnSwitch = true;
        if (window.VoiceMemories && typeof window.VoiceMemories.setLayerVisible === 'function') {
          window.VoiceMemories.setLayerVisible(true);
        }
        if (v.layer !== state.layer) switchLayer(v.layer);
        gotoMarker({ x: v.x, y: v.y, layer: v.layer, cat: null, name: v.title_zh || v.title_en });
        state._keepSearchOnSwitch = false;
        toast((isEn ? 'Located Voice Memory: ' : '已定位声之记忆：') + (isEn ? (v.title_en || v.title_zh) : (v.title_zh || v.title_en)) + ' · ' + (v.no || ''));
        setTimeout(function () {
          if (window.VoiceMemories && typeof window.VoiceMemories.openCard === 'function') window.VoiceMemories.openCard(v.id, false);
        }, 750);
      });
    });

    /* 分层地图结果（无独立 marker 的区域，如海拉鲁城堡） */
    Array.prototype.forEach.call(box.querySelectorAll('[data-dgn-key]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var dk = el.getAttribute('data-dgn-key');
        setSearchActiveByEl(box, el);
        state._keepSearchOnSwitch = true;
        if (window.TOTK_DUNGEON_LAYER && typeof window.TOTK_DUNGEON_LAYER.focusDungeon === 'function') {
          window.TOTK_DUNGEON_LAYER.focusDungeon(dk);
        }
        state._keepSearchOnSwitch = false;
      });
    });

    /* 探索标点结果：自动切层 + 飞行 + 开卡片 */
    Array.prototype.forEach.call(box.querySelectorAll('.sr-item[data-id]'), function (el) {
      el.addEventListener('click', function () {
        addSearchHistory(q);
        var id = Number(el.getAttribute('data-id'));
        var m = null;
        for (var i = 0; i < MARKERS.length; i++) {
          if (MARKERS[i].id === id) { m = MARKERS[i]; break; }
        }
        if (!m) return;
        setSearchActiveByEl(box, el);
        state._keepSearchOnSwitch = true;
        gotoMarker(m);
        state._keepSearchOnSwitch = false;
        setTimeout(function () {
          var mk = state.markers[m.id];
          if (mk) mk.openTooltip();
          openDetail(m);
        }, 750);
      });
    });
  }

  function bindSearchToolbar(q) {
    var box = $('searchResult');
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('.sr-pill[data-scope]'), function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var sc = btn.getAttribute('data-scope');
        if (sc && sc !== searchScope) {
          searchScope = sc;
          searchLimit = SEARCH_PAGE_SIZE;
          searchActiveIdx = -1;
          renderSearchResults(q);
        }
      });
    });
  }

  document.addEventListener('click', function (e) {
    var box = $('searchResult');
    if (box && !box.classList.contains('hidden') && !e.target.closest('.search-box')) {
      box.classList.add('hidden');
    }
  });

  /* ---------------- 区域轮廓图层（单总开关，按当前层自动选对应轮廓） ---------------- */
  var AREA_STYLE = {
    cave:    { color: '#f3e79b', weight: 1, fillColor: '#f3e79b', fillOpacity: 0.06, dashArray: '4,3', className: 'area-cave-poly' },
    skyCave: { color: '#ff8c1a', weight: 2.2, fillColor: '#ff9f1c', fillOpacity: 0.24, dashArray: '5,4', className: 'area-cave-poly' },
    sky:     { color: '#66ccff', weight: 1, fillColor: '#66ccff', fillOpacity: 0.12, interactive: false },
    depths:  { color: '#ff4444', weight: 1.5, fill: false, dashArray: '4,3', interactive: false }
  };
  // 当前层 → 对应轮廓 key
  var AREA_KEY_OF_LAYER = { 18: 'cave', 20: 'sky', 19: 'depths' };

  function clearAreaOverlays() {
    if (state.areaLayers.current) {
      map.removeLayer(state.areaLayers.current);
      state.areaLayers.current = null;
    }
  }

  function buildAreaOverlays() {
    clearAreaOverlays();
    if (!state.areaOn) return;
    var key = AREA_KEY_OF_LAYER[state.layer];
    if (!key) return;
    var data = key === 'cave' ? AREA_CAVE : key === 'sky' ? AREA_SKY : AREA_DEPTHS;
    if (!data || !data.length) return;
    var grp = L.layerGroup();
    var style = AREA_STYLE[key];
    function addPolyItem(item, itemStyle, isCaveItem) {
      var hasName = (isCaveItem && !!item.name);
      var pStyle = hasName ? itemStyle : Object.assign({}, itemStyle, { interactive: false });
      var p = L.polygon(item.rings, pStyle);
      if (hasName) {
        var cName = window.I18N ? (window.I18N.nameOf(item.name) || item.name) : item.name;
        p.bindTooltip(cName, { sticky: true, direction: 'top' });
        /* 鼠标划过洞穴/井内部的装备、宝箱、呀哈哈标点时自动收起轮廓名提示，不抢焦点不遮挡 */
        p.on('mousemove', function () {
          if (state.canvasLayer && state.canvasLayer._hoveredMarker) {
            if (p.isTooltipOpen()) p.closeTooltip();
          } else if (!p.isTooltipOpen()) {
            p.openTooltip();
          }
        });
      }
      grp.addLayer(p);
    }
    data.forEach(function (item) {
      if (key === 'depths') {
        item.polys.forEach(function (poly) { grp.addLayer(L.polygon(poly, style)); });
      } else if (key === 'cave') {
        if (item.layer !== 20) addPolyItem(item, style, true);
      } else {
        addPolyItem(item, style, false);
      }
    });
    if (key === 'sky' && AREA_CAVE && AREA_CAVE.length) {
      AREA_CAVE.forEach(function (item) {
        if (item.layer === 20) addPolyItem(item, AREA_STYLE.skyCave, true);
      });
    }
    grp.addTo(map);
    state.areaLayers.current = grp;
  }

  function initAreaOverlays() {
    state.areaOn = loadJson(LS_AREA, false);
    var pillArea = $('setPillArea');
    var box = $('toggleArea');
    if (pillArea) pillArea.classList.toggle('on', !!state.areaOn);
    if (box) box.classList.toggle('cur', !!state.areaOn);
    function apply(on) {
      state.areaOn = !!on;
      saveJson(LS_AREA, state.areaOn);
      notifyUiPrefsChanged();
      if (pillArea) pillArea.classList.toggle('on', !!state.areaOn);
      if (box) box.classList.toggle('cur', !!state.areaOn);
      // 联动洞穴入口（地上70 / 天空116）与井（地上82）：仅记录因开启轮廓而自动勾选的项，关闭时只取消这些项，不误删用户原本自勾分类
      var linkedByLayer = { 18: [70, 82], 20: [116] };
      if (state.areaOn) {
        var autoAdded = loadJson(LS_AREA_AUTO, {});
        Object.keys(linkedByLayer).forEach(function (ly) {
          var bucket = state.selectedByLayer && state.selectedByLayer[ly];
          if (!bucket) return;
          var list = Array.isArray(autoAdded[ly]) ? autoAdded[ly].slice() : [];
          linkedByLayer[ly].forEach(function (cid) {
            if (!bucket[cid]) {
              bucket[cid] = true;
              if (list.indexOf(cid) < 0) list.push(cid);
            }
          });
          if (list.length) autoAdded[ly] = list;
        });
        saveJson(LS_AREA_AUTO, autoAdded);
        if (state.selected && linkedByLayer[state.layer]) {
          linkedByLayer[state.layer].forEach(function (cid) { state.selected[cid] = true; });
        }
      } else {
        var prevAuto = loadJson(LS_AREA_AUTO, {});
        Object.keys(linkedByLayer).forEach(function (ly) {
          var bucket = state.selectedByLayer && state.selectedByLayer[ly];
          var list = prevAuto[ly];
          if (!bucket || !Array.isArray(list)) return;
          list.forEach(function (cid) { delete bucket[cid]; });
        });
        if (state.selected && Array.isArray(prevAuto[state.layer])) {
          prevAuto[state.layer].forEach(function (cid) { delete state.selected[cid]; });
        }
        saveJson(LS_AREA_AUTO, {});
      }
      saveSelected();
      buildCatalogPanel();
      renderMarkers();
      buildAreaOverlays();
    }
    if (pillArea) pillArea.addEventListener('click', function () { apply(!state.areaOn); });
    buildAreaOverlays();
  }
  /* ---------------- 图层切换 ---------------- */
  $('layerSwitch').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    var id = Number(btn.getAttribute('data-layer'));
    /* V1.8.1: 手动点击 = 切层并锁定；再点同层 = 解除锁定；传送后由 live.js 恢复自动 */
    if (window.LIVENAV && window.LIVENAV.setLayerLock) {
      window.LIVENAV.setLayerLock(id);
    }
    if (id === state.layer) return;
    switchLayer(id);
  });

  /* V1.8.0: keepView=true 时保留当前视野（实时层自动切层用，不重置视角） */
  function switchLayer(id, keepView) {
    state.layer = id;
    saveJson(LS_LAYER, id);
    notifyUiPrefsChanged();
    Array.prototype.forEach.call($('layerSwitch').querySelectorAll('button'), function (b) {
      b.classList.toggle('active', Number(b.getAttribute('data-layer')) === id);
    });
    $('detail').classList.add('hidden');
    if ($('exploreCard')) $('exploreCard').classList.add('hidden');
    state.current = null;
    state.openDetailRefresh = null;
    if (!state._keepSearchOnSwitch) {
      $('searchResult').classList.add('hidden');
      $('searchInput').value = '';
    }
    setTileLayer(id);
    selectDefault();      // 内部会 bindSelected()：恢复本层选择，无记录才用默认值
    buildCatalogPanel();
    renderAreas();
    buildAreaOverlays();
    renderMarkers();
    updateCount();
    updateLayerCount();
    buildMatPanel();
    renderMaterials();
    if (window.TaskPanel && window.TaskPanel.render) {
      window.TaskPanel.render(id);
    }
    if (window.VoiceMemories && typeof window.VoiceMemories.onLayerChange === 'function') {
      window.VoiceMemories.onLayerChange(id);
    }
    /* 默认保留当前视野（坐标与缩放），切层不再重置回 100% 全图 */
    if (keepView === false) map.setView(CENTER, 3);
  }

  /* ---------------- 面板收起 / 名称开关 ---------------- */
  function syncPanelToggleIcon() {
    var btn = $('panelToggle');
    var p = $('panel');
    if (!btn || !p) return;
    var collapsed = p.classList.contains('collapsed');
    btn.textContent = collapsed ? '»' : '«';
    var mobS = $('mobSearchBtn');
    if (mobS) mobS.classList.toggle('mob-visible', collapsed);
  }
  $('panelToggle').addEventListener('click', function () {
    $('panel').classList.toggle('collapsed');
    syncPanelToggleIcon();
  });
  var _mobSearchBtn = $('mobSearchBtn');
  if (_mobSearchBtn) {
    _mobSearchBtn.addEventListener('click', function () {
      var p = $('panel');
      if (p) p.classList.remove('collapsed');
      syncPanelToggleIcon();
      if (typeof setTab === 'function') setTab('explore');
      var inp = $('searchInput');
      if (inp) setTimeout(function () { inp.focus(); }, 60);
    });
  }
  window.addEventListener('resize', syncPanelToggleIcon);
  function syncNameSwitchUI() {
    if ($('toggleNames')) $('toggleNames').classList.toggle('cur', state.showNames);
    if ($('setPillNames')) $('setPillNames').classList.toggle('on', !!state.showNames);
    if ($('setPillTaskNames')) $('setPillTaskNames').classList.toggle('on', !!state.showTaskNames);
    if ($('setPillRegionPct')) $('setPillRegionPct').classList.toggle('on', SETTINGS.showRegionPct !== false);
  }
  if ($('toggleNames')) {
    $('toggleNames').addEventListener('click', function (e) {
      if (e.target.tagName === 'INPUT') return;
      e.preventDefault();
      state.showNames = !state.showNames;
      syncNameSwitchUI();
      saveJson(LS_NAMES, state.showNames);
      refreshLabels();
      notifyUiPrefsChanged();
    });
  }
  if ($('setPillNames')) {
    $('setPillNames').addEventListener('click', function () {
      state.showNames = !state.showNames;
      syncNameSwitchUI();
      saveJson(LS_NAMES, state.showNames);
      refreshLabels();
      notifyUiPrefsChanged();
    });
  }
  if ($('setPillTaskNames')) {
    $('setPillTaskNames').addEventListener('click', function () {
      state.showTaskNames = !state.showTaskNames;
      syncNameSwitchUI();
      saveJson(LS_TASK_NAMES, state.showTaskNames);
      refreshLabels();
      notifyUiPrefsChanged();
    });
  }
  if ($('setPillRegionPct')) {
    $('setPillRegionPct').addEventListener('click', function () {
      SETTINGS.showRegionPct = SETTINGS.showRegionPct === false;
      SETTINGS.save();
      syncNameSwitchUI();
      renderAreas();
    });
  }

  /* ---------------- 地图空白点击关闭卡片 ---------------- */
  map.on('click', function (e) {
    if (e && (e._markerClicked || (e.originalEvent && e.originalEvent._markerClicked))) return;
    // 点击地图空白处自动关闭详情卡片（V1.7.3；V1.9.3 补：探索卡片 exploreCard 一并关闭）
    $('detail').classList.add('hidden');
    $('exploreCard').classList.add('hidden');
    state.current = null;
    state.openDetailRefresh = null;
  });

  /* ---------------- Toast ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2200);
  }

  /* ---------- V2.1 M6.6：防具区块的交互 ---------- */
  function bindArmorEnhance(box) {
    if (!box) return;

    /* 同套部件 / 套装统称里的图标 → 找该件的地图标点并打开它的卡片。
     * ★ 不另开卡片：防具信息就在探索卡片里，点哪件就换哪件的内容。
     *   找不到对应标点就退回「切到该件所在图层 + 面板提示」，
     *   因为 armors.js 的 136 件与地图上的 120 个标点不是一一对应
     *   （35 件商店防具地图上是一个「防具店」代表整家店）。 */
    Array.prototype.forEach.call(box.querySelectorAll('[data-go-armor]'), function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var key = b.getAttribute('data-go-armor');
        gotoArmor(key);
      });
    });

    /* 「去哪买」→ 飞到那家防具店（M6.7） */
    Array.prototype.forEach.call(box.querySelectorAll('[data-goto-pt]'), function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var AE2 = window.ArmorEnhance;
        var pt = AE2 && AE2.markerById(b.getAttribute('data-goto-pt'));
        if (!pt) { toast(tr('toast.shopNotFound', '找不到那个商店标点')); return; }
        gotoMarker(pt);
        openDetail(pt, null);
      });
    });

    /* 关联任务 → 打开任务卡片，并**把地图飞到那个任务的标点**。
       ★ V2.3-5：任务定位统一走 TaskPanel.locate（切层+勾任务分类+重绘，
         并带回真实 marker 让光圈能画），不再查旧 MARKERS 表——
         旧表是 V2.1 攻略标点（cat=177/185，坐标未校对），已随旧分类下线。 */
    Array.prototype.forEach.call(box.querySelectorAll('[data-go-task]'), function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var tk = b.getAttribute('data-go-task');
        var TD = window.TaskData;
        var t = TD && TD.byKey(tk);
        if (!t) { toast(tr('toast.taskNotFound', '找不到该任务')); return; }
        /* 先跳地图（内部会处理切层+勾分类），再开卡片 */
        if (window.TaskPanel && window.TaskPanel.locate) {
          var loc = window.TaskPanel.locate(t, { preferLayer: t.layer });
          if (loc) gotoMarker({ x: loc.gz, y: loc.gx, layer: loc.layer,
                                marker: loc.marker, name: t.name });
        } else {
          var pt = findTaskMarker(t);
          if (pt) gotoMarker(pt);
        }
        window.TaskCard.open(t, e);
      });
    });
  }

  /* 任务 → 地图标点（★ V2.3-5 起仅作**兜底**：正常路径是 TaskPanel.locate，
    直接拿任务自己的坐标和 marker。此处保留旧 MARKERS 按名/坐标匹配，
    只在任务面板未加载时用——旧标点坐标未校对，跳转可能不准）。 */
  function findTaskMarker(t) {
    if (!t || t.gx == null || t.gz == null) return null;
    var byName = MARKERS.filter(function (m) {
      return m.layer === t.layer && (m.full || m.name) === t.name;
    })[0];
    if (byName) return byName;
    /* 名字对不上就退到坐标邻近（同图层 ±2 游戏单位） */
    var cands = MARKERS.filter(function (m) {
      return m.layer === t.layer
        && Math.abs(m.x - t.gz) < 2 && Math.abs(m.y - t.gx) < 2;
    });
    return cands[0] || null;
  }

  /* 找到某件防具对应的地图标点并跳过去
       （M6.7：光打开卡片不够，地图必须跟着动） */
  function gotoArmor(armorKey) {
    var cats = catalogIdsOfArmor();
    if (!cats.length) { toast(tr('toast.noArmorCat', '地图上没有防具分类')); return; }
    var A = (window.TOTK_ARMORS || []).filter(function (a) { return a.key === armorKey; })[0];
    if (!A) { toast(tr('toast.armorNotFound', '找不到该防具')); return; }

    var hit = null;
    /* 1. 优先以权威宝箱表 chests_official.js + TOTK_CHEST_TO_EQUIP 为单一坐标源反查标点 */
    var chests = window.TOTK_CHESTS_OFFICIAL || [];
    var c2e = window.TOTK_CHEST_TO_EQUIP || {};
    var matchedChest = null;
    for (var ci = 0; ci < chests.length; ci++) {
      if (chests[ci] && chests[ci].drop === armorKey) {
        matchedChest = chests[ci];
        break;
      }
    }
    if (matchedChest && c2e[matchedChest.id]) {
      var mids = Array.isArray(c2e[matchedChest.id]) ? c2e[matchedChest.id] : [c2e[matchedChest.id]];
      for (var mi = 0; mi < mids.length && !hit; mi++) {
        hit = MARKERS.filter(function (m) { return m.id === mids[mi]; })[0] || null;
      }
    }
    /* 2. 精确名匹配（非宝箱类防具，如任务/商店/挑战独立标点） */
    if (!hit) {
      hit = MARKERS.filter(function (m) {
        return cats.indexOf(m.cat) >= 0 && (m.name || '').trim() === A.name;
      })[0] || null;
    }
    /* 3. 兜底：去除标点名末尾括号后缀（如“左纳尼乌姆之头盔（能源套装）”）再匹配 */
    if (!hit) {
      hit = MARKERS.filter(function (m) {
        if (cats.indexOf(m.cat) < 0) return false;
        var base = (m.name || '').trim().replace(/[（(][^）)]*[）)]\s*$/, '').trim();
        return base === A.name;
      })[0] || null;
    }

    if (!hit) {
      /* 地图上没逐件标点（商店防具就是这样，一个「防具店」代表整家店） */
      var fallbackLayer = matchedChest && matchedChest.layer != null ? matchedChest.layer : A.layer;
      if (fallbackLayer != null) switchLayer(fallbackLayer);
      toast(tr('toast.armorShopOnly', '「{0}」在地图上没有单独标点，商店类可在地图搜「防具店」', [A.name]));
      return;
    }
    /* 顺序：先开卡片（确定卡片尺寸与位置），再 gotoMarker。
       反过来的话markNow 里moveCardAside 挪开的卡片会被随后的
       openDetail → positionExploreCard 又推回视口中间 → 重新压住目标。 */
    openDetail(hit, null);
    gotoMarker(hit);
  }

  /* ---------- V2.1 M6.7：跳到地图上的某个标点并高亮 ----------
     * 需求来源：防具卡片里点「同套部件」「关联任务」之后，
     *   卡片是弹出来了，但地图没动——玩家在图上根本找不到那件防具/那个任务在哪。
     *   这跟材料面板的「点图上点→高亮侧栏」是同一条链路，反过来做一遍。
     *
     * 两个必须处理的坑：
     *  ① **marker 只在该分类被勾选时才画**（renderMarkers 里 `if (!state.selected[m.cat]) return`）。
     *     直接 flyTo 过去会飞到一片空白——目标 marker 根本没渲染。
     *     所以要先自动勾上目标分类、等重画完，再飞。
     *  ② 跨图层要先切图层，marker 是按 layer 分组渲染的。
     */
  function gotoMarker(m, opts) {
    opts = opts || {};
    if (!m) return;
    /* 顺序要紧：先切图层，再勾分类。
     * state.selected 是 selectedByLayer[当前层] 的**引用**，
     * 切层会把它指向换成新层的对象——先勾后切等于白勾。 */
    if (m.layer != null && m.layer !== state.layer) {
      switchLayer(m.layer);
    }
    /* 自动勾上目标分类（未勾选则勾上），否则飞过去只看到空白地图 */
    if (m.cat != null && !state.selected[m.cat]) {
      state.selected[m.cat] = true;
      saveSelected();
      buildCatalogPanel();
      updateCount();
    }
    /* 兜底再画一次：切图层/勾分类会触发重画，但防抖可能推迟 */
    renderMarkers();

    var ll = [m.x, m.y];
    var target = Math.max(map.getZoom(), 6);

    /* ---------- 定位高亮（M6.7 fix3）----------
     * 需求：飞到目标后把那个图标凸显出来。
     *
     * ★ 试过三种做法都失败，实测结论（别再走回头路）：
     *   ① transform 动画 → Leaflet 用 transform:translate3d() **定位** marker，
     *      关键帧里的 scale() 整个覆盖它，平移量被吃掉，图标飞到左上角。
     *   ② 放大图标 → marker 本身就是 <img>（L.icon），不是 div>img；
     *      且 .leaflet-marker-icon 自带 overflow:clip，放大必被裁成空白。
     *   ③ box-shadow 打亮 → marker 背景是 transparent，
     *      box-shadow 贴在透明元素外框上，看不到光。
     *
     * ✓ 现在的做法：**独立光圈 DOM**。
     *   在目标 marker 的屏幕位置插一个绝对定位的 div（append 到地图容器），
     *   不动 marker 自己 —— 于是不受它的 overflow / transform / 背景影响。
     *   z-index 940压过 leaflet-marker-pane(600)，保证一定看得见。
     *   动画播完换成静态环再留 3 秒——光脉冲 2.2 秒就没了的话，
     *   玩家还是不知道哪个是目标。 */
    var PULSE_MS = 2300;   /* 2 次 × 1.1s + 余量 */
    var HOLD_MS = 1000;    /* 静态环保留时长 */
    var done = false;

    /* 清掉上一次的（避免多次定位叠一堆环） */
    Array.prototype.forEach.call(
      document.querySelectorAll('.mk-locate-ring'), function (n) { n.remove(); });
    Array.prototype.forEach.call(
      document.querySelectorAll('.mk-locate-target'), function (n) {
        n.classList.remove('mk-locate-target');
      });

    function markNow() {
      if (done) return;
      done = true;
      /* ★ 优先用调用方直接给的 marker，其次才查 state.markers。
       * 原因：任务点（task-panel.js 的独立图层）**不在 state.markers 里**，
       *   TaskPanel.locate() 会把真实 marker 通过 m.marker 传进来。
       *   没有这一步，任务卡片点定位只会移动地图、**没有光圈**。 */
      var mk2 = m.marker || state.markers[m.id];
      if (!mk2) {
        /* ★ V2.5.0（老大 2026-10-11）：任务卡片定位（坐标链接/流程点）传的是
         * 纯坐标、没有真实 marker（任务点是独立图层，不在 state.markers 里），
         * 原来直接 toast return —— 于是 moveCardAside 永不执行，
         * 卡片固定盖住定位点，红点/光圈全被挡（用户多次反馈看不到红点）。
         * 这里没有 marker 也用目标坐标算一个屏幕矩形，把卡片挪开。 */
        try {
          var p0 = map.latLngToContainerPoint(ll);
          var host0 = map.getContainer().getBoundingClientRect();
          moveCardAside({ left: host0.left + p0.x - 12, top: host0.top + p0.y - 12,
            width: 24, height: 24 });
        } catch (e) { /* 地图尚未就绪时跳过避让 */ }
        toast(tr('toast.locatedName', '已定位到「{0}」', [m.name || m.full || '']));
        return;
      }
      var el = mk2.getElement && mk2.getElement();
      // Canvas 标点无 DOM 节点，降级为坐标容器点计算光圈

      /* 目标本体加金色滤镜（marker 背景透明，靠 filter 的drop-shadow 才看得出） */
      if (el) el.classList.add('mk-locate-target');

      /* 独立光圈：按 marker 的屏幕位置算，插到地图容器里。
         用 getBoundingClientRect 而不是 offsetLeft —— marker 祖先带 zoom 动画 transform。 */
      var host = map.getContainer();
      var hr = host.getBoundingClientRect();
      var r = el ? el.getBoundingClientRect() : (function () { var pt = map.latLngToContainerPoint(ll); return { left: hr.left + pt.x - 16, top: hr.top + pt.y - 16, width: 32, height: 32 }; })();
      var size = Math.max(r.width, r.height) + 26;   /* 环要比图标大一圈 */
      var ring = document.createElement('div');
      ring.className = 'mk-locate-ring';
      ring.style.width = size + 'px';
      ring.style.height = size + 'px';
      /* 定位到图标正中心。父容器是 position:relative 的地图容器，
         坐标 = 图标中心 - 地图容器左上角 - 环自身一半。
         ★ 必须在 append 之前算好 left/top：append 之后元素进入动画态，
           动画的 transform:scale() 会覆盖 transform-origin 之外的定位，
           实测会整体偏移半个身位。 */
      var cx0 = r.left - hr.left + r.width / 2;
      var cy0 = r.top - hr.top + r.height / 2;
      ring.style.left = (cx0 - size / 2) + 'px';
      ring.style.top = (cy0 - size / 2) + 'px';
      host.appendChild(ring);

      /* 脉冲结束后换成静态环再留 3 秒，然后清干净 */
      setTimeout(function () {
        if (!ring.parentNode) { if (el) el.classList.remove('mk-locate-target'); return; }
        ring.classList.add('static');
        setTimeout(function () {
          ring.remove();
          if (el) el.classList.remove('mk-locate-target');
        }, HOLD_MS);
      }, PULSE_MS);

      /* tooltip 常开 3.5 秒，环消失时它也差不多消失 */
      try {
        mk2.openTooltip();
        setTimeout(function () { try { mk2.closeTooltip(); } catch (e) { /* 图层已重画 */ } },
          PULSE_MS + HOLD_MS - 500);
      } catch (e) { /* 无关紧要 */ }

      moveCardAside(r);
    }

    /* 卡片压住目标时把它挪开 ——
       实测（fix3 调试）flyTo 把目标放在**视口中心**，而卡片
       positionExploreCard 也定位在视口中部，两者 100% 重叠。
       表现就是「飞到了、图上有标签、就是看不见图标」。
       这里把卡片推到目标点的左侧（优先），推不开才放右侧。 */
    function moveCardAside(rect) {
      /* ★ V2.1（2026-10-07）：原来只挪探索卡片，任务卡片定位时会被压住 ——
       * 任务卡片是 position:fixed + z-index1400，比光圈（940）高得多，
       * 飞过去后卡片正好盖在目标点上，玩家看到的是「飞了但什么都没发生」。
       * 两张卡片都试着挪开，探索卡片优先（它更大、更容易挡视线）。 */
    var card = $('exploreCard');
      if (card && !card.classList.contains('hidden')) {
        aside(card, rect, 280, 220);
      }
      var tcard = $('taskCard');
      if (tcard && !tcard.classList.contains('hidden')) {
        aside(tcard, rect, tcard.offsetWidth || 350, tcard.offsetHeight || 300);
      }
    }

    /* 把一张卡片挪到目标点旁边（先右后左，都放不下就压着挪到最不挡的一侧） */
    function aside(card, rect, cw, ch) {
      var pad = 52;   /* 目标点半径 + 光圈半径(38/2)+ 余量 */
      var cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      var cr = card.getBoundingClientRect();
      var overlap = !(cr.right < cx - pad || cr.left > cx + pad
        || cr.bottom < cy - pad || cr.top > cy + pad);
      if (!overlap) return;
      var vw = window.innerWidth, vh = window.innerHeight;
      var left = cx + pad;                 /* 先试右边 */
      if (left + cw > vw - 10) left = cx - pad - cw;   /* 右边放不下 → 左边 */
      /* 左边也放不下（视口很窄）→ 只能压着，挪到最不挡的一侧 */
      if (left < 10) left = Math.min(Math.max(10, cx - cw / 2), Math.max(10, vw - cw - 10));
      var top = cy - ch / 2;
      top = Math.max(10, Math.min(top, vh - 90));
      card.style.left = left + 'px';
      card.style.top = top + 'px';
    }

    /* 已在目标位置附近时 flyTo 不会动地图（也不该等 moveend），直接标记 */
    var cur = map.getCenter();
    /* ★ keepZoom：调用方已经算好了合适的倍率（如 task-flow 的视野自适应
     *   为「跨度大的任务」把地图拉远到 z3/z4），这时**不要**用下面的
     *   `max(zoom, 6)` 把它又拉回来——那样起点会被推出屏幕外。
     *   触发方式：m.keepZoom 为真时沿用当前倍率。 */
    var dgnMatch = (m.id != null && window.TOTK_DUNGEON_LAYER && typeof window.TOTK_DUNGEON_LAYER.getDungeonByMarker === 'function')
      ? window.TOTK_DUNGEON_LAYER.getDungeonByMarker(m.id) : null;
    var tgtZoom = m.keepZoom ? map.getZoom() : Math.max(map.getZoom(), dgnMatch ? (dgnMatch.focusZoom || 7) : 6);
    var near = Math.abs(cur.lat - m.x) < 1 && Math.abs(cur.lng - m.y) < 1
      && map.getZoom() >= tgtZoom;
    if (near) { markNow(); return; }

    map.once('moveend', markNow);
    map.flyTo([m.x, m.y], tgtZoom, { duration: 0.7 });
    /* 兜底：缩放级别相同时 Leaflet 会跳过 moveend */
    setTimeout(markNow, 1200);
  }

  /* catalogs.js 里「防具」分类的 id 列表 */
  var _armorCatCache = null;
  function catalogIdsOfArmor() {
    if (_armorCatCache) return _armorCatCache;
    var out = [];
    (window.TOTK_CATALOGS || []).forEach(function (c) {
      if (c && c.group === '位置' && /^防具/.test(c.name)) out.push(c.id);
    });
    return (_armorCatCache = out);
  }

  /* ---------------- 实时导航入口（V1.8.0，对接 js/live.js 的 LIVENAV） ---------------- */
  function liveNavTo(name, x, y, layer, type) {
    if (window.LIVENAV) {
      LIVENAV.navigate({ name: name, x: x, y: y, layer: layer, type: type || '' });
      return;
    }
    map.flyTo([x, y], 7, { animate: true, duration: 0.8 });
    toast('已定位（实时导航服务未启动，仅移动视角）');
  }

  /* 导航按钮切换：同一目标再次点击 = 停止导航（按钮文案随状态变化） */
  function liveToggleNav(o) {
    if (!window.LIVENAV) {
      map.flyTo([o.x, o.y], 7, { animate: true, duration: 0.8 });
      toast(tr('toast.locatedOffline', '已定位（实时导航服务未启动，仅移动视角）'));
      return;
    }
    var r = LIVENAV.toggleNav(o);
    var nav = $('detailNav');
    if (nav) nav.textContent = (r === 'navigating') ? '停止导航' : '导航';
    var ecNav = $('ecNav');
    if (ecNav) ecNav.textContent = (r === 'navigating') ? '停止导航' : '导航';
  }

  /* ---------------- 问题反馈 ---------------- */
  /* V2.5.0：「? 问题」按钮已按老大要求移除（保留 新增标点/导航/设置） */

  /* ---------------- 显示设置面板（V2.5.0 v4：锚定「设置」按钮上方，标题栏可拖动） ---------------- */
  (function initSettingsPanel() {
    var modal = $('settingsModal');
    if (!modal) return;
    var positioned = false; // 首次打开按按钮位置锚定；拖动后保留位置

    function clamp(v, lo, hi, def) {
      v = parseInt(v, 10);
      if (isNaN(v)) return def;
      return Math.min(hi, Math.max(lo, v));
    }
    function isHexColor(v) { return /^#[0-9a-fA-F]{6}$/.test(v); }

    function anchorToButton() {
      if (modal.dataset.dragged === '1') return;
      if (window.innerWidth <= 720) {
        modal.style.left = '';
        modal.style.top = '';
        modal.style.bottom = '';
        return;
      }
      var anchor = $('vmBottomBtn') || $('navBtn') || $('settingsBtn');
      if (!anchor) return;
      var r = anchor.getBoundingClientRect();
      var modalW = modal.offsetWidth || 320;
      modal.style.left = Math.max(8, Math.min(r.left, window.innerWidth - modalW - 8)) + 'px';
      modal.style.top = 'auto';
      modal.style.bottom = '52px';
    }
    function open() {
      // 三底栏入口互斥：打开设置时收起导航面板与声之记忆面板
      var navPanel = $('navPanel');
      if (navPanel) navPanel.classList.add('hidden');
      var navBtn = $('navBtn');
      if (navBtn) navBtn.classList.remove('active');
      var vmModal = $('vmSettingsModal');
      if (vmModal) vmModal.classList.add('hidden');
      modal.classList.remove('hidden');
      anchorToButton();
      syncUI();
    }
    function close() { modal.classList.add('hidden'); }
    function toggle() { modal.classList.contains('hidden') ? open() : close(); }
    $('settingsBtn').addEventListener('click', function (e) { e.stopPropagation(); toggle(); });
    $('setClose').addEventListener('click', close);
    $('setReset').addEventListener('click', function () {
      SETTINGS.reset();
      state.showNames = true;
      state.showTaskNames = false;
      saveJson(LS_NAMES, true);
      saveJson(LS_TASK_NAMES, false);
      syncNameSwitchUI();
      renderAreas();
      syncNameSwitchUI();
      refreshLabels();
      iconCache = {};
      doneIconCache = {};
      syncUI();
      renderMarkers();
      updateCount();
      if (window.TaskPanel && window.TaskPanel.render) window.TaskPanel.render();
      if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
      toast(tr('toast.settingsReset', '已重置为默认显示设置'));
    });
    document.addEventListener('click', function (e) {
      if (modal.classList.contains('hidden')) return;
      if (modal.contains(e.target)) return;
      if (e.target === $('settingsBtn') || $('settingsBtn').contains(e.target)) return;
      close();
    });

    /* 标题栏拖动（initCardDrag 同款，参考 BOTWmap） */
    (function initSetDrag() {
      var head = $('setHead');
      if (!head) return;
      var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
      function down(e) {
        if (e.target.closest && e.target.closest('.detail-close')) return;
        dragging = true;
        sx = e.clientX; sy = e.clientY;
        var rect = modal.getBoundingClientRect();
        ox = rect.left; oy = rect.top;
      }
      function move(e) {
        if (!dragging) return;
        modal.dataset.dragged = '1';
        modal.style.left = Math.max(0, Math.min(ox + e.clientX - sx, window.innerWidth - modal.offsetWidth)) + 'px';
        modal.style.top = Math.max(0, Math.min(oy + e.clientY - sy, window.innerHeight - 60)) + 'px';
        modal.style.bottom = 'auto';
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
    })();

    function syncUI() {
      syncPresetBtns();
      var ds = $('setDotSize');
      if (ds) ds.value = SETTINGS.dotSize;
      var pk = $('setDotColorPick'), hx = $('setDotColorHex');
      if (pk) pk.value = SETTINGS.dotColor;
      if (hx && document.activeElement !== hx) hx.value = SETTINGS.dotColor;
      var al = $('setDotAlpha');
      if (al) al.value = Math.round(SETTINGS.dotAlpha * 100);
      var wrap = $('setDoneModeBtns');
      if (wrap) wrap.querySelectorAll('.set-opt').forEach(function (b) {
        b.classList.toggle('on', b.dataset.v === SETTINGS.doneMode);
      });
      var subWrap = $('setDoneSubWrap');
      if (subWrap) subWrap.style.display = (SETTINGS.doneMode === 'hide') ? 'block' : 'none';
      if (subWrap && SETTINGS.hideDoneTypes) {
        subWrap.querySelectorAll('.set-pill[data-type]').forEach(function (p) {
          var t = p.dataset.type;
          p.classList.toggle('on', !!SETTINGS.hideDoneTypes[t]);
        });
      }
      var langWrap = $('setLangBtns');
      if (langWrap && window.I18N) {
        var curLang = window.I18N.getLang();
        langWrap.querySelectorAll('.set-opt').forEach(function (b) {
          b.classList.toggle('active', b.dataset.lang === curLang);
        });
      }
      /* V2.6.0：移动轨迹三选项（「清除」是一次性动作，不保持选中态） */
      var trailWrap = $('setTrailBtns');
      if (trailWrap) {
        var trailShow = SETTINGS.trailShow !== false;
        trailWrap.querySelectorAll('.set-opt').forEach(function (b) {
          if (b.dataset.v === 'clear') return;
          b.classList.toggle('active', (b.dataset.v === 'show') === trailShow);
        });
      }
      // 动态防溢出：仅在手动拖动后（bottom:auto）展开溢出时上移卡片，避免与贴底定位 bottom:52px 冲突拉伸高度
      if (!modal.classList.contains('hidden') && modal.dataset.dragged === '1') {
        var bottom = modal.offsetTop + modal.offsetHeight;
        var maxBottom = window.innerHeight - 56;
        if (bottom > maxBottom) {
          modal.style.top = Math.max(8, maxBottom - modal.offsetHeight) + 'px';
          modal.style.bottom = 'auto';
        }
      }
      renderManualProfileUI();
    }

    function renderManualProfileUI() {
      var sel = $('setManualProfileSel');
      if (!sel) return;
      var mp = state.manualProfiles || defaultManualProfiles();
      var cur = getActiveManualProfile();
      var isEn = window.I18N && window.I18N.getLang() === 'en';
      var statsEl = $('setMpStats');
      if (statsEl) {
        var saveObj = state.saveDone || {};
        var saveCnt = Object.keys(saveObj).length;
        var manualCnt = 0;
        Object.keys(cur.done || {}).forEach(function (id) { if (!saveObj[id]) manualCnt++; });
        var totalCnt = Object.keys(state.done || {}).length;
        statsEl.textContent = isEn
          ? ('🟢 Save ' + saveCnt + ' · 🔵 Manual ' + manualCnt + ' · Total ' + totalCnt)
          : ('🟢 存档 ' + saveCnt + ' · 🔵 手动 ' + manualCnt + ' · 合计 ' + totalCnt);
      }
      var html = '';
      Object.keys(mp.profiles).forEach(function (id) {
        var p = mp.profiles[id];
        if (!p) return;
        var nm = (id === 'default' && p.name === '默认方案' && isEn) ? 'Default' : p.name;
        var saveObj2 = state.saveDone || {};
        var cnt = 0;
        Object.keys(p.done || {}).forEach(function (k) { if (!saveObj2[k]) cnt++; });
        html += '<option value="' + esc(id) + '"' + (id === mp.active ? ' selected' : '') + '>' +
          esc(nm) + ' (' + cnt + ')</option>';
      });
      sel.innerHTML = html;
      var delBtn = $('setMpDel');
      if (delBtn) delBtn.disabled = (mp.active === 'default');
    }
    window._syncManualProfileUI = renderManualProfileUI;

    (function bindManualProfileControls() {
      var sel = $('setManualProfileSel');
      if (sel) {
        sel.addEventListener('change', function () {
          var id = sel.value;
          if (!state.manualProfiles || !state.manualProfiles.profiles[id]) return;
          state.manualProfiles.active = id;
          refreshAfterDoneChange(true);
          renderManualProfileUI();
        });
      }
      var btnNew = $('setMpNew');
      if (btnNew) {
        btnNew.addEventListener('click', function () {
          var isEn = window.I18N && window.I18N.getLang() === 'en';
          var nm = window.prompt(isEn ? 'New profile name:' : '请输入新方案名称：', isEn ? 'Profile ' + (Object.keys(state.manualProfiles.profiles).length + 1) : '方案 ' + (Object.keys(state.manualProfiles.profiles).length + 1));
          if (!nm || !nm.trim()) return;
          var id = 'p_' + Date.now();
          state.manualProfiles.profiles[id] = { name: nm.trim().slice(0, 24), done: {}, undone: {} };
          state.manualProfiles.active = id;
          refreshAfterDoneChange(true);
          renderManualProfileUI();
        });
      }
      var btnClr = $('setMpClear');
      if (btnClr) {
        btnClr.addEventListener('click', function () {
          var cur = getActiveManualProfile();
          var isEn = window.I18N && window.I18N.getLang() === 'en';
          if (!window.confirm(isEn ? 'Clear all manual marks in "' + cur.name + '"?' : '确定清空方案「' + cur.name + '」中的所有手动标记？（不影响存档同步进度）')) return;
          cur.done = {};
          cur.undone = {};
          refreshAfterDoneChange(true);
          renderManualProfileUI();
        });
      }
      var btnDel = $('setMpDel');
      if (btnDel) {
        btnDel.addEventListener('click', function () {
          var mp = state.manualProfiles;
          if (!mp || mp.active === 'default') return;
          var cur = getActiveManualProfile();
          var isEn = window.I18N && window.I18N.getLang() === 'en';
          if (!window.confirm(isEn ? 'Delete profile "' + cur.name + '"?' : '确定删除方案「' + cur.name + '」？')) return;
          delete mp.profiles[mp.active];
          mp.active = 'default';
          refreshAfterDoneChange(true);
          renderManualProfileUI();
        });
      }
      var btnExp = $('setMpExport');
      if (btnExp) {
        btnExp.addEventListener('click', function () {
          var mp = state.manualProfiles || defaultManualProfiles();
          var blob = new Blob([JSON.stringify(mp, null, 2)], { type: 'application/json' });
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'totkmap-manual-profiles.json';
          a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
          toast(window.I18N && window.I18N.getLang() === 'en' ? 'Manual profiles exported' : '已导出手动标记方案');
        });
      }
      var btnImp = $('setMpImport'), impFile = $('setMpImportFile');
      if (btnImp && impFile) {
        btnImp.addEventListener('click', function () { impFile.click(); });
        impFile.addEventListener('change', function () {
          var f = impFile.files && impFile.files[0];
          impFile.value = '';
          if (!f) return;
          var reader = new FileReader();
          reader.onload = function () {
            try {
              var parsed = JSON.parse(reader.result);
              if (!parsed || typeof parsed !== 'object' || !parsed.profiles || typeof parsed.profiles !== 'object') {
                throw new Error('invalid');
              }
              state.manualProfiles = {
                active: (parsed.active && parsed.profiles[parsed.active]) ? parsed.active : 'default',
                updatedAt: Date.now(),
                profiles: parsed.profiles
              };
              getActiveManualProfile();
              refreshAfterDoneChange(true);
              renderManualProfileUI();
              toast(window.I18N && window.I18N.getLang() === 'en' ? 'Manual profiles imported' : '已导入手动标记方案');
            } catch (err) {
              toast(window.I18N && window.I18N.getLang() === 'en' ? 'Invalid profile file' : '导入失败：文件格式无效');
            }
          };
          reader.readAsText(f);
        });
      }
    })();

    function redrawAllMarkers() {
      iconCache = {};
      doneIconCache = {};
      if (state.canvasLayer) state.canvasLayer.redraw();
      if (state.matCanvasLayer) state.matCanvasLayer.redraw();
      if (window.TaskPanel && window.TaskPanel.updateSizes) window.TaskPanel.updateSizes();
    }

    function buildIconMatrixTable() {
      var tbody = $('setIconMatrixBody');
      if (!tbody) return;
      var html = '';
      MATRIX_GROUPS.forEach(function (grp) {
        /* 2026-10-28：行名走 I18N.groupOf（与侧栏大分类同一套词条），
           data-grp 仍用中文键——iconMatrix 的存储键不能随语言变，否则切语言会丢设置 */
        var disp = window.I18N ? window.I18N.groupOf(grp) : grp;
        html += '<tr><td>' + esc(disp) + '</td>';
        MATRIX_ZOOMS.forEach(function (z) {
          var val = (iconMatrix[grp] && iconMatrix[grp][z]) || 24;
          html += '<td><input type="number" min="14" max="40" step="2" value="' + val + '" data-grp="' + esc(grp) + '" data-z="' + z + '"></td>';
        });
        html += '</tr>';
      });
      tbody.innerHTML = html;

      tbody.querySelectorAll('input').forEach(function (inp) {
        function commit(val) {
          var g = inp.getAttribute('data-grp');
          var z = Number(inp.getAttribute('data-z'));
          var v = clamp(val, 14, 40, 24);
          if (!iconMatrix[g]) iconMatrix[g] = {};
          iconMatrix[g][z] = v;
          currentIconPreset = 'custom';
          syncPresetBtns();
          saveIconMatrix();
          redrawAllMarkers();
          return v;
        }
        inp.addEventListener('input', function () {
          var val = parseInt(inp.value, 10);
          if (!isNaN(val)) commit(val);
        });
        inp.addEventListener('change', function () {
          var val = parseInt(inp.value, 10);
          inp.value = commit(isNaN(val) ? 24 : val);
        });
      });
    }

    /* 「更多 / 收起」按钮文案（2026-10-28）：跟着展开状态 + 当前语言走。
     * 原来这里写死中文，切英文会漏「收起」。 */
    function syncMoreBtnText() {
      var btn = $('setMoreIconBtn');
      var wrap = $('setIconMatrixWrap');
      if (!btn || !wrap) return;
      var collapsed = wrap.style.display === 'none';
      var zh = collapsed ? '更多' : '收起';
      btn.textContent = window.I18N ? window.I18N.t(collapsed ? 'settings.presetMore' : 'settings.presetCollapse', zh) : zh;
    }

    function syncPresetBtns() {
      var wrap = $('setIconPresetBtns');
      if (!wrap) return;
      wrap.querySelectorAll('.set-opt').forEach(function (b) {
        if (b.classList.contains('set-more-toggle')) return;
        b.classList.toggle('active', b.getAttribute('data-preset') === currentIconPreset);
      });
    }

    function applyPreset(presetName, matrixData) {
      iconMatrix = JSON.parse(JSON.stringify(matrixData));
      currentIconPreset = presetName;
      saveIconMatrix();
      syncPresetBtns();
      buildIconMatrixTable();
      redrawAllMarkers();
    }

    var presetWrap = $('setIconPresetBtns');
    if (presetWrap) {
      presetWrap.querySelectorAll('.set-opt').forEach(function (b) {
        if (b.classList.contains('set-more-toggle')) return;
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-preset');
          if (p === 'compact') applyPreset('compact', PRESET_COMPACT);
          else if (p === 'uniform') applyPreset('uniform', PRESET_UNIFORM);
          else if (p === 'large') applyPreset('large', PRESET_LARGE);
        });
      });
    }

    var moreBtn = $('setMoreIconBtn');
    var matrixWrap = $('setIconMatrixWrap');
    if (moreBtn && matrixWrap) {
      moreBtn.addEventListener('click', function () {
        var isHidden = matrixWrap.style.display === 'none';
        matrixWrap.style.display = isHidden ? 'block' : 'none';
        syncMoreBtnText();
        // modal.classList.toggle('has-matrix', isHidden);
        if (isHidden) buildIconMatrixTable();
      });
    }

    var resetBtn = $('setResetIconMatrix');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        applyPreset('uniform', PRESET_UNIFORM);
      });
    }

    buildIconMatrixTable();
    syncPresetBtns();
    syncMoreBtnText();

    /* 2026-10-28：切语言时刷新本面板里的「动态文案」——
     * 静态按钮（推荐/等大/紧凑/表头/重置）靠 data-i18n 由 I18N.updateDOM() 处理，
     * 但矩阵表格是 JS 拼的、更多/收起按钮文案是 JS 改的，updateDOM 管不到，必须重建。 */
    if (window.I18N) {
      window.I18N.onChange(function () {
        syncMoreBtnText();
        /* 表格即使收着也要重建：DOM 里已经渲染过的行名不会自己变语言，
           等展开时重建会露出一瞬中文（掉字/闪一下），这里无条件重拼。 */
        buildIconMatrixTable();
      });
    }

    /* 定位标记：大小 / 颜色 / 透明度 */
    var dotSize = $('setDotSize');
    if (dotSize) dotSize.addEventListener('change', function () {
      SETTINGS.dotSize = clamp(dotSize.value, 16, 40, 24);
      dotSize.value = SETTINGS.dotSize;
      SETTINGS.save();
    });
    var pick = $('setDotColorPick'), hex = $('setDotColorHex');
    if (pick) pick.addEventListener('input', function () {
      SETTINGS.dotColor = pick.value;
      if (hex) hex.value = pick.value;
      SETTINGS.save();
    });
    if (hex) hex.addEventListener('change', function () {
      var v = hex.value.trim();
      if (!isHexColor(v)) { hex.value = SETTINGS.dotColor; return; }
      SETTINGS.dotColor = v;
      if (pick) pick.value = v;
      SETTINGS.save();
    });
    var alpha = $('setDotAlpha');
    if (alpha) alpha.addEventListener('change', function () {
      SETTINGS.dotAlpha = clamp(alpha.value, 30, 100, 70) / 100;
      alpha.value = Math.round(SETTINGS.dotAlpha * 100);
      SETTINGS.save();
    });

    /* 界面语言切换按钮 */
    var langWrap = $('setLangBtns');
    if (langWrap) {
      langWrap.querySelectorAll('.set-opt').forEach(function (b) {
        b.addEventListener('click', function () {
          var lang = b.dataset.lang;
          if (window.I18N) {
            window.I18N.setLang(lang);
            syncUI();
          }
        });
      });
    }

    /* V2.6.0：玩家移动轨迹 —— 显示 / 隐藏 / 清除（对齐 BOTWmap v1.7.2）
       「清除」是一次性动作：清空已记录的轨迹点，并把显示状态复位为「显示」 */
    var trailWrap = $('setTrailBtns');
    if (trailWrap) {
      trailWrap.querySelectorAll('.set-opt').forEach(function (b) {
        b.addEventListener('click', function () {
          var v = b.dataset.v;
          if (v === 'clear') {
            if (window.LIVENAV && window.LIVENAV.clearTrail) window.LIVENAV.clearTrail();
            SETTINGS.trailShow = true;
            SETTINGS.save();
            syncUI();
            toast(window.I18N && window.I18N.getLang() === 'en' ? 'Trail cleared' : '轨迹已清除');
            return;
          }
          SETTINGS.trailShow = (v === 'show');
          SETTINGS.save();
          syncUI();
          if (window.LIVENAV && window.LIVENAV.refreshTrail) window.LIVENAV.refreshTrail();
        });
      });
    }

    /* 已完成标记：显示 / 隐藏 两按钮 */
    var doneWrap = $('setDoneModeBtns');
    if (doneWrap) doneWrap.querySelectorAll('.set-opt').forEach(function (b) {
      b.addEventListener('click', function () {
        SETTINGS.doneMode = b.dataset.v;
        SETTINGS.save();
        syncUI();
        renderMarkers();
        updateCount();
        if (window.TaskPanel && window.TaskPanel.render) window.TaskPanel.render();
        if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
      });
    });

    /* V2.5.2+：全存档分类细分隐藏胶囊、折叠更多分类与快捷全选/清空 */
    var subWrapEl = $('setDoneSubWrap');
    if (subWrapEl) {
      subWrapEl.querySelectorAll('.set-pill[data-type]').forEach(function (p) {
        p.addEventListener('click', function () {
          var t = p.dataset.type;
          if (!SETTINGS.hideDoneTypes) SETTINGS.hideDoneTypes = Object.assign({}, DEF_HIDE_TYPES);
          SETTINGS.hideDoneTypes[t] = !SETTINGS.hideDoneTypes[t];
          SETTINGS.save();
          p.classList.toggle('on', !!SETTINGS.hideDoneTypes[t]);
          renderMarkers();
          updateCount();
          if (window.TaskPanel && window.TaskPanel.render) window.TaskPanel.render();
          if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
        });
      });
    }
    var moreBtn = $('setDoneMoreBtn');
    var moreBox = $('setDonePillsMore');
    if (moreBtn && moreBox) {
      var updateMoreBtnText = function (open) {
        var key = open ? 'settings.lessCats' : 'settings.moreCats';
        var fb = open ? '收起 ▴' : '更多分类 (12) ▾';
        moreBtn.setAttribute('data-i18n', key);
        moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        moreBtn.textContent = (window.I18N && window.I18N.t) ? window.I18N.t(key, fb) : fb;
      };
      moreBtn.addEventListener('click', function () {
        var open = moreBox.hasAttribute('hidden');
        if (open) moreBox.removeAttribute('hidden');
        else moreBox.setAttribute('hidden', '');
        updateMoreBtnText(open);
      });
    }

    var btnAll = $('setDoneAll');
    if (btnAll) {
      btnAll.addEventListener('click', function () {
        if (!SETTINGS.hideDoneTypes) SETTINGS.hideDoneTypes = {};
        for (var k in DEF_HIDE_TYPES) SETTINGS.hideDoneTypes[k] = true;
        SETTINGS.save();
        syncUI();
        renderMarkers();
        updateCount();
        if (window.TaskPanel && window.TaskPanel.render) window.TaskPanel.render();
        if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
      });
    }

    var btnNone = $('setDoneNone');
    if (btnNone) {
      btnNone.addEventListener('click', function () {
        if (!SETTINGS.hideDoneTypes) SETTINGS.hideDoneTypes = {};
        for (var k in DEF_HIDE_TYPES) SETTINGS.hideDoneTypes[k] = false;
        SETTINGS.save();
        syncUI();
        renderMarkers();
        updateCount();
        if (window.TaskPanel && window.TaskPanel.render) window.TaskPanel.render();
        if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
      });
    }

    syncUI();
  })();

  /* ---------------- 存档同步（《王国之泪》progress.sav） ---------------- */
  function loadSaveSync() {
    var saved = loadJson(LS_SAVE, null);
    if (saved && saved.progress) {
      var p = saved.progress;
      // 旧键迁移：呀哈哈 → 克洛格
      if (p['呀哈哈'] && !p['克洛格']) { p['克洛格'] = p['呀哈哈']; delete p['呀哈哈']; }
      if (p['双倍呀哈哈'] && !p['双倍克洛格']) { p['双倍克洛格'] = p['双倍呀哈哈']; delete p['双倍呀哈哈']; }
      if (p['大世界宝箱'] && !p['宝箱']) { p['宝箱'] = p['大世界宝箱']; delete p['大世界宝箱']; }
      state.save = p;
      state.saveVersion = saved.version || null;
      state.worldXP = saved.worldXP || null;
      state.visitedLocations = Array.isArray(saved.visitedLocations) ? saved.visitedLocations : [];
    }
  }
  /* ---------------- 探索度（V2.6.0 改版） ----------------
   * 对齐 BOTWmap stats 面板：四大组 + 双列紧凑纯数字网格（去掉单薄进度条）。
   * ★ 存档解析器 collect() 实际产出 21 类（V2.7.0 起含官方大世界宝箱），旧版 PROGRESS_ORDER 只列了 9 类，
   *   白白丢掉 6 类 Boss 讨伐 + 地洞/洞穴/井 + 残旧地图 + 设计图石板。
   *   现在按「探索 / 任务 / 收集 / 讨伐」四组全部呈现，数据源不用新增。
   */
  /* ---------------- 探索度看板（PROGRESS_GROUPS 四组实时更新） ----------------
   * 2026-10-27：组顺序按老大要求改成「任务 → 探索 → 收集 → 讨伐」。
   *   任务放第一是因为它会随存档实时变化、最常看；数组顺序即渲染顺序，改这里就够。 */
  var PROGRESS_GROUPS = [
    { key: 'quest', cn: '任务挑战', items: null },
    /* 2026-10-27：图鉴按老大要求当小类挂在「探索」组末尾（一行总数，不拆武器/材料/怪物/动物） */
    { key: 'explore', cn: '基础探索', items: ['神庙', '破魔之根', '鸟望台', '龙之泪', '深穴', '洞窟', '井', '地名发现', '图鉴'] },
    { key: 'collect', cn: '收集要素', items: ['克洛格', '宝箱', '魔犹伊遗失物', '贤者的遗志', '松达告示牌', '残旧的地图', '设计图石板', '左纳乌制造机'] },
    { key: 'hunt', cn: '战斗讨伐', items: ['西诺克斯', '岩石巨人', '巨霸迦马', '方块魔像', '古栗欧克', '莫尔德拉吉克'] }
  ];

  var PROGRESS_TOTALS = {
    '神庙': 152, '破魔之根': 120, '鸟望台': 15, '龙之泪': 12, '深穴': 36, '洞窟': 197, '井': 58,
    '地名发现': 334,
    '图鉴': 509,
    '克洛格': 1000, '宝箱': 1299, '魔犹伊遗失物': 147, '贤者的遗志': 20, '松达告示牌': 81,
    '残旧的地图': 31, '设计图石板': 46, '左纳乌制造机': 30,
    '西诺克斯': 68, '岩石巨人': 90, '巨霸迦马': 40, '方块魔像': 34, '古栗欧克': 14, '莫尔德拉吉克': 4,
    '主线任务': 23, '情节挑战': 66, '神庙挑战': 31, '迷你挑战': 165
  };

  /* 动态计算单项探索进度 [done, total] */
  function getItemProgress(k) {
    var saveObj = state.save ? state.save[k] : null;
    var total = (saveObj && saveObj.total) || PROGRESS_TOTALS[k] || 0;
    var done = saveObj ? saveObj.done : 0;

    if (k === '地名发现') {
      var locTotal = (window.TOTK_LOCATIONS_INDEX && window.TOTK_LOCATIONS_INDEX.length) || 334;
      var locDone = (saveObj && typeof saveObj.done === 'number')
        ? saveObj.done
        : (Array.isArray(state.visitedLocations) ? state.visitedLocations.length : 0);
      return [locDone, locTotal];
    }

    if (k === '克洛格') {
      var sH = state.save ? (state.save['克洛格'] || { done: 0, total: 800 }) : { done: 0, total: 800 };
      var sC = state.save ? (state.save['双倍克洛格'] || { done: 0, total: 100 }) : { done: 0, total: 100 };
      var saveKDone = (sH.done || 0) + (sC.done || 0) * 2;
      var mkKDone = 0;
      if (typeof MARKERS !== 'undefined') {
        var checkedPairs = {};
        for (var i = 0; i < MARKERS.length; i++) {
          var m = MARKERS[i];
          if (m.cat === 73 || m.cat === 96 || m.cat === 118) {
            if (state.done[m.id]) mkKDone++;
          } else if (m.cat === 130 || m.cat === 145 || m.cat === 160) {
            var startId = m.korokStartId || m.id;
            if (!checkedPairs[startId]) {
              checkedPairs[startId] = true;
              if (state.done[m.id] || (m.korokStartId && state.done[m.korokStartId])) {
                mkKDone += 2;
              }
            }
          }
        }
      }
      done = Math.max(saveKDone, mkKDone);
      return [done, 1000];
    }

    if (k === '宝箱' || k === '大世界宝箱') {
      var saveChest = (saveObj && saveObj.done) || (state.save && state.save['宝箱'] && state.save['宝箱'].done) || 0;
      var mkChest = 0;
      if (window.TOTK_CHESTS_OFFICIAL && Array.isArray(window.TOTK_CHESTS_OFFICIAL)) {
        for (var ci = 0; ci < window.TOTK_CHESTS_OFFICIAL.length; ci++) {
          var ch = window.TOTK_CHESTS_OFFICIAL[ci];
          if (ch && state.done[ch.id]) mkChest++;
        }
      } else {
        for (var did in state.done) {
          if (state.done[did] && (/^(chest_|tbox_|c_)/i.test(did))) {
            mkChest++;
          }
        }
      }
      done = Math.max(saveChest, mkChest);
      var totalChest = (window.TOTK_CHESTS_OFFICIAL && window.TOTK_CHESTS_OFFICIAL.length) || 1299;
      return [done, totalChest];
    }


    var mkCatDone = 0;
    if (typeof MARKERS !== 'undefined') {
      for (var j = 0; j < MARKERS.length; j++) {
        var mm = MARKERS[j];
        if (state.done[mm.id]) {
          var cats = window.TOTK_CATALOGS || [];
          for (var ci = 0; ci < cats.length; ci++) {
            if (cats[ci].id === mm.cat) {
              if (cats[ci].name === k || (k === '井' && cats[ci].name.indexOf('井') >= 0)) {
                mkCatDone++;
              }
              break;
            }
          }
        }
      }
    }
    done = Math.max(done, mkCatDone);
    return [done, total];
  }

  /* 任务挑战四档完成数：主线任务 (23), 情节挑战 (66), 神庙挑战 (31), 迷你挑战 (165) */
  function questProgressPairs() {
    var TD = window.TaskData, TDN = window.TaskDone;
    var groups = [
      { key: '主剧情挑战', name: '主线任务', total: 23 },
      { key: '情节挑战', name: '情节挑战', total: 66 },
      { key: '神庙挑战', name: '神庙挑战', total: 31 },
      { key: '迷你挑战', name: '迷你挑战', total: 165 }
    ];
    if (!TD || !TD.tasks) {
      return groups.map(function (g) {
        var title = window.I18N ? window.I18N.t('task.group.' + g.key, g.name) : g.name;
        return [title, 0, g.total];
      });
    }
    return groups.map(function (g) {
      var list = TD.tasks.filter(function (t) { return (t.group || '迷你挑战') === g.key; });
      var done = list.filter(function (t) { return TDN && TDN.isDone(t.key); }).length;
      var tot = list.length || g.total;
      var title = window.I18N ? window.I18N.t('task.group.' + g.key, g.name) : g.name;
      return [title, done, tot];
    });
  }

  function progressGrid(pairs) {
    var rows = '';
    pairs.forEach(function (r, i) {
      var done = r[1] || 0;
      var total = r[2] || 0;
      var isLocRow = !!r[3];
      /* 统一使用完全相同的 .prog-row 结构，不为单个分类另起标签/改字体 */
      rows += '<div class="prog-row' + (i % 2 === 1 ? ' col2' : '') + (isLocRow ? ' prog-row-clickable' : '') + '"' +
        (isLocRow ? ' id="locOpenBtn" role="button" tabindex="0" title="点击查看已发现/未发现地名并定位"' : '') + '>' +
        '<span class="pr-name">' + esc(r[0]) + (isLocRow ? ' »' : '') + '</span>' +
        '<span class="pr-val">' + done + '/' + total + '</span></div>';
    });
    return '<div class="prog-grid">' + rows + '</div>';
  }

  function renderProgress() {
    var list = $('progressList');
    if (!list) return;
    if (!state.save && Object.keys(state.done).length === 0) {
      list.innerHTML = '<div class="progress-empty" data-i18n="progress.empty">' + (window.I18N ? window.I18N.t("progress.empty") : "加载存档后显示探索进度（神庙 / 树根 / 克洛格等收集百分比）") + '</div>';
      return;
    }
    /* 2026-10-27：顶部「存档已同步」提示行已去掉 —— 同步状态由下方「从存档加载进度」
     * 按钮承载（已同步时按钮自身显示「已同步 ✓ 重新加载」），不再重复占一行。 */
    var html = '';
    /* 世界等级（隐藏 XP）极简单行入口 + 距下一阶差值 + 2px 进度条（点击弹出详情卡片） */
    if (state.worldXP && typeof state.worldXP.xp === 'number') {
      var isEnXp = window.I18N && window.I18N.getLang() === 'en';
      var curXp = state.worldXP.xp;
      var xpTitle = isEnXp ? 'World XP' : '世界经验';
      var ths = [0, 3901, 5601, 8101];
      var tIdx = Math.max(0, Math.min(3, state.worldXP.lynelTier || 0));
      var nextNames = isEnXp ? ['', 'Blue', 'White', 'Silver'] : ['', '蓝鬃', '白鬃', '白银'];
      var pct = 100, rightTxt = isEnXp ? 'Silver Max ✓ ›' : '白银已满 ✓ ›';
      if (tIdx < 3) {
        var lo = ths[tIdx], hi = ths[tIdx + 1];
        var diff = Math.max(0, hi - curXp);
        pct = Math.max(2, Math.min(100, Math.round(((curXp - lo) / (hi - lo)) * 100)));
        rightTxt = isEnXp
          ? ('To ' + nextNames[tIdx + 1] + ' -' + diff.toLocaleString() + ' ›')
          : ('距' + nextNames[tIdx + 1] + ' -' + diff.toLocaleString() + ' ›');
      }
      html += '<button type="button" class="wxp-bar" id="wxpOpenBtn">' +
        '<span class="wxp-line">' +
          '<span class="wxp-left">' + xpTitle + ' <span class="wxp-val">' + curXp.toLocaleString() + ' XP</span></span>' +
          '<span class="wxp-hint' + (tIdx >= 3 ? ' max' : '') + '">' + rightTxt + '</span>' +
        '</span>' +
        '<span class="wxp-prog"><span class="wxp-prog-fill' + (tIdx >= 3 ? ' max' : '') + '" style="width:' + pct + '%"></span></span>' +
      '</button>';
    }
    var any = false;
    PROGRESS_GROUPS.forEach(function (g) {
      var pairs = [];
      if (g.items) {
        g.items.forEach(function (k) {
          var prog = getItemProgress(k);
          if (!prog || !prog[1]) return;
          var dispName = window.I18N ? window.I18N.catOf(k) : k;
          if (k === '地名发现' && window.I18N && window.I18N.getLang() === 'en') dispName = 'Locations';
          pairs.push([dispName, prog[0], prog[1], k === '地名发现']);
        });
      } else {
        pairs = questProgressPairs();
      }
      if (!pairs.length) return;
      any = true;
      var gDone = 0, gTotal = 0;
      pairs.forEach(function (r) { gDone += (r[1] || 0); gTotal += (r[2] || 0); });
      var gPct = gTotal > 0 ? Math.round((gDone / gTotal) * 100) : 0;
      if (gTotal > 0 && gDone < gTotal && gPct === 100) gPct = 99;
      if (gTotal > 0 && gDone > 0 && gPct === 0) gPct = 1;
      var title = window.I18N ? window.I18N.t('progress.group.' + g.key, g.cn) : g.cn;
      /* .prog-group 是给「组与组之间加分割线」用的包裹层（CSS 用 .prog-group + .prog-group 画线），
         只加边框不加内边距，组距保持原样 */
      html += '<div class="prog-group">' +
        '<div class="prog-group-title' + (gTotal > 0 && gDone >= gTotal ? ' done' : '') + '">' +
          '<span class="pgt-name">' + esc(title) + '</span>' +
          '<span class="pgt-pct">' + gPct + '%</span>' +
        '</div>' + progressGrid(pairs) + '</div>';
    });
    list.innerHTML = any ? html : ('<div class="progress-empty" data-i18n="progress.noData">' + (window.I18N ? window.I18N.t('progress.noData') : '存档中无可同步类别') + '</div>');
    var wxpBtn = $('wxpOpenBtn');
    if (wxpBtn) wxpBtn.addEventListener('click', openWorldXpModal);
    var locBtn = $('locOpenBtn');
    if (locBtn) locBtn.addEventListener('click', openLocationsModal);
  }

  /* 地名发现详情弹窗（336 处 IsVisitLocation.*，支持未发现/已发现 + 层级筛选 + 搜索 + 一键切层定位） */
  function openLocationsModal() {
    var list = window.TOTK_LOCATIONS_INDEX || [];
    if (!list.length) { toast(tr('toast.locIndexMissing', '地名索引尚未加载')); return; }
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    var visitedSet = new Set(Array.isArray(state.visitedLocations) ? state.visitedLocations : []);
    var doneCnt = 0;
    for (var i = 0; i < list.length; i++) if (visitedSet.has(list[i].h)) doneCnt++;
    var totalCnt = list.length;
    var pct = totalCnt > 0 ? ((doneCnt / totalCnt) * 100).toFixed(1) : '0.0';

    var el = $('locModal');
    if (!el) {
      el = document.createElement('div');
      el.id = 'locModal';
      el.className = 'adv-overlay hidden';
      document.body.appendChild(el);
      el.addEventListener('click', function (e) { if (e.target === el) el.classList.add('hidden'); });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && el && !el.classList.contains('hidden')) el.classList.add('hidden');
      });
    }

    var filterStatus = (doneCnt > 0 && doneCnt < totalCnt) ? 'missing' : 'all';
    var filterLayer = 'all';
    var query = '';

    function layerLabel(ly) {
      if (isEn) return ly === 20 ? 'Sky' : (ly === 19 ? 'Depths' : 'Surface');
      return ly === 20 ? '天空' : (ly === 19 ? '地底' : '地上');
    }

    function renderList() {
      var box = $('locModalList');
      var countEl = $('locModalCount');
      if (!box) return;
      var q = query.trim().toLowerCase();
      var rows = [];
      for (var j = 0; j < list.length; j++) {
        var it = list[j];
        var isDone = visitedSet.has(it.h);
        if (filterStatus === 'missing' && isDone) continue;
        if (filterStatus === 'done' && !isDone) continue;
        if (filterLayer !== 'all' && String(it.layer) !== filterLayer) continue;
        if (q && (it.zh || '').toLowerCase().indexOf(q) === -1 && (it.en || '').toLowerCase().indexOf(q) === -1) continue;
        rows.push({ it: it, done: isDone });
      }
      if (countEl) {
        countEl.textContent = isEn ? ('Showing ' + rows.length) : ('共 ' + rows.length + ' 处');
      }
      if (!rows.length) {
        box.innerHTML = '<div class="loc-empty">' + (isEn ? 'No matching locations' : '没有符合条件的地名') + '</div>';
        return;
      }
      box.innerHTML = rows.map(function (r, idx) {
        var nm = (isEn && r.it.en) ? r.it.en : (r.it.zh || r.it.en);
        var cls = 'loc-item' + (r.done ? ' done' : '');
        return '<button type="button" class="' + cls + '" data-loc-idx="' + idx + '">' +
          '<span class="loc-status">' + (r.done ? '✓' : '○') + '</span>' +
          '<span class="loc-name">' + esc(nm) + '</span>' +
          '<span class="loc-layer ly-' + r.it.layer + '">' + layerLabel(r.it.layer) + '</span>' +
        '</button>';
      }).join('');
      Array.prototype.forEach.call(box.querySelectorAll('[data-loc-idx]'), function (btn) {
        btn.addEventListener('click', function () {
          var idx = parseInt(btn.getAttribute('data-loc-idx'), 10);
          var picked = rows[idx];
          if (!picked) return;
          var loc = picked.it;
          var nm = (isEn && loc.en) ? loc.en : (loc.zh || loc.en);
          el.classList.add('hidden');
          gotoMarker({ x: loc.lat, y: loc.lng, layer: loc.layer, cat: null, name: nm });
        });
      });
    }

    el.innerHTML =
      '<div class="wxp-dialog loc-dialog" role="dialog" aria-modal="true">' +
        '<div class="wxp-mhead">' +
          '<span class="wxp-mtitle">' + (isEn ? 'Visited Locations' : '地名发现（地图探索度）') + '</span>' +
          '<button type="button" class="detail-close" id="locModalClose" title="' + (isEn ? 'Close' : '关闭') + '">×</button>' +
        '</div>' +
        '<div class="wxp-mbody">' +
          '<div class="wxp-summary">' +
            '<div class="wxp-sum-top">' +
              '<span class="wxp-sum-num">' + doneCnt + ' / ' + totalCnt + ' <small>(' + pct + '%)</small></span>' +
              '<span class="loc-count-badge" id="locModalCount"></span>' +
            '</div>' +
            '<div class="wxp-sum-sub">' + (isEn ? 'Each location counts 0.04% toward map completion (~2,500 items total).' : '每发现 1 处地名计入官方地图探索度 0.04%（总计约 2,500 项，点击可定位）') + '</div>' +
            '<label class="loc-toggle"><input type="checkbox" id="locHlToggle"' + (isLocHighlightOn() ? ' checked' : '') + '><span>' + (isEn ? 'Highlight undiscovered names on map (amber + dashed underline)' : '在地图上高亮未发现地名（亮金文字 + 虚线下划线）') + '</span></label>' +
          '</div>' +
          '<div class="loc-controls">' +
            '<div class="loc-pills" id="locStatusPills">' +
              '<button type="button" data-st="missing"' + (filterStatus === 'missing' ? ' class="active"' : '') + '>' + (isEn ? 'Missing' : '未发现') + '</button>' +
              '<button type="button" data-st="done"' + (filterStatus === 'done' ? ' class="active"' : '') + '>' + (isEn ? 'Found' : '已发现') + '</button>' +
              '<button type="button" data-st="all"' + (filterStatus === 'all' ? ' class="active"' : '') + '>' + (isEn ? 'All' : '全部') + '</button>' +
            '</div>' +
            '<div class="loc-pills" id="locLayerPills">' +
              '<button type="button" data-ly="all" class="active">' + (isEn ? 'All' : '全层') + '</button>' +
              '<button type="button" data-ly="18">' + (isEn ? 'Surface' : '地上') + '</button>' +
              '<button type="button" data-ly="20">' + (isEn ? 'Sky' : '天空') + '</button>' +
              '<button type="button" data-ly="19">' + (isEn ? 'Depths' : '地底') + '</button>' +
            '</div>' +
          '</div>' +
          '<input type="search" class="loc-search" id="locSearchInput" placeholder="' + (isEn ? 'Search location name...' : '搜索地名（中/英文）...') + '" autocomplete="off">' +
          '<div class="loc-list" id="locModalList"></div>' +
        '</div>' +
      '</div>';

    el.classList.remove('hidden');
    var clsBtn = $('locModalClose');
    if (clsBtn) clsBtn.addEventListener('click', function () { el.classList.add('hidden'); });
    var hlChk = $('locHlToggle');
    if (hlChk) hlChk.addEventListener('change', function () {
      setLocHighlightOn(hlChk.checked);
      renderAreas();
    });
    var sInput = $('locSearchInput');
    if (sInput) sInput.addEventListener('input', function () { query = sInput.value || ''; renderList(); });
    Array.prototype.forEach.call(el.querySelectorAll('#locStatusPills button'), function (b) {
      b.addEventListener('click', function () {
        filterStatus = b.getAttribute('data-st');
        Array.prototype.forEach.call(el.querySelectorAll('#locStatusPills button'), function (x) { x.classList.toggle('active', x === b); });
        renderList();
      });
    });
    Array.prototype.forEach.call(el.querySelectorAll('#locLayerPills button'), function (b) {
      b.addEventListener('click', function () {
        filterLayer = b.getAttribute('data-ly');
        Array.prototype.forEach.call(el.querySelectorAll('#locLayerPills button'), function (x) { x.classList.toggle('active', x === b); });
        renderList();
      });
    });
    renderList();
  }

  function openWorldXpModal() {
    if (!state.worldXP || typeof state.worldXP.xp !== 'number') return;
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    var curXp = state.worldXP.xp;
    var tIdx = Math.max(0, Math.min(3, state.worldXP.lynelTier || 0));
    var tierNames = isEn ? ['Red-Maned', 'Blue-Maned', 'White-Maned', 'Silver'] : ['红鬃', '蓝鬃', '白鬃', '白银'];
    var tierCls = ['lv-red', 'lv-blue', 'lv-white', 'lv-silver'];
    var nextTxt = state.worldXP.nextThreshold
      ? (isEn ? ('Next Lynel tier: ' + state.worldXP.nextThreshold.toLocaleString() + ' XP')
              : ('距下一阶人马还差 ' + Math.max(0, state.worldXP.nextThreshold - curXp).toLocaleString() + ' XP（阈值 ' + state.worldXP.nextThreshold.toLocaleString() + '）'))
      : (isEn ? 'Max Lynel tier reached (Silver)' : '已达最高可升阶人马等级（白银莱尼尔）');

    var rows = isEn ? [
      ['1,201 / 1,734', 'Early weapons unlock White/Blue & Gold modifiers', curXp >= 1734],
      ['3,901', '9 Scalable Lynels upgrade → Blue-Maned Lynel', curXp >= 3901],
      ['5,000+', 'Royal / Royal Guard Gold mods & 5-Shot Savage Lynel Bow', curXp >= 5000],
      ['5,601', '9 Scalable Lynels upgrade → White-Maned Lynel', curXp >= 5601],
      ['8,101', '9 Scalable Lynels upgrade → Silver Lynel', curXp >= 8101],
      ['14,001', 'Top-tier shield Gold modifier cap (e.g. Royal Guard Shield)', curXp >= 14001]
    ] : [
      ['1,201 / 1,734', '早期武器依次解锁白/蓝词条与金色词条', curXp >= 1734],
      ['3,901', '全图 9 只可升阶人马 → 蓝鬃莱尼尔', curXp >= 3901],
      ['5,000+', '王族/近卫金色词条、兽神弓五连发陆续解锁', curXp >= 5000],
      ['5,601', '全图 9 只可升阶人马 → 白鬃莱尼尔', curXp >= 5601],
      ['8,101', '全图 9 只可升阶人马 → 白银莱尼尔', curXp >= 8101],
      ['14,001', '顶级盾牌金色词条上限（如近卫盾）', curXp >= 14001]
    ];
    var rowsHtml = rows.map(function (r) {
      return '<div class="wxp-mrow' + (r[2] ? ' hit' : '') + '">' +
        '<span class="wxp-mmark">' + (r[2] ? '✓' : '○') + '</span>' +
        '<span class="wxp-mxp">' + r[0] + '</span>' +
        '<span class="wxp-mdesc">' + r[1] + '</span>' +
      '</div>';
    }).join('');

    var tipsHtml = isEn ? (
      '<ul>' +
        '<li><b>Defeat Strong Enemies &amp; Bosses</b>: Counts up to first <b>10 kills</b> per enemy variant (Lynels 50–80 XP, Frox / Molduga / Gloom Spawn / Silver enemies 30–70 XP); Dungeon Bosses count up to <b>2 kills</b> (100 XP each). Low-tier enemies (Chuchu, Keese, Red/Blue Bokoblin) give 0 XP.</li>' +
        '<li><b>Combat Skill Bonuses (2× XP!)</b>: Defeating an enemy with <b>Flurry Rush (Bullet Time)</b> or <b>Perfect Parry</b> grants an extra <b>+100% XP</b> (up to 10× per variant); <b>Headshot</b> or <b>No-Damage kill</b> grants <b>+50% XP</b> (up to 20× per variant).</li>' +
        '<li><b>Why Base XP</b>: Save files only record kill counts, not skill bonuses — your actual in-game XP is always ≥ this number.</li>' +
      '</ul>'
    ) : (
      '<ul>' +
        '<li><b>击杀高阶怪物与 Boss</b>：每种怪物最多计前 <b>10 次</b>击杀（红/蓝/白鬃人马 50/60/80 分，白银怪/瘴气魔/莫尔德拉吉克/巨霸迦马 30~70 分）；神殿 Boss 每种计前 <b>2 次</b>（100 分/次）。丘丘、蝙蝠、红/蓝波克布林等低阶怪 0 分。</li>' +
        '<li><b>战斗技巧翻倍加分</b>：触发<b>林克时间（完美回避）或盾反</b>击杀额外 <b>+100%（翻倍，每种怪上限 10 次）</b>；<b>爆头或无伤击杀</b>额外 <b>+50%（上限 20 次）</b>。</li>' +
        '<li><b>关于「保底分」</b>：存档仅统计击杀次数、未记录林克时间等技巧加分，游戏内实际隐藏经验只会 <b>≥ 此数值</b>。</li>' +
      '</ul>'
    );

    var el = $('wxpModal');
    if (!el) {
      el = document.createElement('div');
      el.id = 'wxpModal';
      el.className = 'adv-overlay hidden';
      document.body.appendChild(el);
      el.addEventListener('click', function (e) { if (e.target === el) el.classList.add('hidden'); });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && el && !el.classList.contains('hidden')) el.classList.add('hidden');
      });
    }
    el.innerHTML =
      '<div class="wxp-dialog" role="dialog" aria-modal="true">' +
        '<div class="wxp-mhead">' +
          '<span class="wxp-mtitle">' + (isEn ? 'World Experience (Hidden XP)' : '世界经验（隐藏 XP）') + '</span>' +
          '<button type="button" class="detail-close" id="wxpModalClose" title="' + (isEn ? 'Close' : '关闭') + '">×</button>' +
        '</div>' +
        '<div class="wxp-mbody">' +
          '<div class="wxp-summary">' +
            '<div class="wxp-sum-top">' +
              '<span class="wxp-sum-num">' + (isEn ? 'Base XP ≥ ' : '当前保底 ≥ ') + '<b>' + curXp.toLocaleString() + '</b> XP</span>' +
              '<span class="ec-lv-badge ' + tierCls[tIdx] + '">' + (isEn ? ('Scalable Lynel: ' + tierNames[tIdx]) : ('可升阶人马：' + tierNames[tIdx])) + '</span>' +
            '</div>' +
            '<div class="wxp-sum-sub">' + nextTxt + '</div>' +
          '</div>' +
          '<div class="wxp-msec-title">' + (isEn ? 'Monster Scaling & Weapon Modifier Milestones' : '怪物升阶与武器词条里程碑') + '</div>' +
          '<div class="wxp-mlist">' + rowsHtml + '</div>' +
          '<div class="wxp-msec-title">' + (isEn ? 'How to Gain World XP Faster' : '如何获取与快速提升世界经验') + '</div>' +
          '<div class="wxp-mtips">' + tipsHtml + '</div>' +
        '</div>' +
      '</div>';
    el.classList.remove('hidden');
    var clsBtn = $('wxpModalClose');
    if (clsBtn) clsBtn.addEventListener('click', function () { el.classList.add('hidden'); });
  }

  /* 存档按钮文案（跟随 state.save）—— 2026-10-27 单独抽出：
     I18N.updateDOM() 会按 data-i18n="save.loadBtn" 把按钮重新写成「从存档加载进度…」，
     不看同步状态，导致「已同步的按钮在切英文后显示成未加载」。语言切换回调里补调一次。 */
  function updateSaveBtnLabel() {
    var btn = $('saveSyncBtn');
    if (!btn) return;
    if (!state.save) {
      btn.textContent = window.I18N ? window.I18N.t('save.loadBtn') : '📂 从存档加载进度…';
      return;
    }
    /* 导航自动同步（带槽位）与手动加载（无槽位）文案不同，口径在 serverSaveSlot */
    if (serverSaveSlot) {
      btn.textContent = (window.I18N ? window.I18N.t('save.autoSynced') : '存档自动同步 ✓') + ' (slot_' + serverSaveSlot + ')';
      return;
    }
    btn.textContent = window.I18N ? window.I18N.t('save.synced') : '存档已同步 ✓';
  }

  /* 自动同步（2026-10-28 方案 A，对齐 BOTWmap）：核心不解析存档，只把 progress.sav
   * 的字节递过来，由前端这里复刻「手动加载」的完整流程。
   * ★ 好处：图鉴这类新增统计项只要写进 save-parser.js 的 collect()，自动同步立刻就有，
   *   不需要改 Go 核心重新编译（此前 counts 由 Go 算，Go 不认识的项永远是 0）。
   * slot 来自 /save 响应头 X-Save-Slot（如 slot_00），仅用于按钮文案。 */
  function applyAutoSave(parsed, progress, slot) {
    if (!parsed || !parsed.ok || !progress) return;
    state.save = progress;
    state.saveVersion = (parsed.version || '') + ' · 服务端自动同步';
    state.worldXP = (window.TOTKSaveParser && TOTKSaveParser.calcWorldXP) ? TOTKSaveParser.calcWorldXP(parsed) : null;
    var locRes = (window.TOTKSaveParser && TOTKSaveParser.collectLocationsVisited) ? TOTKSaveParser.collectLocationsVisited(parsed) : null;
    state.visitedLocations = locRes ? locRes.visitedHashes : [];
    var m = String(slot || '').match(/slot_(\d+)/);
    serverSaveSlot = m ? m[1] : '';
    try { saveJson(LS_SAVE, { version: parsed.version, progress: progress, worldXP: state.worldXP, visitedLocations: state.visitedLocations }); } catch (e) {}
    applySavePointDone(parsed);   /* 复刻手动路径：全量标点打勾 + 任务完成态 */
    if (window.TOTK_DUNGEON_LAYER && window.TOTK_DUNGEON_LAYER.syncFromSave) {
      window.TOTK_DUNGEON_LAYER.syncFromSave(parsed);
    }
    renderProgress();
    renderAreas();
    buildCatalogPanel();
    updateCount();
    updateSaveBtnLabel();         /* 不 toast：自动同步按 5%/次 静默刷 */
  }

  function applySaveSync(silent) {
    var btn = $('saveSyncBtn');
    serverSaveSlot = '';
    updateSaveBtnLabel();
    btn.classList.toggle('busy', false);
    buildCatalogPanel();
    updateCount();
    renderProgress();
    renderAreas();
    if (!silent) {
      toast(state.save
        ? tr('toast.saveSynced', '存档已同步：{0}，共 {1} 类完成数', [state.saveVersion || '', Object.keys(state.save).length])
        : tr('toast.saveRemoved', '已移除存档同步'));
    }
  }

  $('saveSyncBtn').addEventListener('click', function () {
    $('saveFileInput').click();
  });

  /* 帮助：悬停气泡 + 点击打开帮助弹窗（参考 BOTWmap 设计） */
  var suHelp = $('suHelp');
  var suTip = $('suTip');
  var helpBox = $('helpBox');
  if (suHelp && suTip) {
    var showTip = function () { suTip.classList.remove('hidden'); };
    var hideTip = function () { suTip.classList.add('hidden'); };
    suHelp.addEventListener('mouseenter', showTip);
    suHelp.addEventListener('mouseleave', hideTip);
    suHelp.addEventListener('focus', showTip);
    suHelp.addEventListener('blur', hideTip);
    suHelp.addEventListener('click', function (e) {
      e.stopPropagation();
      hideTip();
      /* 老大 2026-10-28 定：点击弹出帮助面板，再次点击关闭（toggle） */
      if (helpBox) {
        if (helpBox.classList.contains('hidden')) helpBox.classList.remove('hidden');
        else helpBox.classList.add('hidden');
      }
    });
    document.addEventListener('click', function (e) {
      if (helpBox && !e.target.closest('#helpBox') && !e.target.closest('#suHelp')) {
        helpBox.classList.add('hidden');
      }
      if (!e.target.closest('.su-help-wrap')) hideTip();
    });
    var hbClose = $('hbClose');
    if (hbClose) hbClose.addEventListener('click', function () { helpBox.classList.add('hidden'); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && helpBox && !helpBox.classList.contains('hidden')) {
        helpBox.classList.add('hidden');
      }
    });

    /* 地底洁净武器机制弹窗关闭与地面腐朽武器直达事件 */
    var swhBox = $('shadowWeaponHelpBox');
    var swhClose = $('swHelpClose');
    if (swhClose && swhBox) {
      swhClose.addEventListener('click', function () { swhBox.classList.add('hidden'); });
      document.addEventListener('click', function (e) {
        if (!swhBox.classList.contains('hidden') && !e.target.closest('#shadowWeaponHelpBox') && !e.target.closest('#ecSwHelpBtn')) {
          swhBox.classList.add('hidden');
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !swhBox.classList.contains('hidden')) swhBox.classList.add('hidden');
      });
      /* 点击地面腐朽武器直达链接：关闭弹层 -> gotoMarker 跨层直达 -> 弹出探索卡片 */
      swhBox.addEventListener('click', function (e) {
        var link = e.target.closest('.sw-locate-link');
        if (!link) return;
        var mId = parseInt(link.getAttribute('data-id'), 10);
        if (!mId) return;
        var targetMarker = window.TOTK_MARKERS ? window.TOTK_MARKERS.find(function (x) { return x.id === mId; }) : null;
        if (!targetMarker) return;
        swhBox.classList.add('hidden');
        gotoMarker(targetMarker);
        state.current = targetMarker;
        var catObj = catById(targetMarker.layer, targetMarker.cat);
        showExploreCard({
          name: targetMarker.name || targetMarker.full,
          cat: catObj ? catObj.name : '武器',
          desc: targetMarker.desc || '',
          m: targetMarker,
          isDone: !!state.done[targetMarker.id],
          reposition: true
        });
        var mName = (window.I18N && window.I18N.nameOf(targetMarker)) || targetMarker.name;
        toast((window.I18N && window.I18N.getLang() === 'en') ? ('Located: ' + mName) : ('已定位地面武器：' + mName));
      });
    }
  }

  /* 拖拽 progress.sav 到面板 */
  var panelEl = $('panel');
  panelEl.addEventListener('dragover', function (e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  panelEl.addEventListener('drop', function (e) {
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && /\.sav$/i.test(f.name)) {
      handleSaveFile(f);
    } else if (f) {
      toast(tr('toast.saveDropHint', '请把《王国之泪》的 progress.sav 文件拖进来'));
    }
  });

  /* 统一存档文件处理入口（按钮选择 / 拖拽共用） */
  function handleSaveFile(file) {
    var btn = $('saveSyncBtn');
    btn.classList.add('busy');
    btn.textContent = tr('toast.saveParsing', '解析中…');
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var parsed = TOTKSaveParser.parse(e.target.result);
        if (!parsed.ok) { toast(tr('toast.saveFail', '同步失败：{0}', [parsed.error])); btn.classList.remove('busy'); btn.textContent = tr('toast.saveSyncBtn', '同步存档'); return; }
        var progress = TOTKSaveParser.collect(parsed);
        state.save = progress;
        state.saveVersion = parsed.version;
        state.worldXP = (TOTKSaveParser.calcWorldXP) ? TOTKSaveParser.calcWorldXP(parsed) : null;
        var locResM = (TOTKSaveParser.collectLocationsVisited) ? TOTKSaveParser.collectLocationsVisited(parsed) : null;
        state.visitedLocations = locResM ? locResM.visitedHashes : [];
        saveJson(LS_SAVE, { version: parsed.version, progress: progress, worldXP: state.worldXP, visitedLocations: state.visitedLocations });
        /* V1.8.0 M3: 可逐点映射类别（鸟望台/龙之泪/魔犹伊）以存档为准写入 state.done */
        applySavePointDone(parsed);
        if (window.TOTK_DUNGEON_LAYER && window.TOTK_DUNGEON_LAYER.syncFromSave) {
          window.TOTK_DUNGEON_LAYER.syncFromSave(parsed);
        }
        applySaveSync();
      } catch (err) {
        toast(tr('toast.saveFail', '同步失败：{0}', [err.message]));
        btn.classList.remove('busy');
        btn.textContent = tr('toast.saveSyncBtn', '同步存档');
      }
    };
    reader.onerror = function () {
      toast(tr('toast.saveReadFail', '读取存档文件失败'));
      btn.classList.remove('busy');
      btn.textContent = tr('toast.saveSyncBtn', '同步存档');
    };
    reader.readAsArrayBuffer(file);
  }


  $('saveFileInput').addEventListener('change', function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    handleSaveFile(file);
  });

  /* ---------------- 事件绑定 ---------------- */
  var aoTimer = null;
  map.on('moveend zoomend', function () {
    refreshLabels(); updateAreas();
    dodgeExploreCardIfNeeded();
    if (aoTimer) clearTimeout(aoTimer);
    aoTimer = setTimeout(function () {
      avoidOverlap();
      setTimeout(avoidOverlap, 450);   // 动画中再跑
      setTimeout(avoidOverlap, 1200);  // 完全稳定后最终兜底
    }, 80);
  });

  /* ---------------- 初始化 ---------------- */
  loadDone();
  /* 首次打开默认状态初始化（自定义标点已下线清理） */
  loadSaveSync();
  loadSelected();          // 先取回各层分类选择，selectDefault() 才能判断"本层选过没"

  var savedLayer = loadJson(LS_LAYER, null);
  var validLayers = LAYERS.map(function (l) { return l.id; });
  if (savedLayer && validLayers.indexOf(savedLayer) >= 0) state.layer = savedLayer;
  var savedNames = loadJson(LS_NAMES, null);
  if (savedNames !== null) state.showNames = !!savedNames;
  var savedTaskNames = loadJson(LS_TASK_NAMES, null);
  if (savedTaskNames !== null) state.showTaskNames = !!savedTaskNames;
  syncNameSwitchUI();

  // 初始图层按钮状态
  Array.prototype.forEach.call($('layerSwitch').querySelectorAll('button'), function (b) {
    b.classList.toggle('active', Number(b.getAttribute('data-layer')) === state.layer);
  });

  // 移动端默认收起面板，优先展示地图
  if (window.innerWidth <= 720) {
    $('panel').classList.add('collapsed');
  }
  syncPanelToggleIcon();

  // 多语言 I18N 联动监听 + 底栏快捷语言切换
  function syncLangQuickBtn() {
    var b = $('langQuickBtn');
    if (!b) return;
    b.textContent = (window.I18N && window.I18N.getLang() === 'en') ? '中' : 'EN';
  }
  var _langQuickBtn = $('langQuickBtn');
  if (_langQuickBtn) {
    _langQuickBtn.addEventListener('click', function () {
      if (!window.I18N) return;
      window.I18N.setLang(window.I18N.getLang() === 'en' ? 'zh' : 'en');
    });
  }
  syncLangQuickBtn();

  // 全局 Escape 关闭顶层卡片/浮层（不抢占自带 Escape 处理的弹窗）
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var skipIds = ['advSettingsModal', 'helpBox', 'shadowWeaponHelpBox', 'feedbackBox', 'locModal', 'wxpModal', 'taskCard'];
    for (var si = 0; si < skipIds.length; si++) {
      var sk = $(skipIds[si]);
      if (sk && !sk.classList.contains('hidden')) return;
    }
    if (document.querySelector('.tk-pick:not(.hidden)')) return;
    var imgPrev = $('imgPreview');
    if (imgPrev && !imgPrev.classList.contains('hidden')) { imgPrev.classList.add('hidden'); return; }
    var clBox = $('changelogBox');
    if (clBox && !clBox.classList.contains('hidden')) {
      clBox.classList.add('hidden');
      try { localStorage.setItem('totkmap_seen_ver', VERSION); } catch (_) {}
      return;
    }
    var mir = $('mirrorPanel');
    if (mir && !mir.classList.contains('hidden')) {
      if (window.LIVENAV && typeof window.LIVENAV.hideMirror === 'function') window.LIVENAV.hideMirror();
      else mir.classList.add('hidden');
      return;
    }
    var setM = $('settingsModal');
    if (setM && !setM.classList.contains('hidden')) { setM.classList.add('hidden'); return; }
    var vmM = $('vmSettingsModal');
    if (vmM && !vmM.classList.contains('hidden')) { vmM.classList.add('hidden'); return; }
    var ec = $('exploreCard');
    if (ec && !ec.classList.contains('hidden')) { ec.classList.add('hidden'); state.current = null; return; }
    var dt = $('detail');
    if (dt && !dt.classList.contains('hidden')) { dt.classList.add('hidden'); state.current = null; state.openDetailRefresh = null; return; }
  });

  if (window.I18N) {
    window.I18N.onChange(function () {
      syncLangQuickBtn();
      buildCatalogPanel();
      updateCount();
      updateLayerCount();
      renderProgress();
      updateSaveBtnLabel();   /* 存档按钮文案按同步状态重刷，别被 updateDOM 打回「从存档加载进度…」 */
      if (typeof buildMatPanel === 'function') buildMatPanel();
      if (typeof renderAreas === 'function') renderAreas();
      if (typeof renderMarkers === 'function') renderMarkers();
      if (window.TaskPanel && typeof window.TaskPanel.refresh === 'function') {
        window.TaskPanel.refresh();
      }
      if (window.TaskCard && window.TaskCard.current && window.TaskCard.current()) {
        window.TaskCard.open(window.TaskCard.current());
      }
      refreshOpenCard();
      var dt = $('detail');
      if (dt && !dt.classList.contains('hidden') && typeof state.openDetailRefresh === 'function') {
        state.openDetailRefresh();
      }
    });
    window.I18N.updateDOM();
  }

  setTileLayer(state.layer);
  selectDefault();
  buildCatalogPanel();
  renderAreas();
  initAreaOverlays();
  renderMarkers();
  updateCount();
  map.setView(CENTER, 3);

  /* 移动端横屏/视口变化自适应：解决转屏后 Canvas 畸变与地名错位 */
  function onViewportResize() {
    if (map) {
      map.invalidateSize();
      if (typeof refreshLabels === 'function') refreshLabels();
      if (typeof updateAreas === 'function') updateAreas();
      if (state.canvasLayer && typeof state.canvasLayer.redraw === 'function') {
        state.canvasLayer.redraw();
      }
      if (state.matCanvasLayer && typeof state.matCanvasLayer.redraw === 'function') {
        state.matCanvasLayer.redraw();
      }
    }
  }
  window.addEventListener('resize', onViewportResize);
  window.addEventListener('orientationchange', function () {
    setTimeout(onViewportResize, 150);
    setTimeout(onViewportResize, 450);
  });

  // 存档同步按钮初始状态
  applySaveSync(true);

  /* V2.6.0：探索度「任务」组依赖 task-data.js —— 它在 app.js 之后才加载，
     所以初始化那次 renderProgress() 拿不到任务数据，任务组会整组缺失。
     这里等任务数据就绪后补渲染一次（轮询上限 3s：任务板块若被下线也不会空转）。 */
  (function waitTaskData(n) {
    if (window.TaskData && window.TaskData.tasks && window.TaskData.tasks.length) {
      renderProgress();
      return;
    }
    if (n <= 0) return;
    setTimeout(function () { waitTaskData(n - 1); }, 100);
  })(30);

  /* ============================================================
     V1.8.0 M3：独立探索卡片 + 探索队列桥接（材料卡片体系保持原样）
     ============================================================ */
  /* 统一设置单个标点的完成状态（写入当前激活手动方案，再与存档层合并；含宝箱↔装备双向联动） */
  function setMarkerDoneState(doneId, isDone) {
    var cur = getActiveManualProfile();
    var allIds = [doneId];
    if (window.TOTK_CHEST_TO_EQUIP && window.TOTK_CHEST_TO_EQUIP[doneId]) {
      var eqs = window.TOTK_CHEST_TO_EQUIP[doneId];
      for (var ei = 0; ei < eqs.length; ei++) allIds.push(eqs[ei]);
    }
    var revChests = getEquipToChestMap()[String(doneId)];
    if (revChests) {
      for (var ci = 0; ci < revChests.length; ci++) allIds.push(revChests[ci]);
    }
    for (var ai = 0; ai < allIds.length; ai++) {
      var tid = allIds[ai];
      if (isDone) {
        cur.done[tid] = true;
        delete cur.undone[tid];
      } else {
        delete cur.done[tid];
        if (state.saveDone && state.saveDone[tid]) cur.undone[tid] = true;
        else delete cur.undone[tid];
      }
    }
    rebuildMergedDone();
    if (Array.isArray(MARKERS)) {
      for (var i = 0; i < MARKERS.length; i++) {
        var mk = MARKERS[i];
        if (mk && String(mk.korokStartId) === String(doneId)) {
          applyDoneToMarker(mk.id);
        }
      }
    }
    for (var bi = 0; bi < allIds.length; bi++) {
      applyDoneToMarker(allIds[bi]);
    }
    if (typeof window._syncManualProfileUI === 'function') window._syncManualProfileUI();
  }

  /* 存档完成态更新：仅更新 saveDone 层，不覆盖手动标记方案 */
  function applyProgressDone(doneIds) {
    var set = {};
    (doneIds || []).forEach(function (id) { set[id] = true; });
    state.saveDone = set;
    dedupeManualAgainstSave();
    rebuildMergedDone();
    saveDone(false);
    renderMarkers();
    renderAreas();
    if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();
    buildCatalogPanel();
    updateCount();
    renderProgress();

    // 若探索收集模式运行中，立即触发一次检测（若当前目标已完成则自动跳下一个）
    if (window.EXPLORE_AUTO && typeof window.EXPLORE_AUTO.onTick === 'function' && window.EXPLORE_AUTO.isRunning()) {
      window.EXPLORE_AUTO.onTick();
    }
    refreshOpenCard();
  }

  function refreshOpenCard() {
    var card = $('exploreCard');
    if (!card || card.classList.contains('hidden') || !state.current) return;
    var m = state.current;
    if (typeof m._refreshCard === 'function') { m._refreshCard(); return; }
    if (m._isCustomCard) return;
    if (isChestLike(m)) {
      var ch = findChestById(m.id);
      if (ch) { openChestDetail(ch, { keepPos: true }); return; }
    }
    var catObj = catById(state.layer, m.cat);
    showExploreCard({
      name: m.name || m.full,
      cat: catObj ? catObj.name : '未知分类',
      desc: m.desc || '',
      m: m,
      isDone: !!state.done[m.korokStartId || m.id],
      evt: null,
      keepPos: true
    });
  }

  /* 上传存档 / 自动同步 → 逐点完成注入（走纯数据驱动 matchExploreDone） */
  function applySavePointDone(parsed) {
    var map = window.TOTK_EXPLORE_SAVE_MAP || window.TOTK_EXPLORE_MAP || undefined;
    var chestsOfficial = window.TOTK_CHESTS_OFFICIAL || window.CHESTS_OFFICIAL || null;
    var pd = TOTKSaveParser.matchExploreDone(parsed, map, chestsOfficial);
    applyProgressDone(Object.keys(pd || {}));

    /* V2.1 M5: 任务完成态同样以存档为准 */
    try {
      if (window.TaskDone) {
        window.TaskDone.applySave(TOTKSaveParser.questDone(parsed, window.TOTK_TASK_SAVE));
      }
    } catch (err) {
      if (window.console) console.warn('任务存档同步失败', err);
    }
  }

  /* V1.8.0 M3：服务端存档自动同步（BOTWmap 同机制——服务自动定位存档、网页拉取、
   * 游戏内保存后 mtime 变化 → progressGen 变化 → live.js 触发本函数自动刷新） */
  var serverSaveSlot = '';
  /* V1.9.2 URL 上下文（totknavi 打开地图带 ?game=，见《BOTWmap导航配合接口协议 v1》）：
   * 仅用于异口径进度提示；?follow=1 由 live.js 消费 */
  var urlGame = null, progWarned = false;
  try { urlGame = new URLSearchParams(location.search).get('game'); } catch (e) {}
  function syncProgressFromServer() {
    if (!window.LIVENAV || !window.LIVENAV.online()) return;
    fetch('http://127.0.0.1:8766/progress?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) return;
        /* V1.9.2 口径防御（协议 §2.3，线上 Bug3 教训）：totknavi /progress 按当前游戏分两种口径——
         * TOTK = doneIds；BOTW = points（无 doneIds）。无 doneIds 即异口径/格式不符，
         * 整段跳过、保留现状，绝不把 BOTW 口径的 counts 当 TOTK 进度应用 */
        if (!Array.isArray(res.doneIds)) {
          if (!progWarned) {
            progWarned = true;
            toast(urlGame === 'botw'
              ? tr('toast.saveBotwMismatch', '当前导航识别为 BOTW，进度请查看 botw 地图')
              : tr('toast.saveFmtMismatch', '进度数据格式不符（非 TOTK 口径），已保留当前进度'));
          }
          return;
        }
        var mergedDoneIds = res.doneIds;
        if (Array.isArray(res.pouchArmors) && res.pouchArmors.length && window.TOTKSaveParser && typeof window.TOTKSaveParser.matchArmorMarkers === 'function') {
          var armorDone = window.TOTKSaveParser.matchArmorMarkers(res.pouchArmors);
          if (armorDone.length) mergedDoneIds = res.doneIds.concat(armorDone);
        }
        applyProgressDone(mergedDoneIds, null, res.newlyDone);
        /* V2.1 M5: 服务端同步路径的任务完成态。
         * questDone = {任务key: {done, stage, idx, total}}，由 server.py 的
         * _quest_done() 用同一套 hash 机制算出（与前端 questDone 同口径）。 */
        if (res.questDone && window.TaskDone) {
          try {
            window.TaskDone.applySave(res.questDone);
          } catch (e) {
            if (window.console) console.warn('任务进度（服务端）应用失败', e);
          }
        }
        if (res.counts) {
          if (res.counts['大世界宝箱'] && !res.counts['宝箱']) {
            res.counts['宝箱'] = res.counts['大世界宝箱'];
            delete res.counts['大世界宝箱'];
          }
          if (res.counts['呀哈哈'] && !res.counts['克洛格']) {
            res.counts['克洛格'] = res.counts['呀哈哈'];
            delete res.counts['呀哈哈'];
          }
          state.save = res.counts;
          state.saveVersion = (res.version || '') + ' · 服务端自动同步';
          var m = String(res.save || '').match(/slot_(\d+)/);
          serverSaveSlot = m ? m[1] : '';
          renderProgress();
          buildCatalogPanel();
          updateCount();
          updateSaveBtnLabel();
        }
      })
      .catch(function () {});
  }

  /* 标点完成状态刷新（卡片回调/队列共用） */
  function applyDoneToMarker(mid) {
    if (state.canvasLayer) {
      state.canvasLayer.redraw();
    }
    var mk = state.markers[mid];
    if (!mk) return;
    var m = null;
    if (String(mid).indexOf('c_') === 0 && window.TOTK_CHESTS_OFFICIAL) {
      for (var ci = 0; ci < window.TOTK_CHESTS_OFFICIAL.length; ci++) {
        if (window.TOTK_CHESTS_OFFICIAL[ci].id === mid) {
          m = window.TOTK_CHESTS_OFFICIAL[ci];
          break;
        }
      }
      if (m) {
        var chestCatId = (m.layer === 20 ? 9903 : (m.layer === 19 ? 9902 : 9901));
        var _c = catById(state.layer, chestCatId);
        mk.setIcon(state.done[mid] ? doneIconFor(_c, m) : iconFor(_c, m));
        mk.unbindTooltip();
        var dispDrop = m.drop_zh || m.drop || '官方宝箱';
        mk.bindTooltip((state.done[mid] ? '✓ ' : '') + dispDrop, {
          direction: 'top', offset: [0, -12],
          className: 'mk-label' + (state.done[mid] ? ' done-label' : '')
        });
        return;
      }
    }
    for (var i = 0; i < MARKERS.length; i++) {
      if (String(MARKERS[i].id) === String(mid)) { m = MARKERS[i]; break; }
    }
    /* V1.9.3 完成标记：setIcon 在「原图标」与「右上角绿勾 divIcon」间即时切换，图标本体不降透明度 */
    if (m) {
      var _c = catById(state.layer, m.cat);
      mk.setIcon(state.done[mid] ? doneIconFor(_c, m) : iconFor(_c, m));
    }
    mk.unbindTooltip();
    var dispName = window.I18N ? window.I18N.nameOf(m) : (m ? (m.name || m.full) : '');
    mk.bindTooltip((state.done[mid] ? '✓ ' : '') + dispName, {
      direction: 'top', offset: [0, -12],
      className: 'mk-label' + (state.done[mid] ? ' done-label' : '')
    });
  }

  /* 塔域：最近鸟望台（15 座塔=地面层 cat=62；TOTK 无现成塔域分区，最近塔为准） */
  var TOWER_MARKERS = null;
  function nearestTower(ll) {
    if (!TOWER_MARKERS) {
      TOWER_MARKERS = MARKERS.filter(function (m) { return m.cat === 62 && m.layer === 18; });
    }
    var best = null, bd = Infinity;
    TOWER_MARKERS.forEach(function (tt) {
      var d = (tt.x - ll[0]) * (tt.x - ll[0]) + (tt.y - ll[1]) * (tt.y - ll[1]);
      if (d < bd) { bd = d; best = tt; }
    });
    return best ? best.name : '';
  }

  /* ---------------- 神庙/图鉴类 desc 解析 ----------------
   * markers.js 里 cat 63（地上神庙）/ cat 109（天空神庙）的 desc 是统一四段格式：
   *   名称：劳鲁的祝福
   *   位置：位于海布拉山西北的洞窟内…
   *   注意事项：与神庙互动后需要从冰水中拿到水晶…
   *   宝箱：位于神庙终点，打开宝箱可获得黄玉。
   * 原先只用正则取出「名称」当试炼名，**位置/注意事项/宝箱三段全部丢弃**，
   * 而「注意事项」正是任务与解谜前置条件的关键信息。这里按行首标签结构化拆开。
   * 非该格式（如洞穴/矿石的自由文本）返回空对象，调用方隐藏对应行即可。 */
  var NOTE_LIMIT = 62;   /* 「注意」折叠时的显示字数 */

  /* markers.js 有 13 条 desc 里带 HTML 标签（如 <div>宝箱位于…</div>，本意是换行）。
   * 卡片用 textContent 注入（不会产生注入风险），但标签会原样显示成字面文本，
   * 所以这里把块级标签换成空格、去掉零散标签，纯文本化。 */
  function plainify(s) {
    return String(s || '')
      .replace(/<\s*br\s*\/?\s*>/gi, ' ')
      .replace(/<\s*\/\s*(p|div|li|ul|ol)\s*>/gi, ' ')
      .replace(/<\s*(p|div|li|ul|ol)\b[^>]*>/gi, ' ')
      .replace(/<[^>]{1,80}>/g, ' ')      /* 兜底：其余零散标签 */
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function parseDescSections(desc) {
    var out = { trial: '', place: '', note: '', chest: '' };
    if (!desc) return out;
    var lines = String(desc).split(/\r?\n/);
    /* 标签写法不统一（半角/全角冒号都出现过），用宽松匹配 */
    var re = {
      trial:  /^\s*名称\s*[:：]\s*(.+)$/,
      place:  /^\s*位置\s*[:：]\s*(.+)$/,
      note:   /^\s*注意事项\s*[:：]\s*([\s\S]*)$/,
      chest:  /^\s*宝箱\s*[:：]\s*([\s\S]*)$/
    };
    var cur = null;
    lines.forEach(function (ln) {
      for (var k in re) {
        var m = ln.match(re[k]);
        if (m) { out[k] = m[1].trim(); cur = (k === 'note' || k === 'chest') ? k : null; return; }
      }
      /* 无标签行：续接到上一段。先剥标签，若剥完这行以「宝箱：」开头
       * 说明是 "<div>宝箱位于…</div>" 这类写法，转为宝箱段的新起点。
       * （姆萨诺奇拉神庙把宝箱写在注意事项里，也靠这里兜住） */
      if (cur && ln.trim()) {
        var t = plainify(ln);
        if (!t) return;
        var cm = t.match(/^宝箱\s*[:：]\s*(.+)$/);
        if (cm) { out.chest = cm[1].trim(); cur = 'chest'; return; }
        var nm = t.match(/^名称\s*[:：]\s*(.+)$/);
        if (nm) { out.trial = nm[1].trim(); return; }
        out[cur] = (out[cur] + ' ' + t).trim();
      }
    });
    out.trial = plainify(out.trial);
    out.place = plainify(out.place);
    out.note = plainify(out.note);
    out.chest = plainify(out.chest);
    return out;
  }
  /* 兼容旧调用点 */
  function parseTrial(desc) { return parseDescSections(desc).trial; }

  var exploreCardDragging = false;

  function getScreenAnchors(ev) {
    var ax = null, ay = null, px = null, py = null;
    if (ev && typeof ev.clientX === 'number') {
      ax = ev.clientX; ay = ev.clientY;
    } else if (state.current && state.current.x != null && state.current.y != null && map && typeof map.latLngToContainerPoint === 'function') {
      try {
        var pt = map.latLngToContainerPoint([state.current.x, state.current.y]);
        ax = pt.x; ay = pt.y;
      } catch (err) {}
    }
    if (window.LIVENAV && typeof window.LIVENAV.pos === 'function' && map && typeof map.latLngToContainerPoint === 'function') {
      try {
        var lp = window.LIVENAV.pos();
        if (lp && lp.located && lp.mx != null && lp.my != null) {
          var ppt = map.latLngToContainerPoint([lp.mx, lp.my]);
          px = ppt.x; py = ppt.y;
        }
      } catch (err2) {}
    }
    return { ax: ax, ay: ay, px: px, py: py };
  }

  /* 探索卡片定位（同 detail 规则：不挡侧栏、同时避让标点与玩家箭头、可视区钳制） */
  function positionExploreCard(ev) {
    var card = exploreCard;
    if (!card) return;
    var a = getScreenAnchors(ev);
    var ax = a.ax, ay = a.ay;
    if (window.CardLayout && typeof window.CardLayout.positionCard === 'function') {
      window.CardLayout.positionCard(card, ax, ay, a.px, a.py);
      return;
    }
    var vw = window.innerWidth, vh = window.innerHeight;
    if (vw <= 720) {
      card.style.left = ''; card.style.top = '';
      return;
    }
    var guard = 366;
    if (ax == null) ax = guard + 200;
    if (ay == null) ay = vh * 0.45;
    var cw = card.offsetWidth || 280;
    var ch = card.offsetHeight || 220;
    var left = ax + 20, top = ay - ch / 2;
    if (left + cw > vw - 10) left = ax - cw - 20;
    left = Math.max(guard, Math.min(left, vw - cw - 10));
    top = Math.max(10, Math.min(top, vh - 90));
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  }

  /* 当角色移动或地图平移导致玩家箭头/标点与打开的探索卡片重叠时，自动调整卡片位置 */
  function dodgeExploreCardIfNeeded() {
    if (exploreCardDragging) return;
    var card = exploreCard;
    if (!card || card.classList.contains('hidden')) return;
    if (!window.CardLayout || typeof window.CardLayout.overlaps !== 'function') return;
    var a = getScreenAnchors(null);
    if (window.CardLayout.overlaps(card, a.ax, a.ay, a.px, a.py)) {
      window.CardLayout.positionCard(card, a.ax, a.ay, a.px, a.py);
    }
  }

  /* 探索卡片拖拽（支持 PC + 手机触摸） */
  function initExploreCardDrag() {
    var card = $('exploreCard');
    var head = $('ecHead');
    if (!head) return;
    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    function down(e, rawEv) {
      var tgt = (rawEv && rawEv.target) || e.target;
      if (tgt && tgt.closest && tgt.closest('.detail-close, .ec-expand-btn, .ec-nav')) return;
      dragging = true;
      exploreCardDragging = true;
      sx = e.clientX; sy = e.clientY;
      var rect = card.getBoundingClientRect();
      ox = rect.left; oy = rect.top;
    }
    function move(e) {
      if (!dragging) return;
      card.classList.add('mob-dragged');
      card.style.bottom = 'auto';
      card.style.right = 'auto';
      card.style.left = Math.max(0, Math.min(ox + e.clientX - sx, window.innerWidth - card.offsetWidth)) + 'px';
      card.style.top = Math.max(0, Math.min(oy + e.clientY - sy, window.innerHeight - 60)) + 'px';
    }
    function up() { dragging = false; exploreCardDragging = false; }
    head.addEventListener('mousedown', function (e) { down(e, e); });
    head.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches[0]) down(e.touches[0], e);
    }, { passive: true });
    document.addEventListener('mousemove', move);
    document.addEventListener('touchmove', function (e) {
      if (dragging && e.touches && e.touches[0]) { e.preventDefault(); move(e.touches[0]); }
    }, { passive: false });
    document.addEventListener('mouseup', up);
    document.addEventListener('touchend', up);
  }

  /* 独立探索卡片（紧凑信息卡：名称/分类/描述/标记完成/导航/跳过） */
  function showExploreCard(opts) {
    var m = opts.m || {};
    var ea = window.EXPLORE_AUTO;
    var autoOn = !!(ea && ea.isRunning() && ea.current() && ea.current().id === m.id);
    $('ecChip').textContent = opts.chipText || (window.I18N ? window.I18N.catOf(opts.cat) : (opts.cat || ''));
    $('ecName').textContent = window.I18N ? window.I18N.nameOf(m.name ? m : opts.name) : opts.name;
    /* ---------- V2.8 克洛格：序号 + 类型 + 解法 ----------
     * 序号取 gamertw 的 Korok 编号（与官方 900 encounters 一一对应，中文站编号好对照）；
     * 类型由 ROMFS 克洛格 actor 自动标注（tools/build_korok_info.py）；
     * 解法沿用 markers.js 现有的 desc（克洛格的 desc 是纯文字，
     *   parseDescSections 只认「位置/注意事项/宝箱」标签，所以原先根本没显示）。
     */
    var KI = window.TOTK_KOROK_INFO || {};
    var kInfo = KI[String(m.id)] || null;
    var isKorok = !!kInfo;
    /* V2.8.1 卡片标题改名（老大拍板方案甲）：卡片不走 markers.js 的俗称，
     * 统一显示「克洛格果实 / Korok Seed」；序号在旁边 ecNo 徽章。
     * 只改俗称（名字含呀哈哈/克洛格）；「朋友的营地」等有信息量的描述名保留原样。 */
    if (isKorok && /呀哈哈|克洛格/.test(m.name || '')) {
      $('ecName').textContent = window.I18N
        ? window.I18N.t('card.korokName', '克洛格果实')
        : '克洛格果实';
    }
    var elNo = $('ecNo');
    if (elNo) {
      var noText = '';
      if (isKorok && kInfo.no != null) {
        noText = 'No.' + String(kInfo.no).padStart(4, '0');
      } else if (m.no) {
        noText = String(m.no);
      }
      elNo.textContent = noText;
      elNo.style.display = noText ? '' : 'none';
    }
    var elSolve = $('ecSolve'), elSolveRow = $('ecSolveRow');
    if (elSolve) {
      var solveText = opts.chestSolve || (isKorok ? String(m.desc || '').trim() : '');
      elSolve.textContent = solveText;
      if (elSolveRow) elSolveRow.style.display = solveText ? '' : 'none';
    }
    var elType = $('ecType'), elTypeRow = $('ecTypeRow');
    if (elType) {
      var typeKey = isKorok ? (kInfo.type || 'other') : '';
      elType.textContent = opts.chestType || (typeKey
        ? (window.I18N ? window.I18N.t('korok.type.' + typeKey, TYPE_CN_FALLBACK[typeKey] || typeKey)
                       : (TYPE_CN_FALLBACK[typeKey] || typeKey))
        : '');
      if (elTypeRow) elTypeRow.style.display = elType.textContent ? '' : 'none';
    }
    /* 宝箱 ↔ 关联装备/防具卡片双向跳转（简洁形式：装备↗ / 宝箱↗） */
    var elEqRow = $('ecEquipRow'), elEqLabel = $('ecEquipLabel'), elEqLink = $('ecEquipLink');
    if (elEqRow && elEqLink) {
      var eqM = opts.linkedEquip || null;
      var chM = opts.linkedChest || null;
      if (eqM) {
        var isArmorEq = window.ArmorEnhance && window.ArmorEnhance.isArmorCat(eqM.cat);
        if (elEqLabel) {
          elEqLabel.textContent = window.I18N
            ? window.I18N.t(isArmorEq ? 'chest.linkArmor' : 'chest.linkEquip', isArmorEq ? '防具' : '装备')
            : (isArmorEq ? '防具' : '装备');
        }
        var eqName = window.I18N ? window.I18N.nameOf(eqM) : (eqM.name || eqM.full || '');
        elEqLink.textContent = (eqName || (isArmorEq ? '防具' : '装备')) + ' ↗';
        elEqLink.onclick = function (e) {
          e.preventDefault();
          e.stopPropagation();
          openDetail(eqM, null);
        };
        elEqRow.style.display = '';
      } else if (chM) {
        if (elEqLabel) {
          elEqLabel.textContent = window.I18N ? window.I18N.catOf('宝箱') : '宝箱';
        }
        elEqLink.textContent = (chM.no || (window.I18N ? window.I18N.catOf('宝箱') : '宝箱')) + ' ↗';
        elEqLink.onclick = function (e) {
          e.preventDefault();
          e.stopPropagation();
          openChestDetail(chM, null);
        };
        elEqRow.style.display = '';
      } else {
        elEqLink.onclick = null;
        elEqRow.style.display = 'none';
      }
    }
    /* 图片位：有图才显示（图源尚未接入，img 字段目前全为 null） */
    var elImg = $('ecKorokImg'), elImgTag = $('ecKorokImgEl');
    if (elImg && elImgTag) {
      var imgFile = (isKorok && kInfo.img) ? kInfo.img : null;
      if (imgFile) {
        elImgTag.src = 'assets/korok/' + imgFile;
        elImgTag.alt = '';
        elImg.classList.remove('hidden');
      } else {
        elImgTag.removeAttribute('src');
        elImg.classList.add('hidden');
      }
    }
    /* ---------- V2.8 左纳乌制造机「产出」行 ----------
     * 仅 cat 65/89/111 的制造机标点显示（dispenser_info.js 31 台，
     * 与社区 4 源坐标配对闭合）；p = [装置key, 概率%]；2003 特例为
     * 监视堡垒电池格兑换魔像（cell:1），显示说明文字而非装置列表。 */
    var elDisp = $('ecDisp'), elDispRow = $('ecDispRow');
    if (elDisp) {
      var dInfo = (window.TOTK_DISPENSER_INFO || {})[String(m.id)];
      var dispText = '';
      if (dInfo && dInfo.p) {
        dispText = dInfo.p.map(function (it) {
          var nm = window.I18N
            ? window.I18N.t('device.' + it[0], DEV_CN_FALLBACK[it[0]] || it[0])
            : (DEV_CN_FALLBACK[it[0]] || it[0]);
          return nm + ' ' + it[1] + '%';
        }).join(' · ');
      } else if (dInfo && dInfo.cell) {
        dispText = window.I18N
          ? window.I18N.t('device.cellNote', '监视堡垒的电池格兑换魔像：投入左纳乌能源结晶升级电池格；电池格达到上限后可直接兑换左纳乌装置')
          : '监视堡垒的电池格兑换魔像：投入左纳乌能源结晶升级电池格；电池格达到上限后可直接兑换左纳乌装置';
      }
      elDisp.textContent = dispText;
      if (elDispRow) elDispRow.style.display = dispText ? '' : 'none';
    }

    var ll = [m.x, m.y];
    var rawReg = nearestRegion(ll) || '未知';
    $('ecRegion').textContent = window.I18N ? window.I18N.regionOf(rawReg) : rawReg;
    var rawTow = nearestTower(ll) || '未知';
    $('ecTower').textContent = window.I18N ? window.I18N.towerOf(rawTow) : rawTow;
    /* ---------- 坐标：统一为游戏内 HUD 口径（X 东西、Y 南北、高度 Z）----------
     * 底层存储 m.y = X 东(+)，m.x = 南北（北为负），展示时取反为 Y 北(+)。
     */
    var gCoord = window.coordToGame ? window.coordToGame(m) : { x: m.y, y: -m.x, h: m.z != null ? m.z : m.altitude_y };
    var coordStr = Math.round(gCoord.x) + ', ' + Math.round(gCoord.y);
    if (gCoord.h != null) coordStr += ', ' + Math.round(gCoord.h);
    $('ecCoord').textContent = coordStr;

    /* ---------- V2.1 M6.8：坐标旁的定位按钮 ----------
     * 需求：「点击左边可以定位回地图上的图标位置即可。因为有时候点击套装和
     *   任务切换的时候，需要切换一下地图位置而已。」
     * 为什么需要它：gotoArmor 要先按名字找到对应的**地图标点**才能跳；
     *   找不到时（比如防具店代表的 19 件商店防具、任务点挂在别的分类下）
     *   就只弹 toast 飞不过去。但坐标是现成的 —— 直接按坐标飞过去兜底。 */
    var btnLocate = $('ecLocate');
    if (btnLocate) {
      var canLoc = m.x != null && m.y != null;
      btnLocate.disabled = !canLoc;
      btnLocate.style.display = canLoc ? '' : 'none';
      btnLocate.onclick = function (e) {
        e.stopPropagation();
        if (!canLoc) return;
        /* 复用 gotoMarker 的完整流程：切层 → 勾分类 → 飞过去 → 加光圈。
           传一个「代理标点」对象即可，gotoMarker 只用 m.id / m.cat / m.x / m.y / m.name。 */
        gotoMarker({
          id: m.id, cat: m.cat, layer: m.layer, x: m.x, y: m.y,
          name: m.name || m.full || '目标'
        });
      };
    }

    /* V2.0.2：神庙 desc 的四段信息（试炼/位置/注意/宝箱）结构化上屏。
     * 非神庙（该字段为空）对应行自动隐藏，卡片保持原来的紧凑外观。 */
    var sec = parseDescSections(m.desc || '');
    $('ecTrialRow').style.display = sec.trial ? '' : 'none';
    $('ecTrial').textContent = window.I18N ? window.I18N.trialOf(sec.trial) : sec.trial;
    var isTower = m.name && m.name.indexOf('鸟望台') >= 0;
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    var sg = (window.TOTK_SHRINES_GUIDE && (window.TOTK_SHRINES_GUIDE[m.id] || window.TOTK_SHRINES_GUIDE[m.name])) || null;
    var sGuide = sg
      ? {
          trial: isEn ? (sg.trial_en || sg.trial_zh) : (sg.trial_zh || sec.trial),
          place: isEn ? (sg.place_en || sg.place_zh) : (sg.place_zh || sec.place),
          note: isEn ? (sg.note_en || sg.note_zh) : (sg.note_zh || sec.note),
          chest: isEn ? (sg.chest_en || sg.chest_zh) : (sg.chest_zh || sec.chest)
        }
      : ((isEn && window.TOTK_SHRINES_GUIDE_EN)
          ? (window.TOTK_SHRINES_GUIDE_EN[m.name] || window.TOTK_SHRINES_GUIDE_EN[m.id])
          : null);

    var noteRaw = opts.isChest
      ? (opts.chestNote || '')
      : ((isTower && window.I18N)
        ? window.I18N.towerNoteOf(m.name, sec.note)
        : (sGuide && sGuide.note ? sGuide.note : sec.note));

    /* 2026-11-12：特殊NPC等非神庙标点的 desc 通用上屏展示（如管家魔像显示「解锁蓝图功能」）
     * 克洛格已在上方「解法」行（ecSolveRow）展示 m.desc，此处排除 isKorok 与 isChest 避免重复 */
    var isDescFallback = false;
    if (!isKorok && !opts.isChest && !noteRaw && m.desc && m.desc.trim()) {
      noteRaw = (isEn && m.desc_en) ? String(m.desc_en).trim() : m.desc.trim();
      isDescFallback = true;
    }

    var placeRaw = opts.chestPlace || (sGuide && sGuide.place
      ? sGuide.place
      : (window.I18N ? window.I18N.placeOf(sec.place) : sec.place));
    if (!opts.isChest && !opts.custom && window.TOTK_DUNGEON_LAYER && typeof window.TOTK_DUNGEON_LAYER.getMarkerDungeonInfo === 'function') {
      var mDgn = window.TOTK_DUNGEON_LAYER.getMarkerDungeonInfo(m);
      if (mDgn && mDgn.floor) {
        var dgnNm = window.I18N
          ? window.I18N.t('chest.dungeon.' + mDgn.dungeon, mDgn.name_zh || '')
          : (mDgn.name_zh || '');
        var dgnPlace = dgnNm + ' · ' + mDgn.floor;
        placeRaw = placeRaw ? (dgnPlace + ' · ' + placeRaw) : dgnPlace;
      }
    }
    $('ecPlaceRow').style.display = placeRaw ? '' : 'none';
    $('ecPlace').textContent = placeRaw;

    var chestRaw = sGuide && sGuide.chest
      ? sGuide.chest
      : (window.I18N ? (window.I18N.nameOf(sec.chest) || sec.chest) : sec.chest);
    $('ecChestRow').style.display = chestRaw ? '' : 'none';
    $('ecChest').textContent = chestRaw;

    /* ---------- V2.1 M6.6：防具专属区块 ----------
     * 只在点的是「防具」分类的标点时填充，其余情况置空（CSS :empty 隐藏）。
     * ★ 不改 exploreCard 的任何现有字段 —— 区域/塔域/坐标/按钮/标记完成全保持原样，
     *   只是在中间多一块信息。非防具标点的卡片外观与改动前完全一致。
     * 防具标点名字对不上 armors.js 时（.mode==='set' 的整套统称、
     *   或 '防具店' 这种根本不是某件防具的）会渲染对应形态或直接不渲染。 */
    var aeBox = $('ecArmor');
    if (aeBox) {
      var AE = window.ArmorEnhance;
      var html = '';
      if (AE) {
        /* M6.7：三种来源分别用不同的区块
         * ① 「防具店」标点 → 店内防具清单（无逐件标点的那些按坐标归店）
         * ② 「防具」标点（逐件）→ 单件信息
         * ③ 其它分类 → 什么都不出 */
        if (AE.isShopCat(m.cat)) html = AE.blockForShop(m);
        else if (AE.isArmorCat(m.cat)) html = AE.blockFor(m.name) || '';
      }
      aeBox.innerHTML = html;
      bindArmorEnhance(aeBox);
      if (window.TOTK_DUNGEON_LAYER && (m.cat === 184 || m.cat === 193 || m.cat === 207)) {
        var dHtml = window.TOTK_DUNGEON_LAYER.renderCardSection(m.id);
        if (dHtml) {
          aeBox.innerHTML = dHtml;
          window.TOTK_DUNGEON_LAYER.bindCardSection(aeBox, m.id);
        }
      }
    }
    /* 人马（莱尼尔）顶部当前等级徽章（紧邻分类标签，不再往「注意」里塞重复文字） */
    var lvBadge = $('ecLvBadge');
    var isLynel = m.cat === 81 || m.cat === 104;
    if (lvBadge) {
      var wxpData = window.TOTK_WORLD_XP_DATA;
      var lInfo = isLynel && wxpData && wxpData.lynelInfo && wxpData.lynelInfo[String(m.id)];
      if (lInfo) {
        var isEnLy = window.I18N && window.I18N.getLang() === 'en';
        var tierShort = isEnLy ? ['Red-Maned', 'Blue-Maned', 'White-Maned', 'Silver'] : ['红鬃', '蓝鬃', '白鬃', '白银'];
        var tierCls = ['lv-red', 'lv-blue', 'lv-white', 'lv-silver'];
        var badgeTxt = '', cls = 'lv-silver';
        if (lInfo.arena) {
          badgeTxt = isEnLy ? '5-Wave Fixed' : '五连固定';
          cls = 'lv-silver';
        } else if (lInfo.s) {
          if (state.worldXP && typeof state.worldXP.lynelTier === 'number') {
            var curT = Math.max(lInfo.t, state.worldXP.lynelTier);
            badgeTxt = isEnLy ? ('Now: ' + tierShort[curT]) : ('当前：' + tierShort[curT]);
            cls = tierCls[curT];
          } else {
            badgeTxt = isEnLy ? ('Base: ' + tierShort[lInfo.t] + ' ↑') : ('初始：' + tierShort[lInfo.t] + '·可升阶');
            cls = tierCls[lInfo.t];
          }
        } else {
          badgeTxt = isEnLy ? ('Fixed: ' + tierShort[lInfo.t]) : ('固定：' + tierShort[lInfo.t]);
          cls = tierCls[lInfo.t];
        }
        lvBadge.textContent = badgeTxt;
        lvBadge.className = 'ec-lv-badge ' + cls;
      } else {
        lvBadge.textContent = '';
        lvBadge.className = 'ec-lv-badge hidden';
      }
    }
    /* 残影士兵专属：地底未腐朽洁净武器（✨）极简格式（如：卓拉之剑 - 19攻击 - 27耐久） */
    var isShadowSoldier = (m.cat >= 241 && m.cat <= 248);
    if (isShadowSoldier && window.TOTK_SHADOW_WEAPONS) {
      var SW = window.TOTK_SHADOW_WEAPONS;
      var isEnSW = window.I18N && window.I18N.getLang() === 'en';
      var swKind = m.kind || '1H';
      var swMacro = m.macro || '中央海拉鲁';
      var swPool = (SW.pools[swMacro] && SW.pools[swMacro][swKind]) || (SW.pools['中央海拉鲁'] && SW.pools['中央海拉鲁'][swKind]) || [];
      var swLines = swPool.map(function (wp) {
        var wn = isEnSW ? wp.nameEn.replace(' ✨', '') : wp.name.replace(' ✨', '');
        var durStr = wp.dur ? (isEnSW ? (' - ' + wp.dur + ' Dur') : (' - ' + wp.dur + '耐久')) : '';
        return wn + ' - ' + wp.atk + (isEnSW ? ' Atk' : '攻击') + durStr;
      }).join('\n');
      noteRaw = swLines;
      isDescFallback = true;
    }
    /* 「注意/说明」较长，默认折叠 + 展开按钮（不足一屏时按钮不出现） */
    var noteRow = $('ecNoteRow'), noteText = $('ecNoteText'), noteMore = $('ecNoteMore');
    var noteLabel = noteRow ? noteRow.querySelector('.ec-label') : null;
    if (noteLabel) {
      if (isDescFallback) {
        noteLabel.textContent = window.I18N ? window.I18N.t('card.desc', '说明') : '说明';
      } else {
        noteLabel.textContent = window.I18N ? window.I18N.t('card.note', '注意') : '注意';
      }
    }
    noteRaw = noteRaw ? stripHtml(noteRaw).trim() : '';
    noteRow.style.display = noteRaw ? '' : 'none';
    if (noteRaw) {
      noteText._fullText = noteRaw;
      var long = isShadowSoldier ? false : (noteRaw.length > NOTE_LIMIT);
      noteText.textContent = long ? noteRaw.slice(0, NOTE_LIMIT) + '…' : noteRaw;
      noteRow.classList.remove('expanded');
      noteMore.style.display = long ? '' : 'none';
      noteText.classList.toggle('clamped', long);
      noteMore.textContent = window.I18N ? window.I18N.t('card.expand') : '展开';
    }

    /* 残影士兵独立行：💡武器刷新机制说明 整齐排在说明正下方 */
    var swRow = $('ecSwHelpRow');
    if (swRow) {
      swRow.style.display = isShadowSoldier ? '' : 'none';
      var swBtn = $('ecSwHelpBtn');
      if (swBtn) {
        swBtn.textContent = (window.I18N && window.I18N.getLang() === 'en') ? '💡 Weapon Respawn Rules' : '💡武器刷新机制说明';
        swBtn.onclick = function (e) {
          e.stopPropagation();
          var hb = $('shadowWeaponHelpBox');
          if (hb) {
            hb.classList.remove('hidden');
            if (window.I18N) window.I18N.updateDOM(hb);
          }
        };
      }
    }
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    var btnNav = $('ecNav'), btnAuto = $('ecAuto'), btnDone = $('ecDone');
    btnNav.textContent = window.I18N ? window.I18N.t('card.nav') : '导航';
    if (window.LIVENAV && window.LIVENAV.currentTarget) {
      var _cur = window.LIVENAV.currentTarget();
      if (_cur && _cur.x === m.x && _cur.y === m.y) btnNav.textContent = window.I18N ? window.I18N.t('card.stopNav') : '停止导航';
    }
    btnNav.onclick = function () {
      var curIsDone = opts.custom ? !!opts.isDone : !!state.done[m.korokStartId || m.id];
      if (ea && ea.isRunning()) {
        if (autoOn) {
          ea.stop();
          showExploreCard(Object.assign({}, opts, {
            isDone: curIsDone, evt: null, keepPos: true
          }));
          return;
        }
        if (ea.stopSilent) ea.stopSilent();
      }
      liveToggleNav({ id: m.id, name: m.name || '目标', x: m.x, y: m.y, z: (m.z != null ? m.z : m.altitude_y), layer: m.layer, type: opts.cat });
      showExploreCard(Object.assign({}, opts, {
        isDone: curIsDone, evt: null, keepPos: true
      }));
    };
    btnAuto.style.display = opts.custom ? 'none' : '';
    btnAuto.textContent = autoOn ? (window.I18N ? window.I18N.t('card.collecting', '收集中') : '收集中') : (window.I18N ? window.I18N.t('card.collect', '收集') : '收集');
    btnAuto.onclick = function () {
      if (autoOn) {
        if (ea) ea.stop();
        showExploreCard(Object.assign({}, opts, {
          isDone: !!state.done[m.korokStartId || m.id], evt: null, keepPos: true
        }));
      } else if (ea) {
        ea.start(m);
      }
    };
    if (opts.custom && typeof opts.onCustomDone === 'function') {
      var isEnDgn = window.I18N && window.I18N.getLang() === 'en';
      btnDone.style.display = '';
      btnDone.disabled = !!opts.doneDisabled;
      btnDone.textContent = opts.doneLabel || (opts.isDone ? (isEnDgn ? 'Mark Undone' : '取消完成') : (isEnDgn ? 'Mark Done' : '标记完成'));
      btnDone.className = 'btn primary' + (opts.isDone ? ' done' : '');
      btnDone.onclick = opts.onCustomDone;
    } else if (opts.custom) {
      btnDone.style.display = 'none';
    } else {
      btnDone.disabled = false;
      btnDone.style.display = '';
      var isEn = window.I18N && window.I18N.getLang() === 'en';
      btnDone.textContent = opts.isDone ? (isEn ? 'Mark Undone' : '取消完成') : (isEn ? 'Mark Done' : '标记完成');
      btnDone.className = 'btn primary' + (opts.isDone ? ' done' : '');
      btnDone.onclick = function () {
        var doneId = m.korokStartId || m.id;
        var curId = (ea && ea.current()) ? (ea.current().korokStartId || ea.current().id) : null;
        var wasDone = !!state.done[doneId];
        if (!wasDone && ea && ea.isRunning() && curId === doneId) {
          ea.completeCurrent();
          return;
        }
        setMarkerDoneState(doneId, !wasDone);
        saveDone(true);
        buildCatalogPanel();
        updateCount();
        renderProgress();
        renderAreas();
        if (state.filter !== 'all' || SETTINGS.doneMode === 'hide') renderMarkers();
        if (window.KorokLayer && window.KorokLayer.render) window.KorokLayer.render();

        // 若用户在收集模式下手动点击「取消完成」，导航目标立刻跟随切回当前标点
        if (wasDone && ea && ea.isRunning() && typeof ea.switchTo === 'function') {
          ea.switchTo(m);
        } else if (!wasDone && window.LIVENAV && window.LIVENAV.currentTarget) {
          // 单点导航下若手动标记了当前导航目标为完成，自动结束该点导航并收起卡片
          var _t = window.LIVENAV.currentTarget();
          if (_t && _t.x === m.x && _t.y === m.y && !(ea && ea.isRunning())) {
            window.LIVENAV.clearNav();
            $('exploreCard').classList.add('hidden');
            state.current = null;
            return;
          }
        }

        showExploreCard(Object.assign({}, opts, {
          isDone: !!state.done[doneId], evt: null, keepPos: true
        }));
      };
    }
    /* 克洛格 / 宝箱卡片顶部 ‹ › 上一个 / 下一个（按序号顺序跳转，卡片保持原位） */
    var ecPrev = $('ecPrev'), ecNext = $('ecNext');
    if (ecPrev && ecNext) {
      var seqInfo = getExploreSeqPos(m);
      if (seqInfo) {
        var isEnNav = window.I18N && window.I18N.getLang() === 'en';
        ecPrev.style.display = '';
        ecNext.style.display = '';
        ecPrev.disabled = (seqInfo.idx <= 0);
        ecNext.disabled = (seqInfo.idx >= seqInfo.list.length - 1);
        ecPrev.title = isEnNav ? 'Previous' : '上一个';
        ecNext.title = isEnNav ? 'Next' : '下一个';
      } else {
        ecPrev.style.display = 'none';
        ecNext.style.display = 'none';
      }
    }
    if (opts.custom) {
      m._isCustomCard = true;
      state.current = m;
    }
    var card = $('exploreCard');
    var wasHidden = card.classList.contains('hidden');
    card.classList.remove('hidden');
    if (!opts.keepPos && (wasHidden || opts.evt || opts.reposition)) {
      card.classList.remove('mob-expanded');
      card.classList.remove('mob-dragged');
      card.style.bottom = '';
      if ($('ecExpand')) $('ecExpand').textContent = '⤢';
      var es = card.querySelector('.ec-scroll');
      if (es) es.scrollTop = 0;
      positionExploreCard(opts.evt && (opts.evt.originalEvent || opts.evt) || null);
    }
  }

  var _korokSeqCache = null;
  function getKorokSeq() {
    if (_korokSeqCache) return _korokSeqCache;
    var KI = window.TOTK_KOROK_INFO || {};
    var seen = {}, list = [];
    for (var i = 0; i < MARKERS.length; i++) {
      var mk = MARKERS[i];
      var ki = KI[String(mk.id)];
      if (!ki || ki.no == null) continue;
      if (seen[ki.no]) continue;
      seen[ki.no] = true;
      list.push({ no: ki.no, m: mk });
    }
    list.sort(function (a, b) { return a.no - b.no; });
    _korokSeqCache = list.map(function (x) { return x.m; });
    return _korokSeqCache;
  }

  function getExploreSeqPos(m) {
    if (!m) return null;
    if (m._dgnSeq) return m._dgnSeq;
    if (isChestLike(m) && m.no && Array.isArray(window.TOTK_CHESTS_OFFICIAL)) {
      var clist = window.TOTK_CHESTS_OFFICIAL;
      for (var i = 0; i < clist.length; i++) {
        if (clist[i].id === m.id) return { kind: 'chest', list: clist, idx: i };
      }
      return null;
    }
    var KI = window.TOTK_KOROK_INFO || {};
    var kInfo = KI[String(m.id)];
    if (kInfo && kInfo.no != null) {
      var klist = getKorokSeq();
      for (var j = 0; j < klist.length; j++) {
        var kj = KI[String(klist[j].id)];
        if (kj && kj.no === kInfo.no) return { kind: 'korok', list: klist, idx: j };
      }
    }
    if (m.no) {
      var nlist = [];
      for (var ni = 0; ni < MARKERS.length; ni++) {
        var xm = MARKERS[ni];
        if (xm.cat === m.cat && xm.layer === m.layer && xm.no) nlist.push(xm);
      }
      nlist.sort(function (a, b) { return String(a.no).localeCompare(String(b.no)); });
      for (var nk = 0; nk < nlist.length; nk++) {
        if (nlist[nk].id === m.id) return { kind: 'marker_no', list: nlist, idx: nk };
      }
    }
    return null;
  }

  function stepExploreBy(delta) {
    if (state.current && typeof state.current._dgnStep === 'function') {
      state.current._dgnStep(delta);
      return;
    }
    var cur = state.current;
    var seq = getExploreSeqPos(cur);
    if (!seq) return;
    var nextIdx = seq.idx + delta;
    if (nextIdx < 0 || nextIdx >= seq.list.length) return;
    var target = seq.list[nextIdx];
    if (seq.kind === 'chest') {
      var chestCatId = target.layer === 20 ? 9903 : (target.layer === 19 ? 9902 : 9901);
      gotoMarker({ id: target.id, x: target.z, y: target.x, layer: target.layer, cat: chestCatId, name: target.drop_zh || '宝箱' });
      openChestDetail(target, { keepPos: true });
    } else {
      state.current = target;
      gotoMarker(target);
      var cat = catById(target.layer, target.cat);
      showExploreCard({
        name: target.name || target.full,
        cat: cat ? cat.name : '克洛格',
        desc: target.desc || '',
        m: target,
        isDone: !!state.done[target.korokStartId || target.id],
        evt: null,
        keepPos: true
      });
    }
  }

  if ($('ecPrev')) $('ecPrev').addEventListener('click', function (e) { e.stopPropagation(); stepExploreBy(-1); });
  if ($('ecNext')) $('ecNext').addEventListener('click', function (e) { e.stopPropagation(); stepExploreBy(1); });
  $('ecClose').addEventListener('click', function () {
    $('exploreCard').classList.add('hidden');
    state.current = null;
  });
  /* V2.0.3 神庙「注意事项」展开/收起 */
  $('ecNoteMore').addEventListener('click', function () {
    var row = $('ecNoteRow');
    var txt = $('ecNoteText');
    var open = !row.classList.contains('expanded');
    row.classList.toggle('expanded', open);
    txt.classList.toggle('clamped', !open);
    this.textContent = open
      ? (window.I18N ? window.I18N.t('card.collapse', '收起') : '收起')
      : (window.I18N ? window.I18N.t('card.expand', '展开') : '展开');
    if (txt._fullText) {
      txt.textContent = open ? txt._fullText : (txt._fullText.slice(0, NOTE_LIMIT) + '…');
    }
  });
  /* 统一复制格式：有编号的分类复制「分类名 序号」（如「克洛格 No.0858」「宝箱 Sc-115」），
     其余标点复制干净名称（避免「呀哈哈-呀哈哈」）。 */
  $('ecCopy').addEventListener('click', function () {
    var m = state.current;
    if (!m) return;
    var txt = '';
    if (isChestLike(m)) {
      var chestCat = window.I18N ? window.I18N.catOf('宝箱') : '宝箱';
      txt = m.no ? (chestCat + ' ' + m.no) : (chestCat + ' ' + (m.drop_zh || m.drop || '')).trim();
    } else {
      var KI = window.TOTK_KOROK_INFO || {};
      var kInfo = KI[String(m.id)];
      if (kInfo && kInfo.no != null) {
        var korokCat = window.I18N ? window.I18N.catOf('克洛格') : '克洛格';
        txt = korokCat + ' No.' + String(kInfo.no).padStart(4, '0');
      } else {
        var baseCopy = (window.I18N ? window.I18N.nameOf(m) : (m.name || m.full || '')).trim();
        txt = m.no ? (m.no + ' ' + baseCopy).trim() : baseCopy;
      }
    }
    if (!txt) return;
    copyText(txt, this, '已复制', 'done');
  });
  initExploreCardDrag();
  (function initMobileCardExpand() {
    function bindExpand(btnId, cardId) {
      var btn = $(btnId), card = $(cardId);
      if (!btn || !card) return;
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var exp = card.classList.toggle('mob-expanded');
        btn.textContent = exp ? '⤡' : '⤢';
      });
    }
    bindExpand('ecExpand', 'exploreCard');
    bindExpand('detailExpand', 'detail');
  })();

  // V1.8.0 M3 返工：探索自动导航桥接（explore-auto.js 依赖）
  window.TOTK_APP = {
    state: function () { return state; },
    markers: function () { return MARKERS; },
    catsOfLayer: catsOfLayer,
    catById: catById,
    /* 2026-10-28：这两个 helper 的输出会被自动收集/自动导航的 toast 拼进句子，
       英文界面下必须返回英文，否则会出现「Entered 地上 — …」这种半中半英 */
    catName: function (id) { var c = catById(state.layer, id); if (!c) return ''; return window.I18N ? window.I18N.catOf(c.name) : c.name; },
    layerName: function (l) {
      var nm = LAYER_NAME[l];
      if (!nm) return '';
      var key = (l === 20) ? 'sky' : (l === 19) ? 'depths' : 'surface';
      return window.I18N ? window.I18N.t('layer.' + key, nm) : nm;
    },
    saveDone: saveDone,
    getManualProfiles: function () { return state.manualProfiles || defaultManualProfiles(); },
    applyRemoteManualProfiles: applyRemoteManualProfiles,
    getUiPrefs: function () {
      return {
        selectedByLayer: state.selectedByLayer || {},
        taskSel: (window.TaskPanel && typeof window.TaskPanel.getSel === 'function') ? window.TaskPanel.getSel() : null,
        matTab: state.matTab || 'explore',
        matSelected: state.matSelected || {},
        layer: state.layer,
        showNames: !!state.showNames,
        showTaskNames: !!state.showTaskNames,
        areaOn: !!state.areaOn,
        doneMode: SETTINGS.doneMode || 'default',
        hideDoneTypes: SETTINGS.hideDoneTypes || {},
        adv: (window.TOTK_ADV && window.TOTK_ADV.s) ? {
          fov: window.TOTK_ADV.s.fov,
          arrow: window.TOTK_ADV.s.arrow,
          display: window.TOTK_ADV.s.display
        } : null
      };
    },
    applyRemoteUiPrefs: function (d) {
      if (!d || typeof d !== 'object') return;
      _applyingRemoteUiPrefs = true;
      try {
        if (d.selectedByLayer && typeof d.selectedByLayer === 'object') {
          state.selectedByLayer = JSON.parse(JSON.stringify(d.selectedByLayer));
          Object.keys(state.selectedByLayer).forEach(function (k) {
            pruneSelectedMap(state.selectedByLayer[k]);
          });
          bindSelected();
          saveJson(LS_SELECTED, state.selectedByLayer);
        }
        if (d.taskSel && typeof d.taskSel === 'object' && window.TaskPanel && typeof window.TaskPanel.applyRemoteSel === 'function') {
          window.TaskPanel.applyRemoteSel(d.taskSel);
        }
        if (d.matSelected && typeof d.matSelected === 'object') {
          state.matSelected = JSON.parse(JSON.stringify(d.matSelected));
          saveJson(LS_MAT, state.matSelected);
        }
        if ((d.matTab === 'explore' || d.matTab === 'material') && d.matTab !== state.matTab) {
          if (typeof setTab === 'function') setTab(d.matTab);
        } else if (state.matTab === 'material') {
          if (typeof renderMaterials === 'function') renderMaterials();
          if (typeof buildMatPanel === 'function') buildMatPanel();
        }
        if (typeof d.layer === 'number' && (d.layer === 18 || d.layer === 19 || d.layer === 20)) {
          var livePos = (window.LIVENAV && typeof window.LIVENAV.pos === 'function') ? window.LIVENAV.pos() : null;
          if (!(livePos && livePos.located) && d.layer !== state.layer) {
            switchLayer(d.layer, true);
          }
        }
        if (typeof d.showNames === 'boolean') {
          state.showNames = d.showNames;
          saveJson(LS_NAMES, state.showNames);
        }
        if (typeof d.showTaskNames === 'boolean') {
          state.showTaskNames = d.showTaskNames;
          saveJson(LS_TASK_NAMES, state.showTaskNames);
        }
        if (typeof d.areaOn === 'boolean' && d.areaOn !== !!state.areaOn) {
          state.areaOn = d.areaOn;
          saveJson(LS_AREA, state.areaOn);
          if ($('setPillArea')) $('setPillArea').classList.toggle('on', !!state.areaOn);
          if ($('toggleArea')) $('toggleArea').classList.toggle('cur', !!state.areaOn);
          if (typeof buildAreaOverlays === 'function') buildAreaOverlays();
        }
        if (typeof d.doneMode === 'string') {
          SETTINGS.doneMode = d.doneMode;
        }
        if (d.hideDoneTypes && typeof d.hideDoneTypes === 'object') {
          SETTINGS.hideDoneTypes = Object.assign({}, SETTINGS.hideDoneTypes, d.hideDoneTypes);
        }
        if (typeof d.doneMode === 'string' || d.hideDoneTypes) {
          SETTINGS.save();
        }
        if (d.adv && typeof d.adv === 'object' && window.TOTK_ADV && typeof window.TOTK_ADV.setState === 'function') {
          var curAdv = window.TOTK_ADV.clone ? window.TOTK_ADV.clone(window.TOTK_ADV.getState()) : JSON.parse(JSON.stringify(window.TOTK_ADV.getState()));
          if (d.adv.fov) curAdv.fov = d.adv.fov;
          if (d.adv.arrow) curAdv.arrow = d.adv.arrow;
          if (d.adv.display) curAdv.display = d.adv.display;
          window.TOTK_ADV.setState(curAdv);
          if (map) {
            if (map._invalidateStatic) map._invalidateStatic();
            if (map._schedDraw) map._schedDraw();
          }
        }
        if (typeof syncNameSwitchUI === 'function') syncNameSwitchUI();
        if (typeof refreshLabels === 'function') refreshLabels();
        if (typeof buildCatalogPanel === 'function') buildCatalogPanel();
        if (typeof renderMarkers === 'function') renderMarkers();
      } catch (e) {} finally {
        _applyingRemoteUiPrefs = false;
      }
    },
    renderMarkers: renderMarkers,
    /* V2.1 M6.6：跳到某件防具的地图标点（任务卡片的防具图标点它） */
    gotoArmor: gotoArmor,
    liveNav: function (o) { if (window.LIVENAV) return window.LIVENAV.navigate(o); return false; },
    /* V2.5.0：任务卡片「任务点」按钮用的导航 toggle（再点一次 = 停止导航） */
    liveToggleNav: liveToggleNav,
    toast: toast,
    esc: esc,
    /* 2026-10-27：任务图标（DOM marker）与 Canvas 标点共用同一个候选浮层 —— 任务侧调这两个 */
    showPickEntries: showPickEntries,
    pickCanvasEntries: pickCanvasEntries,
    /* 2026-10-28：自动同步改为「核心递存档、前端自己解析」，入口在这里 */
    applyAutoSave: applyAutoSave,
    showCard: function (m) {
      if (m && isChestLike(m)) {
        var ch = findChestById(m.id);
        if (ch) { openChestDetail(ch, { reposition: true }); return; }
      }
      state.current = m;
      showExploreCard({
        name: m.name || m.full,
        cat: (catById(state.layer, m.cat) || {}).name || '未知分类',
        desc: m.desc || '',
        m: m,
        isDone: !!state.done[m.korokStartId || m.id], reposition: true
      });
    },
    showCardById: function (mid) {
      if (mid && String(mid).indexOf('c_') === 0) {
        var ch = findChestById(mid);
        if (ch) { openChestDetail(ch, { reposition: true }); return; }
      }
      if (!Array.isArray(MARKERS)) return;
      for (var i = 0; i < MARKERS.length; i++) {
        if (String(MARKERS[i].id) === String(mid)) {
          window.TOTK_APP.showCard(MARKERS[i]);
          return;
        }
      }
    },
    isMarkerDone: function (mid) {
      if (!Array.isArray(MARKERS)) return !!state.done[mid];
      for (var i = 0; i < MARKERS.length; i++) {
        if (String(MARKERS[i].id) === String(mid)) {
          var did = MARKERS[i].korokStartId || MARKERS[i].id;
          return !!state.done[did];
        }
      }
      return !!state.done[mid];
    },
    refreshOpenCard: refreshOpenCard,
    dodgeExploreCardIfNeeded: dodgeExploreCardIfNeeded,
    setMarkerDoneState: setMarkerDoneState,
    hideCard: function () {
      var c = exploreCard;
      if (c) c.classList.add('hidden');
      state.current = null;
    },
    applyProgressDone: applyProgressDone,
    applyDoneToMarker: applyDoneToMarker,
    buildCatalogPanel: buildCatalogPanel,
    updateCount: updateCount,
    renderProgress: renderProgress,
    renderAreas: renderAreas,
    applyCounts: function (res) {
      if (!res || !res.counts) return;
      if (res.counts['大世界宝箱'] && !res.counts['宝箱']) {
        res.counts['宝箱'] = res.counts['大世界宝箱'];
        delete res.counts['大世界宝箱'];
      }
      if (res.counts['呀哈哈'] && !res.counts['克洛格']) {
        res.counts['克洛格'] = res.counts['呀哈哈'];
        delete res.counts['呀哈哈'];
      }
      state.save = res.counts;
      state.saveVersion = (res.version || '') + ' · 服务端自动同步';
      var m = String(res.save || '').match(/slot_(\d+)/);
      serverSaveSlot = m ? m[1] : '';
      renderProgress();
      buildCatalogPanel();
      updateCount();
      updateSaveBtnLabel();
    },
    syncProgressFromServer: syncProgressFromServer,
    matById: function (mid) { return matById[mid]; },
    matName: function (mid) { var m = matById[mid]; return m ? m.cn : ('材料' + mid); },
    matPoints: function (layerId) { return matPointsByLayer[layerId] || {}; },
    matCollect: function (mid, idx) {
      var arr = state.matCollected[mid] || [];
      var added = arr.indexOf(idx) < 0;
      if (added) {
        arr.push(idx);
        state.matCollected[mid] = arr;
        saveJson(LS_MAT_COL, state.matCollected);
        renderMatLayer(mid);
      }
      return added;
    },
    showMatCard: function (mid, ll, idx, evt) { var m = matById[mid]; if (m) showMatDetail(m, ll, idx, evt); }
  };

  // 版本号
  var vEl = document.querySelector('.version');
  if (vEl) vEl.textContent = VERSION;

  /* ---------------- 版本更新公告弹窗（每版首开自动弹一次，底部版本号可回看） ---------------- */
  (function initChangelog() {
    var box = $('changelogBox'), body = $('changelogBody');
    var list = window.TOTK_CHANGELOG;
    if (!box || !body || !Array.isArray(list) || !list.length) return;
    var LS_VER = 'totkmap_seen_ver';
    function render() {
      body.innerHTML = list.slice(0, 3).map(function (v) {
        var lis = (v.items || []).map(function (it) { return '<li>' + esc(it) + '</li>'; }).join('');
        return '<div class="cl-ver">' +
          '<div class="cl-head">' +
            '<span class="cl-tag">' + esc(v.version) + '</span>' +
            '<span class="cl-title">' + esc(v.title || '') + '</span>' +
            '<span class="cl-date">' + esc(v.date || '') + '</span>' +
          '</div>' +
          '<ul class="cl-list">' + lis + '</ul>' +
        '</div>';
      }).join('');
    }
    function close(markSeen) {
      box.classList.add('hidden');
      if (markSeen) { try { localStorage.setItem(LS_VER, VERSION); } catch (e) {} }
    }
    function open() {
      render();
      box.classList.remove('hidden');
    }
    var btn = $('btnChangelog'), clClose = $('clClose'), clAck = $('clAck');
    if (btn) btn.addEventListener('click', open);
    if (clClose) clClose.addEventListener('click', function () { close(true); });
    if (clAck) clAck.addEventListener('click', function () { close(true); });
    var seen = null;
    try { seen = localStorage.getItem(LS_VER); } catch (e) {}
    if (!seen) {
      try { localStorage.setItem(LS_VER, VERSION); } catch (e) {}
    } else if (seen !== VERSION) {
      open();
    }
  })();

  /* ---------------- 问题反馈与 QQ 交流群弹窗 ---------------- */
  (function initFeedbackModal() {
    var btn = $('btnFeedback'), box = $('feedbackBox');
    var closeBtn = $('fbClose'), copyBtn = $('fbCopyQQ');
    if (!btn || !box) return;
    function close() { box.classList.add('hidden'); }
    function toggle(e) {
      if (e) e.stopPropagation();
      if (box.classList.contains('hidden')) {
        box.classList.remove('hidden');
        if (window.I18N) window.I18N.updateDOM(box);
      } else {
        close();
      }
    }
    btn.addEventListener('click', toggle);
    if (closeBtn) closeBtn.addEventListener('click', close);
    document.addEventListener('click', function (e) {
      if (!box.classList.contains('hidden') && !e.target.closest('#feedbackBox') && !e.target.closest('#btnFeedback')) {
        close();
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !box.classList.contains('hidden')) close();
    });
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var qq = '1129187280';
        var okMsg = window.I18N ? window.I18N.t('feedback.copied') : ('已复制群号 ' + qq);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(qq).then(function () { toast(okMsg); }, function () {
            var ta = document.createElement('textarea');
            ta.value = qq; document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); } catch (e) {}
            document.body.removeChild(ta);
            toast(okMsg);
          });
        } else {
          var ta = document.createElement('textarea');
          ta.value = qq; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (e) {}
          document.body.removeChild(ta);
          toast(okMsg);
        }
      });
    }
  })();

  // 调试/扩展句柄
  window.TOTK = {
    map: map,
    state: state,
    openDetail: openDetail,
    openChestDetail: openChestDetail,
    getCurrent: function () { return state.current; },
    showExploreCard: showExploreCard,
    showPickEntries: showPickEntries,
    liveNavTo: liveNavTo,
    switchLayer: switchLayer,
    refreshLabels: refreshLabels,
    catById: catById,
    /* V2.1（2026-10-07）：任务卡片坐标旁的定位按钮要用。
     * 任务点挂在 tk-* 这个独立图层分类下，不在 markers.js 里，
     * 所以不能走 gotoArmor 的「按名字找标点」那条路，
     * 直接传一个代理标点（只用 x/y/layer/cat/name）复用完整流程：
     * 切层 → 勾分类 → flyTo → 光圈。 */
    gotoMarker: gotoMarker
  };

  /* ============================================================
     材料追踪（V1.7.0）—— 参考 BOTWmap 架构：
     - 每材料独立 supercluster 索引（懒加载）
     - 每材料独立 Leaflet LayerGroup，勾选时 addTo(map)，取消时 removeLayer
     - 切层时清空缓存重建
     ============================================================ */
  var MATS = window.TOTK_MATERIALS || { materials: [], points: [] };
  var LS_MAT = 'totkmap_mats_v1';
  var LS_MAT_FAV = 'totkmap_matfav_v1';
  var LS_MAT_COL = 'totkmap_matcol_v1';
  var LS_MAT_DONE = 'totkmap_matdone_v1';
  var MAT_CAT_ORDER = ['植物', '蘑菇', '水果', '昆虫', '鱼', '矿岩'];

  var FX = 180 / 6000, FZ = 85 / 5000;

  var matPointsByLayer = {};
  var matCountByLayer = {};
  (function buildMatPoints() {
    var p = MATS.points || [];
    var step = (MATS.meta && MATS.meta.step) || (p.length % 5 === 0 && p.length % 4 !== 0 ? 5 : 4);
    for (var i = 0; i < p.length; i += step) {
      var mid = p[i], L = p[i + 1], x = p[i + 2], z = p[i + 3];
      var h = step >= 5 ? p[i + 4] : undefined;
      if (!matPointsByLayer[L]) { matPointsByLayer[L] = {}; matCountByLayer[L] = {}; }
      if (!matPointsByLayer[L][mid]) { matPointsByLayer[L][mid] = []; matCountByLayer[L][mid] = 0; }
      matPointsByLayer[L][mid].push(step >= 5 ? [x, z, h] : [x, z]);
      matCountByLayer[L][mid]++;
    }
  })();

  var matById = {};
  (MATS.materials || []).forEach(function (m) { matById[m.id] = m; });

  state.matTab = 'explore';
  state.matSelected = loadJson(LS_MAT, {});
  state.matFav = loadJson(LS_MAT_FAV, {});
  state.matCollected = loadJson(LS_MAT_COL, {});   // mid -> [点索引]，点级收集记录
  state.matDone = loadJson(LS_MAT_DONE, {});       // mid -> [点索引]，点级完成标记（材料会刷新，重新勾选即重显）
  (function () { for (var k in state.matDone) if (state.matDone[k] === true) delete state.matDone[k]; })();
  state.matFavOnly = false;
  state.matCollapsed = {};
  state.matIdx = {};
  state.matGroups = {};

  function matCountOnLayer(mid, layerId) {
    return (matCountByLayer[layerId] && matCountByLayer[layerId][mid]) || 0;
  }

  function getMatClusterer(mid, layerId, radius) {
    var key = layerId + ':' + mid;
    if (state.matIdx[key]) return state.matIdx[key];
    var pts = (matPointsByLayer[layerId] || {})[mid] || [];
    if (!pts.length) return null;
    var feats = pts.map(function (p, i) {
      return {
        id: i,   // 点索引（点级收集用）
        type: 'Feature',
        properties: { matId: mid, gx: p[0], gz: p[1] },
        geometry: { type: 'Point', coordinates: [p[0] * FX, p[1] * FZ] }
      };
    });
    /* 对齐 BOTWmap：单例持久缓存，稳定参数（radius: 50, maxZoom: 16, minZoom: 0, nodeSize: 64）
     * 废除随缩放改变 radius 导致的重复重建，彻底消灭 GC 顿挫与内存暴涨 */
    var idx = new Supercluster({ radius: 50, maxZoom: 6, minZoom: 0, nodeSize: 64 });
    idx.load(feats);
    state.matIdx[key] = idx;
    return idx;
  }

  /* 材料图标分级：随缩放级别 + 聚合数量调整尺寸（参考地名字号随 zoom 调整逻辑） */
  /* 材料图标分级：阶梯式尺寸控制（z3/z4: 22px, z5/z6: 26px, z7: 32px） */
  function matIconSize(z) {
    if (typeof getGroupIconSize === 'function') {
      return getGroupIconSize('材料', z);
    }
    if (z <= 4) return 20;
    if (z <= 6) return 24;
    return 28;
  }

  /* 全局 Canvas 材料图层（TotkMatCanvasLayer）：接管 44 种材料与万级点位聚合渲染，彻底消灭 DOM 节点 */
  var MatCanvasLayerClass = (typeof TotkMatCanvasLayer !== 'undefined') ? TotkMatCanvasLayer : (typeof TotkCanvasLayer !== 'undefined' ? TotkCanvasLayer.MatLayer : null);
  if (MatCanvasLayerClass) {
    state.matCanvasLayer = new MatCanvasLayerClass(map, {
      getMatConfig: function (mid) { return matById[mid]; },
      getClusterer: function (mid, layer, r) { return getMatClusterer(mid, layer, r); },
      isCollected: function (mid, idx) { return isCollected(mid, idx); },
      isDone: function (mid, idx) { return isMatDone(mid, idx); },
      isExpanded: function (mid, cid) { return !!(state.matExpanded && state.matExpanded[mid] && state.matExpanded[mid][cid]); },
      getSelected: function () { return state.matSelected; },
      getLayer: function () { return state.layer; },
      isActive: function () { return state.matTab === 'material'; },
      getIconSize: function (z) { return matIconSize(z); },
      FX: FX,
      FZ: FZ
    });

    state.matCanvasLayer.on('clusterClick', function (hit, e) {
      if (map.getZoom() >= 7) {
        expandMatCluster(hit.mid, hit.cid);
      } else {
        map.flyTo(hit.latlng, Math.min(map.getZoom() + 1, 7), { duration: 0.3 });
      }
    });

    state.matCanvasLayer.on('leafClick', function (hit, e) {
      showMatDetail(hit.m, hit.latlng, hit.idx, e);
      var listEl = $('matList');
      if (listEl) {
        var catBody = listEl.querySelector('.mat-cat[data-cat="' + hit.m.cat + '"] .mat-cat-body');
        if (catBody) {
          catBody.parentElement.classList.remove('collapsed');
          var item = listEl.querySelector('.mat-item[data-mat="' + hit.mid + '"]');
          if (item) {
            item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            item.classList.remove('flash');
            void item.offsetWidth;
            item.classList.add('flash');
          }
        }
      }
    });
  }

  /* ---- 材料卡片（克洛格卡式：区域/坐标/256大图/用途/导航/收集/标记完成） ---- */
  var UPGRADE_NAMES = ['大剑草','潜行鳟鱼','大剑独角仙','铠甲独角仙','毅力胡萝卜','生命松露',
    '精力独角仙','潜行田螺','静静萤火虫','金苹果','苹果','精力鲈鱼','大剑鲤鱼','铠甲鲤鱼',
    '大剑香蕉','宁静公主','远昔骨舌鱼'];
  function usageFor(m) {
    var isEn = window.I18N && window.I18N.getLang() === 'en';
    var tags = [];
    if (UPGRADE_NAMES.indexOf(m.cn) >= 0) tags.push(isEn ? 'Upgrade Material' : '升级素材');
    if (m.cat === '矿岩') tags.push(isEn ? 'Enhancement' : '强化材料');
    else tags.push(isEn ? 'Cooking Ingredient' : '料理材料');
    return tags.join(' · ');
  }
  /* 区域：最近地区标注点（无官方边界，近似归属，够用） */
  function nearestRegion(ll) {
    var best = '', bd = Infinity;
    AREAS.forEach(function (a) {
      if (a.layer !== state.layer || !a.name) return;
      var d = (ll[0]-a.x)*(ll[0]-a.x) + (ll[1]-a.y)*(ll[1]-a.y);
      if (d < bd) { bd = d; best = a.name; }
    });
    return best;
  }
  function isCollected(mid, idx) {
    var arr = state.matCollected[mid];
    return arr && arr.indexOf(idx) >= 0;
  }
  function isMatDone(mid, idx) {
    var arr = state.matDone[mid];
    return arr && arr.indexOf(idx) >= 0;
  }
  /* 标记完成 = 单个材料位置（点级），不影响其他位置 */
  function toggleMatDone(mid, idx) {
    var arr = state.matDone[mid] || [];
    var at = arr.indexOf(idx);
    if (at >= 0) arr.splice(at, 1);
    else arr.push(idx);
    if (arr.length) state.matDone[mid] = arr;
    else delete state.matDone[mid];
    saveJson(LS_MAT_DONE, state.matDone);
    renderMatLayer(mid);
  }
  function showMatDetail(m, ll, idx, evt) {
    state.openDetailRefresh = function () { showMatDetail(m, ll, idx, null); };
    var pts = (matPointsByLayer[state.layer] || {})[m.id] || [];
    var total = pts.length || 0;
    var gx = Math.round(Number(ll[1])), gy = Math.round(-Number(ll[0]));
    var colBtn = '';
    var MA = window.MAT_AUTO;
    if (MA && MA.isRunning() && MA.isCurrent(m.id, idx)) {
      colBtn = MA.isArrived()
        ? (window.I18N ? window.I18N.t('mat.collectedNext', '已收集，继续') : '已收集，继续')
        : (window.I18N ? window.I18N.t('mat.stopCollect', '停止收集') : '停止收集');
    }
    var pt = pts[idx];
    var gh = pt && pt[2] != null ? Math.round(pt[2]) : null;
    var matCoordText = gx + ', ' + gy + (gh != null ? (', ' + gh) : '');
    var _layerKey = { 18: 'layer.surface', 19: 'layer.depths', 20: 'layer.sky' }[state.layer];
    var _layerText = (window.I18N && _layerKey) ? window.I18N.t(_layerKey) : LAYER_NAME[state.layer];
    showDetail({
      name: window.I18N ? (window.I18N.nameOf(m.cn) || m.cn) : m.cn,
      cat: window.I18N ? (window.I18N.catOf(m.cat) + ' · ' + _layerText) : (m.cat + ' · ' + LAYER_NAME[state.layer]),
      desc: '',
      img: 'assets/materials/' + m.entry + '.png',
      region: nearestRegion(ll),
      coord: matCoordText,
      posText: window.I18N ? window.I18N.t('card.spotNum').replace('{0}', idx + 1).replace('{1}', total) : ('第 ' + (idx + 1) + ' / ' + total + ' 个位置'),
      usage: usageFor(m),
      isDone: isMatDone(m.id, idx),
      collected: isCollected(m.id, idx),
      onDone: function () { toggleMatDone(m.id, idx); showMatDetail(m, ll, idx, evt); },
      onNav: function () {
        liveToggleNav({ name: window.I18N ? (window.I18N.nameOf(m.cn) || m.cn) : m.cn, x: ll[0], y: ll[1], z: gh, layer: state.layer, type: m.cat });
        toast(tr('toast.matPosIdx', '第 {0}/{1} 个位置', [idx + 1, total]));
      },
      navTarget: { x: ll[0], y: ll[1] },
      colBtn: colBtn,
      onCollect: function () { matCollectClick(m, ll, idx); },
      compendium: (window.TOTK_COMPENDIUM_URL ? window.TOTK_COMPENDIUM_URL + '/items/' + m.entry : ''),
      evt: evt
    });
  }
  /* M4：材料卡「收集」按钮 —— 接入材料收集队列 B（js/mat-auto.js）
     队列未运行：标记当前点已收集 + 启动队列（已收集的点点【已收集】= 直接启动）
     队列运行中：当前目标=该点 → 未到达=停止 / 已到达=确认收集续导；其他点 → 提示不打断 */
  function matCollectClick(m, ll, idx) {
    var MA = window.MAT_AUTO;
    if (!MA) { toast(tr('toast.matQueueMissing', '材料队列未加载')); return; }
    if (MA.isRunning()) {
      if (MA.isCurrent(m.id, idx)) {
        if (MA.isArrived()) MA.confirm();
        else MA.stop();
      } else {
        var c = MA.current();
        var cm = c ? matById[c.mid] : null;
        toast(tr('toast.matQueueNav', '收集队列正在导航 {0}', [cm ? (window.I18N ? (window.I18N.nameOf(cm.cn) || cm.cn) : cm.cn) : '']));
      }
      return;
    }
    MA.start(m.id, idx, ll);
  }

  function renderMatLayer(mid) {
    if (state.matCanvasLayer) {
      if (state.matTab === 'material') {
        state.matCanvasLayer.redraw();
      } else {
        state.matCanvasLayer.clear();
      }
    }
  }

  /* V1.9.0: 聚合徽标点击 —— z7 超限回退场景下展开为单点（getLeaves 取聚合内全部位置）；z<7 由点击处 flyTo 逐级放大 */
  function expandMatCluster(mid, cid) {
    if (!state.matExpanded) state.matExpanded = {};
    if (!state.matExpanded[mid]) state.matExpanded[mid] = {};
    state.matExpanded[mid][cid] = true;
    renderMatLayer(mid);
    toast(tr('toast.matExpanded', '已展开聚合点位'));
  }

  function renderMaterials() {
    if (state.matCanvasLayer) {
      if (state.matTab === 'material') {
        state.matCanvasLayer.redraw();
      } else {
        state.matCanvasLayer.clear();
      }
    }
  }

  function buildMatPanel() {
    var list = $('matList');
    if (!list) return;
    var layerId = state.layer;
    var byCat = {};
    MAT_CAT_ORDER.forEach(function (c) { byCat[c] = []; });
    (MATS.materials || []).forEach(function (m) {
      var n = matCountOnLayer(m.id, layerId);
      if (n <= 0) return;
      if (state.matFavOnly && !state.matFav[m.id]) return;
      if (!byCat[m.cat]) byCat[m.cat] = [];
      byCat[m.cat].push({ m: m, n: n });
    });

    var html = '';
    var favCount = 0;
    (MATS.materials || []).forEach(function (m) {
      if (state.matFav[m.id] && matCountOnLayer(m.id, layerId) > 0) favCount++;
    });
    html += '<div class="mat-fav-filter' + (state.matFavOnly ? ' on' : '') + '" id="matFavFilter">';
    html += '<span class="mat-fav-star">' + (state.matFavOnly ? '\u2605' : '\u2606') + '</span>';
    html += '<span>' + (window.I18N ? window.I18N.t('mat.favOnly').replace('{0}', favCount) : ('只看收藏 (' + favCount + ')')) + '</span>';
    html += '</div>';

    MAT_CAT_ORDER.forEach(function (cat) {
      var items = byCat[cat];
      if (!items || !items.length) return;
      var collapsed = state.matCollapsed[cat] ? ' collapsed' : '';
      var layerTotal = items.reduce(function (s, it) { return s + it.n; }, 0);
      html += '<div class="mat-cat' + collapsed + '" data-cat="' + esc(cat) + '">';
      html += '<div class="mat-cat-head">';
      html += '<span class="mat-cat-arrow">▼</span>';
      html += '<span class="mat-cat-name">' + esc(window.I18N ? window.I18N.catOf(cat) : cat) + '</span>';
      html += '<span class="mat-cat-count">' + (window.I18N ? window.I18N.t('mat.countStat').replace('{0}', items.length).replace('{1}', layerTotal) : (items.length + '种 · ' + layerTotal + '点')) + '</span>';
      html += '</div><div class="mat-cat-body mat-grid">';
      items.forEach(function (it) {
        var m = it.m;
        var on = state.matSelected[m.id] ? ' checked' : '';
        var fav = state.matFav[m.id] ? ' fav' : '';
        html += '<div class="mat-item' + on + fav + '" data-mat="' + m.id + '">';
        html += '<span class="mat-star" data-fav="' + m.id + '">' + (state.matFav[m.id] ? '\u2605' : '\u2606') + '</span>';
        html += '<span class="mat-item-name">' + esc(window.I18N ? (window.I18N.nameOf(m.cn) || m.cn) : m.cn) + '</span>';
        html += '<span class="mat-item-count">' + it.n + '</span>';
        html += '</div>';
      });
      html += '</div></div>';
    });
    list.innerHTML = html || ('<div class="sr-empty">' + (window.I18N ? window.I18N.t('mat.empty') : '当前图层暂无材料') + '</div>');

    var ff = $('matFavFilter');
    if (ff) ff.addEventListener('click', function () {
      state.matFavOnly = !state.matFavOnly;
      buildMatPanel();
    });

    Array.prototype.forEach.call(list.querySelectorAll('.mat-cat-head'), function (hd) {
      hd.addEventListener('click', function (e) {
        if (e.target.tagName === 'INPUT' || e.target.classList.contains('mat-star')) return;
        var cat = hd.parentElement;
        var name = cat.getAttribute('data-cat');
        state.matCollapsed[name] = !state.matCollapsed[name];
        cat.classList.toggle('collapsed');
      });
    });
    Array.prototype.forEach.call(list.querySelectorAll('.mat-item'), function (el) {
      el.addEventListener('click', function (e) {
        if (e.target.classList.contains('mat-star')) {
          var mid = Number(e.target.getAttribute('data-fav'));
          if (state.matFav[mid]) delete state.matFav[mid];
          else state.matFav[mid] = true;
          saveJson(LS_MAT_FAV, state.matFav);
          buildMatPanel();
          return;
        }
        var mid = Number(el.getAttribute('data-mat'));
        var nowOn = !state.matSelected[mid];
        if (nowOn) state.matSelected[mid] = true;
        else delete state.matSelected[mid];
        saveJson(LS_MAT, state.matSelected);
        notifyUiPrefsChanged();
        el.classList.toggle('checked', nowOn);
        if (nowOn && state.matDone[mid]) {
          // 材料会刷新：重新勾选时清除该材料点级“标记完成”，全部位置重新显示（可重新采集）
          delete state.matDone[mid];
          saveJson(LS_MAT_DONE, state.matDone);
        }
        renderMatLayer(mid);
        updateMatCount();
      });
    });
    updateMatCount();
  }

  function updateMatCount() {
    var el = $('matCount');
    if (!el) return;
    var n = 0, total = 0;
    (MATS.materials || []).forEach(function (m) {
      if (matCountOnLayer(m.id, state.layer) <= 0) return;
      total++;
      if (state.matSelected[m.id]) n++;
    });
    if (window.I18N) {
      el.textContent = window.I18N.t('count.materials').replace('{0}', n).replace('{1}', total);
    } else {
      el.textContent = n + '/' + total + ' 材料';
    }
  }

  function setTab(tab) {
    state.matTab = tab;
    Array.prototype.forEach.call($('sideTabs').querySelectorAll('button'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === tab);
    });
    /* 探索搜索框只在探索 Tab 显示，材料 Tab 隐藏（V1.7.2） */
    var globalSearch = document.querySelector('.search-box');
    if (globalSearch) globalSearch.classList.toggle('hidden', tab === 'material');
    var srBox = $('searchResult');
    if (srBox) srBox.classList.add('hidden');
    var explorePane = $('explorePane'), matPane = $('materialPane');
    if (tab === 'material') {
      explorePane.classList.add('hidden');
      matPane.classList.remove('hidden');
      // V1.7.5: 切到材料 Tab 时保留已勾选的探索标点（神庙/鸟望塔等），与材料位置叠加显示，便于同时定位
      buildMatPanel();
      renderMaterials();
    } else {
      matPane.classList.add('hidden');
      explorePane.classList.remove('hidden');
      if (state.matCanvasLayer) state.matCanvasLayer.clear();
      renderMarkers();
    }
    notifyUiPrefsChanged();
  }
  $('sideTabs').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    setTab(btn.getAttribute('data-tab'));
  });

  $('matAll').addEventListener('click', function () {
    (MATS.materials || []).forEach(function (m) {
      if (matCountOnLayer(m.id, state.layer) > 0) state.matSelected[m.id] = true;
    });
    saveJson(LS_MAT, state.matSelected);
    buildMatPanel();
    renderMaterials();
  });
  $('matClear').addEventListener('click', function () {
    state.matSelected = {};
    saveJson(LS_MAT, state.matSelected);
    buildMatPanel();
    if (state.matCanvasLayer) state.matCanvasLayer.clear();
    updateMatCount();
  });

  var matSearchTimer = null;
  $('matSearchInput').addEventListener('input', function () {
    var q = this.value.trim();
    var box = $('matSearchResult');
    if (matSearchTimer) clearTimeout(matSearchTimer);
    if (!q) { box.classList.add('hidden'); return; }
    matSearchTimer = setTimeout(function () {
      var ql = q.toLowerCase();
      var hits = [];
      var isEnMat = !!(window.I18N && window.I18N.getLang() === 'en');
      (MATS.materials || []).forEach(function (m) {
        if (hits.length >= 30) return;
        if (matCountOnLayer(m.id, state.layer) <= 0) return;
        var enName = (window.I18N && window.I18N.nameOf) ? String(window.I18N.nameOf(m.cn) || '') : '';
        if (m.cn.toLowerCase().indexOf(ql) >= 0 || (enName && enName.toLowerCase().indexOf(ql) >= 0)) hits.push(m);
      });
      if (!hits.length) {
        box.innerHTML = '<div class="sr-empty">' + esc(tr('mat.searchEmpty', '未找到相关材料')) + '</div>';
      } else {
        var html = '';
        hits.forEach(function (m) {
          var dispNm = isEnMat && window.I18N ? (window.I18N.nameOf(m.cn) || m.cn) : m.cn;
          var dispCat = isEnMat && window.I18N ? (window.I18N.catOf(m.cat) || m.cat) : m.cat;
          var unit = tr('mat.pointUnit', '点');
          html += '<div class="sr-item" data-mat="' + m.id + '">' +
            '<span class="sr-name">' + esc(dispNm) + '</span>' +
            '<span class="sr-cat">' + esc(dispCat) + ' · ' + matCountOnLayer(m.id, state.layer) + ' ' + esc(unit) + '</span></div>';
        });
        box.innerHTML = html;
      }
      box.classList.remove('hidden');
      Array.prototype.forEach.call(box.querySelectorAll('.sr-item[data-mat]'), function (el) {
        el.addEventListener('click', function () {
          var mid = Number(el.getAttribute('data-mat'));
          state.matSelected[mid] = true;
          saveJson(LS_MAT, state.matSelected);
          box.classList.add('hidden');
          $('matSearchInput').value = '';
          buildMatPanel();
          renderMatLayer(mid);
          var mName = window.I18N ? (window.I18N.nameOf(matById[mid].cn) || matById[mid].cn) : matById[mid].cn;
          toast(tr('toast.matTracked', '已勾选「{0}」，放大地图查看具体位置', [mName]));
        });
      });
    }, 200);
  });
  document.addEventListener('click', function (e) {
    var box = $('matSearchResult');
    if (box && !box.classList.contains('hidden') && !e.target.closest('.search-box')) {
      box.classList.add('hidden');
    }
  });

  map.on('moveend zoomend', function () {
    if (state.matTab !== 'material') return;
    renderMaterials();
  });


  /* ---------------- 图层工具栏（全选/清空 + 计数） ---------------- */
  function updateLayerCount() {
    var el = $('layerCount');
    if (!el) return;
    var cats = catsOfLayer(state.layer);
    var n = 0;
    cats.forEach(function (c) { if (state.selected[c.id]) n++; });
    if (window.I18N) {
      el.textContent = window.I18N.t('count.layers').replace('{0}', n).replace('{1}', cats.length);
    } else {
      el.textContent = n + '/' + cats.length + ' 图层';
    }
  }
  var ltAll = $('ltAll');
  var ltClear = $('ltClear');
  if (ltAll) ltAll.addEventListener('click', function () {
    catsOfLayer(state.layer).forEach(function (c) { state.selected[c.id] = true; });
    if (window.TaskPanel && window.TaskPanel.selectAll) {
      try { window.TaskPanel.selectAll(state.layer); } catch (err) { console.error(err); }
    }
    saveSelected();
    buildCatalogPanel(); renderMarkers(); updateCount(); updateLayerCount();
  });
  if (ltClear) ltClear.addEventListener('click', function () {
    catsOfLayer(state.layer).forEach(function (c) { delete state.selected[c.id]; });
    if (window.TaskPanel && window.TaskPanel.clearAll) {
      try { window.TaskPanel.clearAll(state.layer); } catch (err) { console.error(err); }
    }
    saveSelected();
    buildCatalogPanel(); renderMarkers(); updateCount(); updateLayerCount();
  });

  /* ---------------- 复制到剪贴板（通用） ----------------
   * navigator.clipboard 在 file:// 与非安全上下文中不可用/会 reject，
   * 故保留 execCommand('copy') 兜底（项目既有做法）。 */
  function copyText(txt, btn, doneText, cls) {
    function flash() {
      if (!btn) { if (doneText) flashHint(doneText); return; }
      var old = btn.textContent;
      btn.textContent = doneText || '已复制';
      if (cls) btn.classList.add(cls);
      setTimeout(function () { btn.textContent = old; if (cls) btn.classList.remove(cls); }, 1500);
    }
    function fallbackCopy() {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      flash();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(flash).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  /* ---------------- 帮助弹窗路径复制按钮 ---------------- */
  Array.prototype.forEach.call(document.querySelectorAll('.copy-btn'), function (b) {
    b.addEventListener('click', function () {
      var txt = b.getAttribute('data-copy') || '';
      function flashCopy(btn) {
        btn.textContent = '已复制';
        btn.classList.add('copied');
        setTimeout(function () { btn.textContent = '复制'; btn.classList.remove('copied'); }, 1500);
      }
      function fallbackCopy(btn) {
        var ta = document.createElement('textarea');
        ta.value = txt;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        document.body.removeChild(ta);
        flashCopy(btn);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { flashCopy(b); }).catch(function () { fallbackCopy(b); });
      } else {
        fallbackCopy(b);
      }
    });
  });

  /* 初始图层计数 */
  updateLayerCount();



  /* ---------------- 探索度展开/收起 ---------------- */
  var progressHead = $('progressHead');
  if (progressHead) progressHead.addEventListener('click', function () {
    $('progressSection').classList.toggle('collapsed');
  });

  /* ---------------- URL 深链（联动超级全能互动地图图鉴站） ----------------
     ?actor=Item_PlantGet_O  材料深链：自动切材料 Tab、勾选该材料、切到有点的层、定位第一个刷点并开详情卡
     ?q=海拉鲁城堡           探索深链：自动填充探索搜索框并搜索定位
     ?x=123&z=-456&layer=surface&label=名称  精确坐标深链
     来源：totk-site 图鉴「在地图上查看」按钮 / 站外分享链接 */
  (function () {
    var sp;
    try { sp = new URLSearchParams(location.search); } catch (e) { return; }
    var actor = sp.get('actor');
    var q = sp.get('q');
    var dx = sp.get('x');
    var dz = sp.get('z');
    var dlayer = sp.get('layer');
    var dlabel = sp.get('label');
    if (!actor && !q && (dx === null || dz === null)) return;
    try { history.replaceState(null, '', location.pathname); } catch (e) {}  // 清参数，防刷新重复定位

    if (dx !== null && dz !== null) {
      var lx = parseFloat(dx), lz = parseFloat(dz);
      if (isFinite(lx) && isFinite(lz)) {
        var lmap = { surface: 18, depths: 19, sky: 20 };
        var tgt = lmap[dlayer] || 18;
        if (tgt !== state.layer) switchLayer(tgt, true);
        var llExact = [lz, lx];
        map.flyTo(llExact, 7, { animate: true, duration: 1.0 });
        toast('已定位' + (dlabel ? '「' + dlabel + '」' : '坐标') + '（' + LAYER_NAME[tgt] + '）');
        if (!actor && !q) return;
      }
    }

    if (q) {
      var inp = $('searchInput');
      if (inp) { inp.value = q; doSearch(q); }
    }

    if (actor) {
      var hit = null;
      (MATS.materials || []).forEach(function (m) {
        if (hit) return;
        if (m.entry === actor || (m.actors || []).indexOf(actor) >= 0) hit = m;
      });
      if (!hit) { toast(tr('toast.matNotFound', '未找到材料：{0}', [actor])); return; }
      // 切到该材料有点的层：地上 18 > 天空 20 > 地下 19
      var order = [18, 20, 19], pick = null;
      for (var i = 0; i < order.length; i++) {
        if (matCountOnLayer(hit.id, order[i]) > 0) { pick = order[i]; break; }
      }
      state.matSelected[hit.id] = true;
      saveJson(LS_MAT, state.matSelected);
      setTab('material');
      if (pick && pick !== state.layer) switchLayer(pick, true);
      buildMatPanel();
      renderMatLayer(hit.id);
      renderMaterials();
      var pts = (matPointsByLayer[state.layer] || {})[hit.id] || [];
      if (pts.length) {
        var ll = [pts[0][1], pts[0][0]];
        map.flyTo(ll, 7, { animate: true, duration: 1.2 });
        setTimeout(function () { showMatDetail(hit, ll, 0, null); }, 1300);
      }
      var locName = window.I18N ? (window.I18N.nameOf(hit.cn) || hit.cn) : hit.cn;
    var locLayer = pick ? ('（' + layerLabelOf(pick) + '）') : '';
    toast(tr('toast.matLocated', '已定位材料「{0}」{1}', [locName, locLayer]));
    }
  })();

})();
