// 注入自绘标题栏：无系统边框，右上角 4 个按钮（关闭 / 置顶 / 刷新 / 主页），顶部可拖动。
// 用 preload 在页面 DOM 就绪后注入，不依赖被加载页面本身。
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// 暴露给页面的安全 API（页面里 window.__overlay 可用，但页面不需要主动用）
contextBridge.exposeInMainWorld('__overlay', {
  close: () => ipcRenderer.invoke('overlay:close'),
  toggleTop: () => ipcRenderer.invoke('overlay:toggle-top'),
  reload: () => ipcRenderer.invoke('overlay:reload'),
  home: () => ipcRenderer.invoke('overlay:home'),
  getState: () => ipcRenderer.invoke('overlay:get-state')
});

window.addEventListener('DOMContentLoaded', () => {
  // 避免重复注入（刷新时会重新 DOMContentLoaded，但每次都是新文档，不会叠加）
  if (document.getElementById('__ov_bar')) return;

  const style = document.createElement('style');
  style.textContent = `
    #__ov_bar {
      position: fixed; top: 0; left: 0; right: 0; height: 26px;
      display: flex; align-items: center; justify-content: flex-end;
      gap: 4px; padding: 0 6px; z-index: 2147483000;
      -webkit-app-region: drag;
      background: linear-gradient(180deg, rgba(12,14,18,.82), rgba(12,14,18,.45) 70%, transparent);
      pointer-events: none;
    }
    #__ov_bar button {
      -webkit-app-region: no-drag;
      pointer-events: auto;
      width: 22px; height: 22px; border-radius: 5px;
      border: 1px solid rgba(232,217,168,.28);
      background: rgba(255,255,255,.07);
      color: #e8d9a8; font-size: 12px; line-height: 1;
      cursor: pointer; display: flex; align-items: center; justify-content: center;
      transition: background .15s, opacity .15s;
    }
    #__ov_bar button:hover { background: rgba(232,217,168,.22); }
    #__ov_bar button.is-off { opacity: .45; }
    #__ov_bar .__ov-close:hover { background: rgba(210,70,70,.75); color: #fff; }
    #__ov_chip {
      position: fixed; left: 50%; top: 30px; transform: translateX(-50%);
      z-index: 2147483000; background: rgba(12,14,18,.78); color: #cfc7a8;
      font: 11px "Microsoft YaHei", sans-serif; padding: 2px 9px; border-radius: 9px;
      opacity: 0; transition: opacity .2s; pointer-events: none;
    }
    #__ov_chip.show { opacity: 1; }
  `;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = '__ov_bar';
  bar.innerHTML = `
    <button class="__ov-close" title="关闭">✕</button>
    <button class="__ov-top" title="置顶开关">⇧</button>
    <button class="__ov-reload" title="刷新">↻</button>
    <button class="__ov-home" title="回到主页">⌂</button>
  `;
  document.body.appendChild(bar);

  const chip = document.createElement('div');
  chip.id = '__ov_chip';
  chip.textContent = '纯显示模式 · Ctrl+Alt+H 恢复操作';
  document.body.appendChild(chip);

  // 压掉会挡地图的弹窗（不依赖网页 CSS 是否被缓存）：直接移除更新公告/反馈/帮助
  function killDialogs() {
    ['changelogBox', 'feedbackBox', 'helpBox', 'shadowWeaponHelpBox', 'mirrorPanel']
      .forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
    // 记一次已读版本，避免下次再弹（拿页面上的版本号）
    try {
      const t = document.querySelector('.foot-version');
      if (t) localStorage.setItem('totkmap_seen_ver', t.textContent.trim());
    } catch (e) {}
  }
  killDialogs();
  // 有些弹窗是延迟打开的，再补两拍
  setTimeout(killDialogs, 600);
  setTimeout(killDialogs, 1800);

  const api = window.__overlay;
  bar.querySelector('.__ov-close').onclick = () => api.close();
  bar.querySelector('.__ov-reload').onclick = () => api.reload();
  bar.querySelector('.__ov-home').onclick = () => api.home();
  const topBtn = bar.querySelector('.__ov-top');
  topBtn.onclick = () => {
    api.toggleTop().then(on => topBtn.classList.toggle('is-off', !on));
  };
  api.getState().then(s => topBtn.classList.toggle('is-off', !s.onTop));

  ipcRenderer.on('click-through-changed', (_e, on) => {
    chip.classList.toggle('show', !!on);
  });
});
