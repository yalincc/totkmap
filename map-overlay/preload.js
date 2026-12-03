// 注入：仅保留一条隐形拖拽区（不画任何按钮，UI 完全用地图自己的）
// 拖动：顶部 10px 透明区可拖窗口；关闭：Alt+F4 或 Ctrl+Alt+Q；穿透：Ctrl+Alt+H
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__overlay', {
  close: () => ipcRenderer.invoke('overlay:close'),
  toggleTop: () => ipcRenderer.invoke('overlay:toggle-top'),
  reload: () => ipcRenderer.invoke('overlay:reload'),
  home: () => ipcRenderer.invoke('overlay:home'),
  getState: () => ipcRenderer.invoke('overlay:get-state')
});

window.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('__ov_drag')) return;

  const style = document.createElement('style');
  style.textContent = `
    #__ov_drag {
      position: fixed; top: 0; left: 0; right: 0; height: 10px;
      z-index: 2147483000; -webkit-app-region: drag; pointer-events: auto;
      background: transparent;
    }
    #__ov_drag:hover { background: rgba(232,217,168,.12); }
    #__ov_chip {
      position: fixed; left: 50%; top: 14px; transform: translateX(-50%);
      z-index: 2147483001; background: rgba(12,14,18,.78); color: #cfc7a8;
      font: 11px "Microsoft YaHei", sans-serif; padding: 2px 9px; border-radius: 9px;
      opacity: 0; transition: opacity .2s; pointer-events: none;
    }
    #__ov_chip.show { opacity: 1; }
  `;
  document.head.appendChild(style);

  // 只有一条透明拖拽条，没有任何可见按钮
  const drag = document.createElement('div');
  drag.id = '__ov_drag';
  document.body.appendChild(drag);

  const chip = document.createElement('div');
  chip.id = '__ov_chip';
  chip.textContent = '纯显示模式 · Ctrl+Alt+H 恢复';
  document.body.appendChild(chip);

  // 压掉会挡地图的弹窗
  function killDialogs() {
    ['changelogBox', 'feedbackBox', 'helpBox', 'shadowWeaponHelpBox', 'mirrorPanel']
      .forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
    try {
      const t = document.querySelector('.foot-version');
      if (t) localStorage.setItem('totkmap_seen_ver', t.textContent.trim());
    } catch (e) {}
  }
  killDialogs();
  setTimeout(killDialogs, 600);
  setTimeout(killDialogs, 1800);

  ipcRenderer.on('click-through-changed', (_e, on) => {
    chip.classList.toggle('show', !!on);
  });
});
