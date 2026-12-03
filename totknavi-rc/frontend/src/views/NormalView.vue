<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import RingButton from '../components/RingButton.vue'
import { EDITION, stateDef, regionOf } from '../composables/states'
import * as core from '../composables/useCore'

const emit = defineEmits(['open-logs'])
const opts = ref(JSON.parse(localStorage.getItem('xnavi.opts') || '{"autoMap":true,"autoSave":true,"preferLocal":true,"autoUpdate":true,"tipsRotate":true}'))

const fam = computed(() => core.family.value || 'emu')
const def = computed(() => stateDef(core.phase.value, fam.value))
const steps = computed(() => (EDITION[fam.value] || EDITION.emu).steps)
const running = computed(() => core.phase.value !== 'idle')

// ---- 引导文案：多条轮播 4.2s，单条静态（照原型 renderGuide）----
const guideText = ref('')
let guideTimer = null
let fadeTimer = null
function renderGuide() {
  clearInterval(guideTimer); clearTimeout(fadeTimer); guideTimer = null
  const tips = def.value.subTips
  if (tips && tips.length > 1 && opts.value.tipsRotate !== false) {
    let i = 0
    guideText.value = tips[0]
    guideTimer = setInterval(() => {
      guideText.value = ''
      fadeTimer = setTimeout(() => {
        i = (i + 1) % tips.length
        guideText.value = tips[i]
      }, 260)
    }, 4200)
  } else {
    guideText.value = def.value.sub || (tips && tips[0]) || ''
  }
}
watch(() => core.phase.value + '|' + fam.value, renderGuide)
function onOptsChanged() {
  try { opts.value = JSON.parse(localStorage.getItem('xnavi.opts') || '{}') } catch (e) { /* 忽略 */ }
  renderGuide()
}
onMounted(() => { renderGuide(); window.addEventListener('xnavi-opts', onOptsChanged) })
onUnmounted(() => { clearInterval(guideTimer); clearTimeout(fadeTimer); window.removeEventListener('xnavi-opts', onOptsChanged) })

// ---- 坐标 chip（常驻占位：未定位时显示待命文案，定位后切为真实三层标识 + 区域与坐标）----
const shrine = computed(() => def.value.tone === 'gold')
const layerLabel = computed(() => {
  if (!core.pos.ok) return ''
  if (core.pos.layer === 20) return '天空'
  if (core.pos.layer === 19) return '地下'
  return '地上'
})
const coordRegion = computed(() => {
  if (!core.pos.ok) return '未定位'
  if (shrine.value) return '神庙内 · 红点停在入口'
  return `${layerLabel.value} · ${regionOf(core.pos)}`
})
const coordNums = computed(() => core.pos.ok
  ? `${core.pos.gx.toFixed(0)}, ${core.pos.gy.toFixed(0)}, ${core.pos.gz.toFixed(0)}`
  : '—, —, —')

async function copyPos() {
  if (!core.pos.ok) return
  const txt = `${core.pos.gx.toFixed(1)}, ${core.pos.gy.toFixed(1)}, ${core.pos.gz.toFixed(1)}`
  try { await navigator.clipboard.writeText(txt) } catch (e) { /* 浏览器可能禁剪贴板 */ }
}

// ---- 存档行 ----
const hasSave = computed(() => core.counts.shrine[1] > 0)
const shrineTxt = computed(() => hasSave.value ? `${core.counts.shrine[0]}/${core.counts.shrine[1]}` : '—')
const korokTxt = computed(() => hasSave.value ? `${core.counts.korok[0]}/${core.counts.korok[1]}` : '—')
// 存档相对时间：刚刚 / N 分钟前 / N 小时前（对齐旧版的"刚刚"口径）
const saveAgeText = computed(() => {
  const t = core.saveInfo.saveMtime
  if (!t || t <= 0) return ''
  const sec = Math.max(0, Math.floor(Date.now() / 1000 - t))
  if (sec < 60) return '刚刚'
  if (sec < 3600) return Math.floor(sec / 60) + ' 分钟前'
  if (sec < 86400) return Math.floor(sec / 3600) + ' 小时前'
  return Math.floor(sec / 86400) + ' 天前'
})
const saveStateText = computed(() => {
  if (!hasSave.value) return opts.value.autoSave ? '跟随后自动读取' : '未读取'
  return saveAgeText.value || (opts.value.autoSave ? '自动同步' : '刚刚')
})
const saveBtnText = computed(() => readingSave.value ? '读取中' : (hasSave.value ? '刷新' : '读取'))
const saveDotClass = computed(() => hasSave.value ? 'ok' : (core.connected.value ? 'busy' : ''))

const readingSave = ref(false)
async function readSave() {
  if (readingSave.value) return
  readingSave.value = true
  try {
    await core.syncSaveOnly()
  } finally {
    readingSave.value = false
  }
}

// ---- 底栏（照原型 refreshFooter）----
const procText = computed(() => {
  const s = core.phase.value
  if (s === 'idle') return '未检测'
  if (s === 'hunt') return '查找中'
  if (s === 'lost') return '已断开'
  return core.platformName.value || (fam.value === 'pc' ? 'TotK-PC' : '模拟器')
})
const procDotClass = computed(() => {
  const s = core.phase.value
  if (s === 'idle') return ''
  if (s === 'hunt') return 'busy'
  if (s === 'lost') return 'err'
  return 'ok'
})
const mapOn = computed(() => ['follow', 'relock', 'shrine'].includes(core.phase.value))
const mapText = computed(() => mapOn.value ? '在线' : '未连接')
const mapDotClass = computed(() => mapOn.value ? 'ok' : '')

const toggling = ref(false)
async function toggleNav() {
  if (toggling.value) return
  toggling.value = true
  try {
    if (running.value) await core.stopLocate()
    else await core.startLocate()
  } finally {
    toggling.value = false
  }
}

function openMap() { core.openMap() }

// ---- 无边框小地图浮窗控制小卡 ----
const ovPanelOpen = ref(false)
const ovSrcLabel = computed(() => {
  if (!core.overlay.open) return core.overlay.config.source === 'online' ? '在线' : '优先本地'
  return core.overlay.actualSource === 'local' ? '本地' : '在线'
})
const ovHotkeyLabel = computed(() => core.overlay.config.hotkey && core.overlay.config.hotkey !== 'NONE' ? core.overlay.config.hotkey : '')

async function onOverlayBtn() {
  if (core.overlay.busy) return
  if (!core.overlay.open) {
    await core.openOverlay()
    ovPanelOpen.value = true
  } else {
    ovPanelOpen.value = !ovPanelOpen.value
  }
}
async function toggleOvLock() {
  await core.setOverlayLocked(!core.overlay.locked)
}
async function toggleOvClickThrough(e) {
  await core.updateOverlayConfig({ clickThrough: !!e.target.checked })
}
async function toggleOvSyncDisplay(e) {
  await core.updateOverlayConfig({ syncDisplay: !!e.target.checked })
}
async function onOvOpacity(e) {
  await core.updateOverlayConfig({ opacity: Number(e.target.value) })
}
async function setOvSource(src) {
  if (core.overlay.config.source === src) return
  await core.updateOverlayConfig({ source: src })
  if (core.overlay.open) {
    await core.closeOverlay()
    await core.openOverlay()
  }
}
async function closeOv() {
  await core.closeOverlay()
  ovPanelOpen.value = false
}
</script>

<template>
  <section class="mode-view" @click="ovPanelOpen = false">
    <div class="n-stage">
      <p class="n-title" :class="def.tone">{{ def.title }}</p>

      <div class="n-guidewrap">
        <div class="n-guide" :class="def.tone">{{ guideText }}</div>
      </div>

      <div class="n-subline">
        <button class="loc-chip" :class="{ gold: shrine, idle: !core.pos.ok }" :title="core.pos.ok ? '点击复制坐标' : '尚未获取坐标'" @click="copyPos">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
          </svg>
          <span>{{ coordRegion }}</span>
          <span class="coord mono">{{ coordNums }}</span>
        </button>
      </div>

      <div class="orbwrap">
        <RingButton :count="steps.length" :done="def.done" :cur="def.cur" :tone="def.tone" />
        <button class="orb" :class="{ running }" :data-icon="running ? 'stop' : 'play'" @click="toggleNav"
                :title="running ? '停止导航' : '开始导航'">
          <span class="orb-ico">
            <svg data-ic="play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg>
            <svg data-ic="stop" viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
          </span>
          <span class="orb-txt">{{ def.btn }}</span>
        </button>
      </div>

      <div class="saverow">
        <span class="dot" :class="saveDotClass"></span>
        <span class="save-lbl">存档</span>
        <span class="save-state">{{ saveStateText }}</span>
        <span class="save-nums mono">神庙 <b>{{ shrineTxt }}</b> · 呀哈哈 <b>{{ korokTxt }}</b></span>
        <span class="spacer"></span>
        <button class="mini-btn" @click="readSave">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 12a8 8 0 1 1-2.5-5.8" /><polyline points="20 4 20 9 15 9" />
          </svg>
          <span>{{ saveBtnText }}</span>
        </button>
      </div>
    </div>

    <footer class="footer">
      <div class="runstats">
        <span class="run"><i class="dot" :class="procDotClass"></i>游戏 <b>{{ procText }}</b></span>
        <span class="run"><i class="dot" :class="mapDotClass"></i>地图 <b>{{ mapText }}</b></span>
      </div>
      <div class="foot-right">
        <button class="foot-btn" @click="core.openFeedbackGlobal()">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
          反馈问题
        </button>
        <button class="foot-btn" :class="{ primary: core.overlay.open }" :disabled="core.overlay.busy"
                :title="core.overlay.open ? '管理游戏内小地图浮窗' : '一键打开无边框置顶小地图浮窗'"
                @click.stop="onOverlayBtn">
          <i v-if="core.overlay.open" class="dot" :class="core.overlay.visible ? 'ok' : 'busy'"></i>
          <svg v-else width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" /><rect x="12" y="12" width="7" height="7" rx="1" />
          </svg>
          <span>{{ core.overlay.busy ? '启动中' : '小窗' }}</span>
        </button>
        <button class="foot-btn primary" @click="openMap">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" /><polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
          </svg>
          <span>打开地图</span>
        </button>
      </div>
    </footer>

    <!-- 游戏内小地图浮窗控制小卡 -->
    <div v-if="ovPanelOpen" class="ov-pop" @click.stop>
      <div class="pop-head">
        <span>小地图浮窗 <em class="ov-badge">{{ ovSrcLabel }}</em></span>
        <div class="ov-head-acts">
          <button v-if="core.overlay.open" class="sm-btn ov-close-btn" @click="closeOv">关闭浮窗</button>
          <button class="icon-btn" style="width:20px;height:20px;" @click="ovPanelOpen = false">✕</button>
        </div>
      </div>

      <div v-if="core.overlay.error" class="ov-err">{{ core.overlay.error }}</div>

      <div class="ov-btn-row">
        <button v-if="!core.overlay.open" class="sm-btn primary" :disabled="core.overlay.busy" @click="core.openOverlay()">打开浮窗</button>
        <template v-else>
          <button class="sm-btn" :class="{ primary: !core.overlay.locked }" @click="toggleOvLock">
            {{ core.overlay.locked ? '调整位置' : '锁定无边框' }}
          </button>
          <button class="sm-btn" @click="core.toggleOverlayVisible()">
            {{ core.overlay.visible ? '隐藏' : '显示' }}<template v-if="ovHotkeyLabel"> ({{ ovHotkeyLabel }})</template>
          </button>
          <button class="sm-btn" title="恢复到屏幕右下角默认尺寸" @click="core.resetOverlayPosition()">重置</button>
        </template>
      </div>

      <div class="pop-row">
        <span>地图来源<small>打开地图与浮窗共用</small></span>
        <span class="zoom-pills">
          <button class="zoom-pill" :class="{ active: core.overlay.config.source !== 'online' }" @click="setOvSource('local')">优先本地</button>
          <button class="zoom-pill" :class="{ active: core.overlay.config.source === 'online' }" @click="setOvSource('online')">在线</button>
        </span>
      </div>

      <div class="pop-row">
        <span>浮窗形状</span>
        <span class="zoom-pills">
          <button class="zoom-pill" :class="{ active: core.overlay.config.shape !== 'circle' }" @click="core.updateOverlayConfig({ shape: 'rect' })">方形</button>
          <button class="zoom-pill" :class="{ active: core.overlay.config.shape === 'circle' }" @click="core.updateOverlayConfig({ shape: 'circle' })">圆形</button>
        </span>
      </div>

      <div class="pop-row">
        <span>显隐热键</span>
        <span class="zoom-pills">
          <button v-for="hk in ['F8', 'F9', 'ALT+M', 'NONE']" :key="hk" class="zoom-pill" :class="{ active: core.overlay.config.hotkey === hk }" @click="core.updateOverlayConfig({ hotkey: hk })">{{ hk === 'NONE' ? '关' : hk }}</button>
        </span>
      </div>

      <label class="pop-row">
        <span>同步显示分类</span>
        <span class="sw"><input type="checkbox" :checked="core.overlay.config.syncDisplay !== false" @change="toggleOvSyncDisplay" /><span class="sw-track"><i></i></span></span>
      </label>

      <label class="pop-row">
        <span>鼠标穿透</span>
        <span class="sw"><input type="checkbox" :checked="core.overlay.config.clickThrough" @change="toggleOvClickThrough" /><span class="sw-track"><i></i></span></span>
      </label>

      <div class="pop-row">
        <span>不透明度 <b class="mono">{{ core.overlay.config.opacity }}%</b></span>
        <input class="ov-range" type="range" min="30" max="100" step="5" :value="core.overlay.config.opacity" @input="onOvOpacity" />
      </div>
    </div>
  </section>
</template>
