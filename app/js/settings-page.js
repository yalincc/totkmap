(function () {
  'use strict';

  var ADV = window.TOTK_ADV;
  if (!ADV) return;

  var previewCanvas = document.getElementById('spPreviewCanvas');
  var dragSnapshot = null;
  var previewExpanded = false;
  var customImgEl = null;
  var customImgSrc = '';

  function $(id) { return document.getElementById(id); }

  function isEn() {
    return !!(window.I18N && window.I18N.getLang && window.I18N.getLang() === 'en');
  }

  function L(zh, en) {
    return isEn() ? en : zh;
  }

  function applyTexts() {
    var en = isEn();
    document.title = en ? 'TOTKmap · Advanced Settings' : 'TOTKmap · 高级设置';
    var back = $('spBackBtn');
    if (back) back.textContent = en ? '← Back to Map' : '← 返回地图';
    var title = $('spTitle');
    if (title) title.textContent = en ? 'Advanced Settings' : '高级设置';
    var langBtn = $('spLangBtn');
    if (langBtn) langBtn.textContent = en ? '中文' : 'EN';

    var tabMap = {
      perf: en ? '⚡ Performance' : '⚡ 性能与画质',
      nav: en ? '🧭 Nav & FOV' : '🧭 定位与视野',
      display: en ? '🗺️ Map & Labels' : '🗺️ 地图与标签',
      mobile: en ? '📱 Mobile UI' : '📱 手机设置'
    };
    document.querySelectorAll('#spNav .sp-tab').forEach(function (btn) {
      var k = btn.dataset.tab;
      if (tabMap[k]) btn.textContent = tabMap[k];
    });

    document.querySelectorAll('[data-zh]').forEach(function (el) {
      el.textContent = en ? (el.getAttribute('data-en') || el.textContent) : (el.getAttribute('data-zh') || el.textContent);
    });
    updateUndoBtn();
  }

  function setGroupActive(id, val) {
    var wrap = $(id);
    if (!wrap) return;
    var matched = false;
    wrap.querySelectorAll('.sp-opt[data-v]').forEach(function (b) {
      var hit = String(b.dataset.v) === String(val);
      if (hit) matched = true;
      b.classList.toggle('sel', hit);
    });
    var picker = wrap.querySelector('.sp-picker');
    if (picker) picker.classList.toggle('sel', !matched);
    var upload = wrap.querySelector('.sp-upload-btn');
    if (upload) upload.classList.toggle('sel', String(val) === 'custom');
  }

  function setRange(id, val, fmt) {
    var el = $(id);
    var out = $(id + 'V');
    if (el) el.value = val;
    if (out) out.textContent = fmt ? fmt(val) : String(val);
  }

  function updateUndoBtn() {
    var btn = $('spUndoBtn');
    if (!btn) return;
    var cnt = ADV.getUndoCount();
    btn.disabled = cnt === 0;
    btn.textContent = cnt ? (L('撤销', 'Undo') + ' (' + cnt + ')') : L('撤销', 'Undo');
  }

  function renderNavPreview() {
    if (!previewCanvas) return;
    var ctx = previewCanvas.getContext('2d');
    var w = 320, h = 150;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (previewCanvas.width !== w * dpr || previewCanvas.height !== h * dpr) {
      previewCanvas.width = w * dpr;
      previewCanvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#131b14';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(230, 205, 143, 0.08)';
    ctx.lineWidth = 1;
    for (var x = 20; x < w; x += 24) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (var y = 20; y < h; y += 24) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    ADV.drawPlayer(ctx, 118, 92, { verified: true, heading: -30, fovAngle: -30 });
    ctx.fillStyle = 'rgba(232,240,228,.55)';
    ctx.font = '11px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    var fps = ADV.getFpsCap();
    var fpsTxt = fps ? (fps + 'Hz') : L('随系统', 'Auto');
    var devTxt = ADV.isMobileDevice() ? L('手机', 'Mobile') : 'PC';
    ctx.fillText(L('预览 · ', 'Preview · ') + devTxt + ' ' + fpsTxt + ' · DPR ' + ADV.getEffectiveDpr().toFixed(1), w - 8, h - 6);
  }

  function renderMobilePreview() {
    var st = ADV.s;
    var mu = st.mobileUI || ADV.D.mobileUI;
    var stageW = 290;
    var stageH = 520;
    var scale = stageW / 390;

    var card = $('spPhoneCard');
    var zoom = $('spPhoneZoom');
    var mirror = $('spPhoneMirrorIcon');
    var tower = $('spPhoneTowerRow');
    var note = $('spPhoneNote');
    var aeTop = $('spPhoneAeTop');
    var aePrice = $('spPhoneAePrice');
    var aeSibs = $('spPhoneAeSibs');
    var aeDesc = $('spPhoneAeDesc');
    var expandBtn = $('spPhoneExpandBtn');

    if (card) {
      var targetW = Math.min(390 * (mu.cardWidthPct / 100), mu.cardMaxWidth) * scale;
      var maxVh = previewExpanded ? mu.fullMaxVh : mu.halfMaxVh;
      var targetH = stageH * (maxVh / 100);
      card.style.width = Math.round(targetW) + 'px';
      card.style.maxHeight = Math.round(targetH) + 'px';
      var pad = mu.density === 'tight' ? '6px 8px 7px' : (mu.density === 'compact' ? '8px 10px 9px' : '10px 12px 11px');
      card.style.padding = pad;
    }
    if (expandBtn) expandBtn.textContent = previewExpanded ? '⤡' : '⤢';
    if (zoom) zoom.classList.toggle('is-bottom', mu.zoomPos === 'bottom-right');
    if (mirror) mirror.classList.toggle('hidden', !!mu.hideMirror);
    if (tower) tower.classList.toggle('hidden', !!mu.hideTower);
    if (note) {
      note.classList.remove('clamp-2', 'clamp-3');
      if (!previewExpanded && mu.noteClamp === 2) note.classList.add('clamp-2');
      if (!previewExpanded && mu.noteClamp === 3) note.classList.add('clamp-3');
    }
    if (aeTop && aePrice && aeSibs && aeDesc) {
      var mode = previewExpanded ? 'full' : mu.armorMode;
      aeTop.classList.toggle('hidden', mode !== 'full');
      aeDesc.classList.toggle('hidden', mode !== 'full');
      aePrice.classList.toggle('hidden', mode === 'minimal');
      aeSibs.classList.toggle('hidden', mode === 'minimal');
    }
  }

  function syncUI() {
    var st = ADV.s;
    setGroupActive('spPcFps', st.pcFps);
    setGroupActive('spMobFps', st.mobileFps);
    setGroupActive('spMobDpr', st.mobileDprCap);

    setGroupActive('spFovShow', st.fov.show ? '1' : '0');
    setRange('spFovAngle', st.fov.angle, function (v) { return v + '°'; });
    setRange('spFovRadius', st.fov.radius, function (v) { return v + 'px'; });
    setRange('spFovAlphaStart', st.fov.alphaStart, function (v) { return v + '%'; });
    setRange('spFovAlphaEnd', st.fov.alphaEnd, function (v) { return v + '%'; });
    setRange('spFovFadeFrom', st.fov.fadeFrom, function (v) { return v + '%'; });
    if ($('spFovColor')) $('spFovColor').value = st.fov.color;
    setGroupActive('spFovColorPresets', st.fov.color.toLowerCase());

    setGroupActive('spArrowShape', st.arrow.shape);
    setGroupActive('spArrowRot', st.arrow.customRot);
    setRange('spArrowSize', st.arrow.size, function (v) { return Number(v).toFixed(1) + 'x'; });
    if ($('spArrowColor')) $('spArrowColor').value = st.arrow.color;
    setGroupActive('spArrowColorPresets', st.arrow.color.toLowerCase());
    setGroupActive('spArrowShadow', st.arrow.shadow ? '1' : '0');
    setRange('spArrowShadowBlur', st.arrow.shadowBlur, function (v) { return v + 'px'; });
    if ($('spArrowShadowColor')) $('spArrowShadowColor').value = st.arrow.shadowColor;
    if ($('spCustomImgRow')) $('spCustomImgRow').classList.toggle('hidden', st.arrow.shape !== 'custom' && !st.arrow.customImg);
    if ($('spClearCustomImg')) $('spClearCustomImg').classList.toggle('hidden', !st.arrow.customImg);

    setGroupActive('spDispLabelZoom', st.display.labelMinZoom);
    setGroupActive('spDispLabelLines', st.display.labelLines);
    setRange('spDispLabelSize', st.display.labelSizeDelta, function (v) { return (v > 0 ? '+' : '') + v + 'px'; });
    setRange('spDispAreaScale', st.display.areaSizeScale, function (v) { return Number(v).toFixed(1) + 'x'; });
    setRange('spDispAreaAlpha', st.display.areaAlpha, function (v) { return v + '%'; });
    if ($('spDispAreaColor')) $('spDispAreaColor').value = st.display.areaColor;
    setGroupActive('spDispAreaColorPresets', st.display.areaColor.toLowerCase());

    var mu = st.mobileUI || ADV.D.mobileUI;
    setRange('spMobCardVw', mu.cardWidthPct, function (v) { return v + '%'; });
    setRange('spMobCardMaxW', mu.cardMaxWidth, function (v) { return v + 'px'; });
    setRange('spMobPanelVw', mu.panelWidthPct, function (v) { return v + '%'; });
    setRange('spMobHalfVh', mu.halfMaxVh, function (v) { return v + 'vh'; });
    setRange('spMobFullVh', mu.fullMaxVh, function (v) { return v + 'vh'; });
    setGroupActive('spMobDensity', mu.density);
    setGroupActive('spMobZoomPos', mu.zoomPos);
    setGroupActive('spMobHideMirror', mu.hideMirror ? '1' : '0');
    setGroupActive('spMobArmorMode', mu.armorMode);
    setGroupActive('spMobNoteClamp', mu.noteClamp);
    setGroupActive('spMobHideTower', mu.hideTower ? '1' : '0');
    setGroupActive('spMobTaskCompact', mu.taskCompact ? '1' : '0');

    updateUndoBtn();
    renderNavPreview();
    renderMobilePreview();
  }

  function commitChange() {
    ADV.save();
    ADV.applyMobileUI();
    syncUI();
  }

  function bindGroup(id, setter) {
    var wrap = $(id);
    if (!wrap) return;
    wrap.querySelectorAll('.sp-opt[data-v]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ADV.pushUndo();
        setter(btn.dataset.v);
        commitChange();
      });
    });
  }

  function bindRange(id, setter) {
    var el = $(id);
    if (!el) return;
    el.addEventListener('pointerdown', function () { dragSnapshot = ADV.clone(ADV.s); });
    el.addEventListener('input', function () {
      if (!dragSnapshot) dragSnapshot = ADV.clone(ADV.s);
      setter(Number(el.value));
      commitChange();
    });
    el.addEventListener('change', function () {
      if (dragSnapshot) {
        ADV.pushUndo(dragSnapshot);
        dragSnapshot = null;
        updateUndoBtn();
      }
    });
  }

  function bindColor(id, setter) {
    var el = $(id);
    if (!el) return;
    el.addEventListener('focus', function () { dragSnapshot = ADV.clone(ADV.s); });
    el.addEventListener('input', function () {
      if (!dragSnapshot) dragSnapshot = ADV.clone(ADV.s);
      setter(el.value);
      commitChange();
    });
    el.addEventListener('change', function () {
      if (dragSnapshot) {
        ADV.pushUndo(dragSnapshot);
        dragSnapshot = null;
        updateUndoBtn();
      }
    });
  }

  function activateTab(tabName) {
    var valid = ['perf', 'nav', 'display', 'mobile'];
    var target = valid.indexOf(tabName) >= 0 ? tabName : (ADV.isMobileDevice() ? 'mobile' : 'perf');
    document.querySelectorAll('#spNav .sp-tab').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === target);
    });
    document.querySelectorAll('#spMain .sp-pane').forEach(function (p) {
      p.classList.toggle('active', p.dataset.pane === target);
    });
    if (location.hash !== '#' + target) {
      try { history.replaceState(null, '', '#' + target); } catch (e) {}
    }
  }

  function init() {
    var hashTab = (location.hash || '').replace('#', '');
    activateTab(hashTab);

    document.querySelectorAll('#spNav .sp-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateTab(btn.dataset.tab);
      });
    });

    window.addEventListener('hashchange', function () {
      activateTab((location.hash || '').replace('#', ''));
    });

    var langBtn = $('spLangBtn');
    if (langBtn && window.I18N) {
      langBtn.addEventListener('click', function () {
        window.I18N.setLang(isEn() ? 'zh' : 'en');
        applyTexts();
        syncUI();
      });
    }

    var toggleExpand = function () {
      previewExpanded = !previewExpanded;
      renderMobilePreview();
    };
    if ($('spPreviewToggleExpand')) $('spPreviewToggleExpand').addEventListener('click', toggleExpand);
    if ($('spPhoneExpandBtn')) $('spPhoneExpandBtn').addEventListener('click', toggleExpand);

    bindGroup('spPcFps', function (v) { ADV.s.pcFps = Number(v); });
    bindGroup('spMobFps', function (v) { ADV.s.mobileFps = Number(v); });
    bindGroup('spMobDpr', function (v) { ADV.s.mobileDprCap = Number(v); });

    bindGroup('spFovShow', function (v) { ADV.s.fov.show = (v === '1'); });
    bindRange('spFovAngle', function (v) { ADV.s.fov.angle = v; });
    bindRange('spFovRadius', function (v) { ADV.s.fov.radius = v; });
    bindRange('spFovAlphaStart', function (v) { ADV.s.fov.alphaStart = v; });
    bindRange('spFovAlphaEnd', function (v) { ADV.s.fov.alphaEnd = v; });
    bindRange('spFovFadeFrom', function (v) { ADV.s.fov.fadeFrom = v; });
    bindGroup('spFovColorPresets', function (v) { ADV.s.fov.color = v; });
    bindColor('spFovColor', function (v) { ADV.s.fov.color = v; });

    bindGroup('spArrowShape', function (v) { ADV.s.arrow.shape = v; });
    bindGroup('spArrowRot', function (v) { ADV.s.arrow.customRot = Number(v); });
    bindRange('spArrowSize', function (v) { ADV.s.arrow.size = v; });
    bindGroup('spArrowColorPresets', function (v) { ADV.s.arrow.color = v; });
    bindColor('spArrowColor', function (v) { ADV.s.arrow.color = v; });
    bindGroup('spArrowShadow', function (v) { ADV.s.arrow.shadow = (v === '1'); });
    bindRange('spArrowShadowBlur', function (v) { ADV.s.arrow.shadowBlur = v; });
    bindColor('spArrowShadowColor', function (v) { ADV.s.arrow.shadowColor = v; });

    bindGroup('spDispLabelZoom', function (v) { ADV.s.display.labelMinZoom = Number(v); });
    bindGroup('spDispLabelLines', function (v) { ADV.s.display.labelLines = Number(v); });
    bindRange('spDispLabelSize', function (v) { ADV.s.display.labelSizeDelta = v; });
    bindRange('spDispAreaScale', function (v) { ADV.s.display.areaSizeScale = v; });
    bindRange('spDispAreaAlpha', function (v) { ADV.s.display.areaAlpha = v; });
    bindGroup('spDispAreaColorPresets', function (v) { ADV.s.display.areaColor = v; });
    bindColor('spDispAreaColor', function (v) { ADV.s.display.areaColor = v; });

    bindRange('spMobCardVw', function (v) { ADV.s.mobileUI.cardWidthPct = v; });
    bindRange('spMobCardMaxW', function (v) { ADV.s.mobileUI.cardMaxWidth = v; });
    bindRange('spMobPanelVw', function (v) { ADV.s.mobileUI.panelWidthPct = v; });
    bindRange('spMobHalfVh', function (v) { ADV.s.mobileUI.halfMaxVh = v; });
    bindRange('spMobFullVh', function (v) { ADV.s.mobileUI.fullMaxVh = v; });
    bindGroup('spMobDensity', function (v) { ADV.s.mobileUI.density = v; });
    bindGroup('spMobZoomPos', function (v) { ADV.s.mobileUI.zoomPos = v; });
    bindGroup('spMobHideMirror', function (v) { ADV.s.mobileUI.hideMirror = (v === '1'); });
    bindGroup('spMobArmorMode', function (v) { ADV.s.mobileUI.armorMode = v; });
    bindGroup('spMobNoteClamp', function (v) { ADV.s.mobileUI.noteClamp = Number(v); });
    bindGroup('spMobHideTower', function (v) { ADV.s.mobileUI.hideTower = (v === '1'); });
    bindGroup('spMobTaskCompact', function (v) { ADV.s.mobileUI.taskCompact = (v === '1'); });

    var up = $('spArrowUpload');
    if (up) {
      up.addEventListener('change', function () {
        var file = up.files && up.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            var maxSide = 128;
            var scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
            var cw = Math.max(16, Math.round(img.naturalWidth * scale));
            var ch = Math.max(16, Math.round(img.naturalHeight * scale));
            var c = document.createElement('canvas');
            c.width = cw; c.height = ch;
            c.getContext('2d').drawImage(img, 0, 0, cw, ch);
            ADV.pushUndo();
            ADV.s.arrow.customImg = c.toDataURL('image/png');
            ADV.s.arrow.shape = 'custom';
            commitChange();
            ADV.showToast(L('已应用自定义导航图标', 'Custom player icon applied'));
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
        up.value = '';
      });
    }

    var clr = $('spClearCustomImg');
    if (clr) {
      clr.addEventListener('click', function () {
        ADV.pushUndo();
        ADV.s.arrow.customImg = '';
        if (ADV.s.arrow.shape === 'custom') ADV.s.arrow.shape = 'arrow';
        commitChange();
      });
    }

    if ($('spUndoBtn')) {
      $('spUndoBtn').addEventListener('click', function () {
        ADV.undo();
        syncUI();
      });
    }
    if ($('spResetBtn')) {
      $('spResetBtn').addEventListener('click', function () {
        ADV.reset();
        syncUI();
      });
    }
    if ($('spExportBtn')) {
      $('spExportBtn').addEventListener('click', function () {
        ADV.exportJson();
      });
    }

    applyTexts();
    syncUI();

    ADV.measureDisplayHz(function (hz) {
      var hint = $('spHzHint');
      if (!hint) return;
      var dev = ADV.isMobileDevice() ? L('手机端', 'Mobile') : L('PC端', 'Desktop');
      hint.textContent = hz ? (dev + ' · ' + L('屏幕约 ', 'Screen ~') + hz + 'Hz') : dev;
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
