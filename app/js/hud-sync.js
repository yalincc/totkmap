/* ============ TOTKmap · HUD 叠层同步模块 ============
 *
 * 职责两件事：
 *   1. 地图页（?hud=1）：隐藏大面板，只留地图核心区；接收 HUD 壳 postMessage 的配置并应用。
 *   2. 设置页（settings.html）：提供「同步到 HUD」按钮，把显示相关配置推送到核心。
 *
 * 兼容：不认识 ?hud=1 的老网页忽略参数即可；老核心无 /hud/config 时静默失败。
 * 本文件独立，不改 style.css 基线（HUD 样式内联注入）。
 */
(function () {
  'use strict';

  /* HUD 显示样式：用独立 class 前缀 tk-hud-*，不碰现有样式 */
  var HUD_CSS = [
    'body.tk-hud-mode,body.tk-hud-mode html{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow:hidden!important}',
    /* 侧栏：默认收起；« 按钮强制显示在左边缘（原版定位在 left:352px，HUD 窗口里看不到） */
    'body.tk-hud-mode #panel{transform:translateX(-100%)!important;z-index:950}',
    'body.tk-hud-mode #panel.hud-panel-open{transform:none!important}',
    'body.tk-hud-mode #panelToggle{left:0!important;z-index:960;display:flex!important}',
    'body.tk-hud-mode .bottom-bar{left:0!important;right:0!important;justify-content:center;gap:4px;padding:0 6px}',
    /* 导航面板：原版 left:366px + @media(720px) 的 translateX(-50%) 会把它推到屏幕外，
       HUD 模式下钉在左边缘并清掉 transform */
    'body.tk-hud-mode .nav-panel{left:8px!important;right:8px!important;bottom:56px!important;width:auto!important;max-width:none!important;transform:none!important}',
    'body.tk-hud-mode #map{position:absolute!important;left:0!important;top:0!important;width:100%!important;height:100%!important}',
    /* HUD 叠层模式下压掉会挡地图的弹窗（更新公告/反馈/帮助） */
    'body.tk-hud-mode #changelogBox,body.tk-hud-mode #feedbackBox,body.tk-hud-mode #helpBox,body.tk-hud-mode #shadowWeaponHelpBox,body.tk-hud-mode #mirrorPanel{display:none!important}',
    'body.tk-hud-mode .leaflet-control-zoom{margin-top:6px!important;margin-right:6px!important}',
    'body.tk-hud-mode .leaflet-control-attribution{display:none!important}'
  ].join('');

  /* 会被同步到 HUD 的 localStorage 键（显示相关，纯数据） */
  var SYNC_KEYS = [
    'totkmap.settings.v1',
    'totkmap.adv.v1',
    'totkmap.live.follow.v1',
    'totkmap.live.autolayer.v1',
    'totkmap.live.arrive.v1',
    'totkmap.live.hold.v1',
    'totkmap.lang.v1'
  ];

  function isHudPage() {
    return /[?&]hud=1(?:&|$)/.test(location.search);
  }

  function injectStyle(css) {
    var s = document.createElement('style');
    s.textContent = css;
    document.head.appendChild(s);
  }

  /* ---------- 地图页：HUD 模式 + 接收配置 ---------- */
  function initHudPage() {
    document.body.classList.add('tk-hud-mode');
    injectStyle(HUD_CSS);
    // 左侧栏：HUD 自己管展开/收起（用 .hud-panel-open），不依赖 app.js 的 .collapsed。
    var panel = document.getElementById('panel');
    var toggle = document.getElementById('panelToggle');
    if (toggle) {
      // capture 阶段拦截，阻止 app.js 的 toggle 也来切 .collapsed
      toggle.addEventListener('click', function (e) {
        e.stopImmediatePropagation();
        if (panel) {
          var open = panel.classList.toggle('hud-panel-open');
          toggle.textContent = open ? '»' : '«';
        }
      }, true);
    }

    // 接收 HUD 壳推来的配置，写回本地存储并重载（一次会话只应用一次）
    var applied = false;
    window.addEventListener('message', function (e) {
      var d = e.data;
      if (applied || !d || d.__totkHud !== true || !d.config) return;
      applied = true;
      try {
        Object.keys(d.config).forEach(function (k) {
          if (SYNC_KEYS.indexOf(k) >= 0 && d.config[k] != null) {
            localStorage.setItem(k, typeof d.config[k] === 'string' ? d.config[k] : JSON.stringify(d.config[k]));
          }
        });
        location.reload();
      } catch (err) { /* 隐私模式忽略 */ }
    });
  }

  /* ---------- 设置页：同步按钮 ---------- */
  function collectConfig() {
    var cfg = {};
    SYNC_KEYS.forEach(function (k) {
      var v = localStorage.getItem(k);
      if (v != null) {
        try { cfg[k] = JSON.parse(v); } catch (e) { cfg[k] = v; }
      }
    });
    return cfg;
  }

  function pushToCore() {
    var api = 'http://127.0.0.1:8766/hud/config';
    return fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(collectConfig())
    }).then(function (r) { return r.json(); })
      .then(function (j) { return !!(j && j.ok); })
      .catch(function () { return false; });
  }

  function initSettingsButton() {
    // 在「定位与视野」pane 顶部插入按钮，避免改 settings.html 基线
    var pane = document.querySelector('.sp-pane[data-pane="nav"]');
    if (!pane || document.getElementById('spHudSyncBtn')) return;
    var wrap = document.createElement('div');
    wrap.className = 'sp-card';
    wrap.innerHTML =
      '<h2 class="sp-card-title">HUD 叠层</h2>' +
      '<div class="sp-item">' +
      '<div class="sp-item-label"><span>把当前显示设置同步到游戏内 HUD</span></div>' +
      '<button type="button" id="spHudSyncBtn" class="sp-primary-btn">同步到 HUD</button>' +
      '</div>';
    pane.insertBefore(wrap, pane.firstChild);

    var btn = document.getElementById('spHudSyncBtn');
    btn.addEventListener('click', function () {
      var old = btn.textContent;
      btn.textContent = '同步中…';
      btn.disabled = true;
      pushToCore().then(function (ok) {
        btn.textContent = ok ? '已同步 ✓' : '同步失败（定位器未运行？）';
        btn.disabled = false;
        setTimeout(function () { btn.textContent = old; }, 2500);
      });
    });
  }

  /* 暴露给外部（调试 / 其他模块复用） */
  window.TOTK_HUD_SYNC = {
    isHudPage: isHudPage,
    collectConfig: collectConfig,
    pushToCore: pushToCore,
    syncKeys: SYNC_KEYS
  };

  if (isHudPage()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initHudPage);
    } else {
      initHudPage();
    }
  }
  if (document.getElementById('spNav')) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initSettingsButton);
    } else {
      initSettingsButton();
    }
  }

  /* ---------- 隐藏界面（只留地图 + 眼睛按钮） ----------
   * 最短路径：body.clean-mode 一个 class 收口，CSS 全隐藏，眼睛按钮留着恢复。
   * 不碰 style.css 基线；状态存 localStorage，刷新后保持。
   */
  var CLEAN_KEY = 'totkmap.cleanmode.v1';
  var CLEAN_CSS = [
    /* 眼睛按钮：固定在右上角，独立于右下角缩放控件 */
    '#btnClean{position:absolute!important;top:12px!important;right:12px!important;z-index:1000!important;width:36px!important;height:36px!important;font-size:17px!important;opacity:.75;background:rgba(20,20,24,.72)!important;color:#e8d9a8!important;border:1px solid rgba(232,217,168,.3)!important;border-radius:50%!important;cursor:pointer!important}',
    '#btnClean:hover{opacity:1!important}',
    /* 隐藏模式：藏掉所有 UI（含整个缩放控件），只留右上角眼睛 */
    'body.clean-mode #panel,body.clean-mode #panelToggle,body.clean-mode .bottom-bar,body.clean-mode #navPanel,body.clean-mode #zoomControls{display:none!important}',
    'body.clean-mode .leaflet-control-scale,body.clean-mode .leaflet-control-attribution{display:none!important}',
    'body.clean-mode #map{left:0!important;top:0!important;width:100%!important;height:100%!important}'
  ].join('');

  function initCleanMode() {
    var btn = document.getElementById('btnClean');
    if (!btn) return;
    injectStyle(CLEAN_CSS);
    var on = false;
    try { on = localStorage.getItem(CLEAN_KEY) === '1'; } catch (e) {}
    function apply() {
      document.body.classList.toggle('clean-mode', on);
      var t = window.I18N && window.I18N.t ? window.I18N.t('map.clean') : '隐藏界面（只留地图）';
      btn.title = t;
      btn.textContent = on ? '👁' : '👁';
    }
    apply();
    btn.addEventListener('click', function () {
      on = !on;
      apply();
      try { localStorage.setItem(CLEAN_KEY, on ? '1' : '0'); } catch (e) {}
    });
  }

  if (document.getElementById('btnClean')) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initCleanMode);
    } else {
      initCleanMode();
    }
  }
})();
