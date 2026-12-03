<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import NormalView from './views/NormalView.vue'
import AdvancedView from './views/AdvancedView.vue'
import FeedbackModal from './components/FeedbackModal.vue'
import * as core from './composables/useCore'

const mode = ref(location.hash.startsWith('#advanced') ? 'advanced' : 'normal')
// 支持 #advanced/relocate 这类深链（截图核对与"直接打开某一页"用）
const tab = ref((location.hash.match(/^#advanced\/([a-z]+)/) || [])[1] || 'logs')
const settingsOpen = ref(false)
const toast = ref('')
let toastTimer = null
let pollTimer = null
let progTimer = null
let updCheckTimer = null

const hasNewUpdate = computed(() => !!(core.upd.navReady || core.upd.mapReady))
function goUpdates() { mode.value = 'advanced'; tab.value = 'updates'; settingsOpen.value = false }

// ---------- 主题 ----------
const THEMES = [
  { id: 'zonai-gold', name: '王国暗金', bg: '#16191E', accent: '#EAC27E' },
  { id: 'parchment-gold', name: '古卷暖金', bg: '#F7F4EC', accent: '#B8862D' },
  { id: 'sheikah', name: '希卡石板', bg: '#111720', accent: '#22D3EE' },
  { id: 'mist', name: '晨雾微蓝', bg: '#F2F4F8', accent: '#2563EB' }
]
const theme = ref(localStorage.getItem('totknavi.theme') || 'zonai-gold')
const custom = ref(JSON.parse(localStorage.getItem('totknavi.custom') || '{"winBg":"#16191E","cardBg":"#1E2229","accent":"#EAC27E","text":"#F2EDE2"}'))
const customOn = ref(localStorage.getItem('totknavi.customOn') === '1')
const showCustom = ref(false)

// 界面缩放档位（CSS zoom：字体与排版等比放大，即时生效，不依赖 Wails 重启）
const ZOOMS = [
  { v: 1, label: '标准' },
  { v: 1.2, label: '大' },
  { v: 1.5, label: '超大' }
]
const zoom = ref(Number(localStorage.getItem('xnavi.zoom')) || 1)
function setZoom(v) {
  zoom.value = v
  localStorage.setItem('xnavi.zoom', String(v))
  // 内容（CSS zoom）与窗口尺寸同步等比放大，避免大字挤在小窗里
  try { window.go?.main?.App?.SetZoom?.(v) } catch (e) { /* 浏览器调试无绑定 */ }
}

const rootStyle = computed(() => {
  const s = { zoom: zoom.value }
  if (customOn.value) {
    const c = custom.value
    Object.assign(s, {
      '--win-bg': c.winBg, '--card-bg': c.cardBg, '--accent': c.accent,
      '--text-primary': c.text, '--subtle-bg': c.winBg, '--log-bg': c.winBg
    })
  }
  return s
})

function setTheme(id) {
  theme.value = id
  customOn.value = false
  localStorage.setItem('totknavi.theme', id)
  localStorage.setItem('totknavi.customOn', '0')
}
function applyCustom() {
  customOn.value = true
  localStorage.setItem('totknavi.custom', JSON.stringify(custom.value))
  localStorage.setItem('totknavi.customOn', '1')
}

// ---------- 开关（即时生效，先落本地） ----------
const opts = ref(JSON.parse(localStorage.getItem('xnavi.opts') || '{"autoMap":true,"autoSave":true,"preferLocal":true,"autoUpdate":true,"tipsRotate":true}'))
function setOpt(k) {
  localStorage.setItem('xnavi.opts', JSON.stringify(opts.value))
  window.dispatchEvent(new CustomEvent('xnavi-opts'))
  showToast('已保存')
}

// ---------- toast ----------
function showToast(msg) {
  toast.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 1800)
}
function copyTheme() {
  const txt = JSON.stringify({ theme: theme.value, custom: custom.value }, null, 2)
  navigator.clipboard?.writeText(txt).then(() => showToast('主题 JSON 已复制')).catch(() => showToast('复制失败'))
}

// ---------- 窗口控制 ----------
function minimise() { window.runtime?.WindowMinimise?.() }
function closeWin() { window.runtime?.Quit?.() }

// ---------- 数据轮询 ----------
onMounted(async () => {
  // 只启动界面：不拉 core。core 在用户点「开始定位」时才启动（见 useCore.startLocate）。
  // 结束上次残留的 core 进程，保证下次定位跑的是新代码、界面是干净待命。
  try { await window.go?.main?.App?.CleanupStaleCore?.() } catch (e) { /* 浏览器调试无绑定 */ }
  await core.ensureFreshStart()   // 兜底：若有 core 没被清掉，至少停它的定位
  try { core.lockVersion(await window.go?.main?.App?.Version?.()) } catch (e) { /* 浏览器调试无绑定 */ }
  // 应用已保存的缩放档位到窗口尺寸（CSS zoom 已由 rootStyle 生效）
  try { await window.go?.main?.App?.SetZoom?.(zoom.value) } catch (e) { /* 浏览器调试无绑定 */ }
  await core.initLogs()
  await core.refreshSaveInfo()
  await core.refreshOverlayStatus()
  // 启动时静默检查更新（受设置项 autoUpdate 控制；不自动拉起 core）
  if (opts.value.autoUpdate !== false) {
    core.checkUpdates().then(() => {
      let tries = 0
      updCheckTimer = setInterval(async () => {
        tries++
        await core.refreshUpdateState()
        if (!core.upd.busy || tries >= 25) {
          clearInterval(updCheckTimer)
          updCheckTimer = null
          if (core.upd.navReady || core.upd.mapReady) {
            showToast('发现新版本，点击版本号前往更新')
          }
        }
      }, 600)
    }).catch(() => { /* 忽略离线或调试模式 */ })
  }
  pollTimer = setInterval(core.refresh, 600)
  progTimer = setInterval(() => {
    if (core.overlay.open) core.refreshOverlayStatus()
    if (opts.value.autoSave === false) return
    core.refreshProgress()
    core.refreshSaveInfo()
  }, 2000)
})
onUnmounted(() => {
  if (toastTimer) clearTimeout(toastTimer)
  if (pollTimer) clearInterval(pollTimer)
  if (progTimer) clearInterval(progTimer)
  if (updCheckTimer) clearInterval(updCheckTimer)
})

function goLogs() { mode.value = 'advanced'; tab.value = 'logs'; settingsOpen.value = false }
</script>

<template>
  <div class="app-window" id="appWin" :data-theme="theme" :style="rootStyle">
    <header class="titlebar">
      <div class="brand-zone">
        <div class="brand-logo" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="12 2 19 21 12 16.5 5 21 12 2" />
          </svg>
        </div>
        <span class="brand-name">TOTKnavi</span>
        <button class="ver-chip" :title="hasNewUpdate ? '发现新版本，点击前往更新' : '查看版本与更新'" @click="goUpdates">
          <i v-if="hasNewUpdate" class="dot ok" style="margin-right:4px;"></i>
          <span class="mono">{{ core.version.value }}</span>
        </button>
      </div>

      <div class="segmented" :data-mode="mode">
        <div class="seg-slider"></div>
        <button class="seg-opt" :class="{ active: mode === 'normal' }" @click="mode = 'normal'">普通模式</button>
        <button class="seg-opt" :class="{ active: mode === 'advanced' }" @click="mode = 'advanced'">高级设置</button>
      </div>

      <div class="win-controls">
        <button class="icon-btn" title="设置" @click.stop="settingsOpen = !settingsOpen">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <button class="icon-btn" title="最小化" @click="minimise">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="5" y1="12" x2="19" y2="12" /></svg>
        </button>
        <button class="icon-btn close" title="关闭" @click="closeWin">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
        </button>
      </div>
    </header>

    <!-- 设置浮层 -->
    <div v-if="settingsOpen" class="popover open" @click.stop>
      <div class="pop-head">
        <span>设置</span>
        <button class="icon-btn" style="width:20px;height:20px;" @click="settingsOpen = false">✕</button>
      </div>
      <div class="pop-row"><span>界面大小</span>
        <span class="zoom-pills">
          <button v-for="z in ZOOMS" :key="z.v" class="zoom-pill" :class="{ active: zoom === z.v }" @click="setZoom(z.v)">{{ z.label }}</button>
        </span>
      </div>
      <div class="pop-sec">外观主题　<button class="text-link" style="font-size: var(--fs-xs);" @click="showCustom = !showCustom">自定义配色 ▾</button></div>
      <div class="theme-grid">
        <button v-for="t in THEMES" :key="t.id" class="theme-btn" :class="{ active: theme === t.id && !customOn }" @click="setTheme(t.id)">
          <span class="swatch"><i :style="{ background: t.bg }"></i><i :style="{ background: t.accent }"></i></span>{{ t.name }}
        </button>
      </div>
      <div v-if="showCustom" class="custom-theme-box">
        <div class="color-grid">
          <label class="color-item"><span>窗口底色</span><input type="color" v-model="custom.winBg" @input="applyCustom" /></label>
          <label class="color-item"><span>卡片底色</span><input type="color" v-model="custom.cardBg" @input="applyCustom" /></label>
          <label class="color-item"><span>主题强调</span><input type="color" v-model="custom.accent" @input="applyCustom" /></label>
          <label class="color-item"><span>文字主色</span><input type="color" v-model="custom.text" @input="applyCustom" /></label>
        </div>
        <div style="display:flex; gap:5px; justify-content:flex-end; padding-top:2px;">
          <button class="sm-btn" style="height:22px; font-size: var(--fs-xs);" @click="copyTheme">导出 JSON</button>
        </div>
      </div>

      <label class="pop-row"><span>定位成功后自动打开地图</span>
        <span class="sw"><input type="checkbox" v-model="opts.autoMap" @change="setOpt('autoMap')" /><span class="sw-track"><i></i></span></span>
      </label>
      <label class="pop-row"><span>自动同步存档</span>
        <span class="sw"><input type="checkbox" v-model="opts.autoSave" @change="setOpt('autoSave')" /><span class="sw-track"><i></i></span></span>
      </label>
      <label class="pop-row"><span>启动时检查更新</span>
        <span class="sw"><input type="checkbox" v-model="opts.autoUpdate" @change="setOpt('autoUpdate')" /><span class="sw-track"><i></i></span></span>
      </label>
      <label class="pop-row"><span>提示文字轮播</span>
        <span class="sw"><input type="checkbox" v-model="opts.tipsRotate" @change="setOpt('tipsRotate')" /><span class="sw-track"><i></i></span></span>
      </label>
    </div>

    <div class="window-body" @click="settingsOpen = false">
      <NormalView v-if="mode === 'normal'" @open-logs="goLogs" />
      <AdvancedView v-else :model-tab="tab" />
    </div>

    <!-- 反馈弹窗全局化：普通模式与高级设置共用，任意入口都能直接弹出 -->
    <FeedbackModal />

    <div class="toast" :class="{ show: !!toast }">{{ toast }}</div>
  </div>
</template>
