// useCore.js — 与 xnavi-core 的 HTTP 契约层（新界面唯一的数据来源）。
//
// 契约（定稿 D5）：
//   GET  /control  → {locate:{running,phase,key,family,pid}, save:{running,path}}
//   POST /control  {"target":"locate","action":"start"|"stop","pid":N}
//   GET  /processes→ {items:[{pid,exe,loaded}]}
//   GET  /pos      → 位置 + 进度摘要（沿用老契约，网页端复用）
//   GET  /progress → 探索度
//
// 注意：core 的 HTTP 端口可能是 8766~8770（被占时顺延），启动时探一遍。

import { reactive, ref } from 'vue'

const PORTS = [8766, 8767, 8768, 8769, 8770]

export const api = ref('')          // 已发现的 core 地址，空 = 未连上
export const connected = ref(false)
export const phase = ref('idle')     // idle|hunt|scan|confirm|follow|relock|shrine|lost
export const locateRunning = ref(false)
export const key = ref('')           // totkpc|eden|ryujinx
export const family = ref('emu')     // emu|pc
export const pid = ref(0)
export const platformName = ref('')
export const forcedKey = ref('auto')   // auto | totkpc | ryujinx | eden（手动指定）
export const savePath = ref('')

export const pos = reactive({ ok: false, gx: 0, gy: 0, gz: 0, layer: 18 })
export const counts = reactive({ shrine: [0, 0], korok: [0, 0] })
// TOTK 21 项探索度完整数据
export const progressAll = reactive({ counts: {}, stats: {}, ok: false })

function toPair(v) {
  if (!v) return [0, 0]
  if (Array.isArray(v)) return [v[0] || 0, v[1] || 0]
  if (typeof v === 'object') return [v.done || 0, v.total || 0]
  return [0, 0]
}
export const saveSource = ref('')
export const saveKey = ref('')     // 当前真实存档所属平台钥匙
// 全局反馈弹窗状态：普通模式/高级设置都能直接弹出，不必先跳到运行日志页
export const feedbackOpen = ref(false)
export const feedbackTag = ref('wrong')
export function openFeedbackGlobal(tag) {
  if (tag) feedbackTag.value = tag
  feedbackOpen.value = true
}

export const logs = ref([])
export const version = ref('')
export const verified = ref(false)   // 是否完全锁定（自动打开地图的判据）
export const lanUrl = ref('')        // core 算好的局域网地址（/pos.lanUrl，默认路由 IPv4）
export const savePathReal = ref('')  // 当前真实存档路径（/pos.save）
export const saveMtime = ref(0)      // 存档修改时间（/progress.saveMtime）
export const playtime = ref('')      // 游戏时长
export const gameVer = ref('')       // 游戏版本（暂用 core 上报）
export const emuVer = ref('')        // 模拟器版本（暂用 core 上报）
export const profileName = ref('')   // PC 版当前生效的 L1 配置单名称

// 存档信息：直接读 status.json（对齐 v3.3.4），比 /pos 可靠
export const saveInfo = reactive({ save: '', saveSource: '', saveMtime: 0, playtime: 0, key: '', emuVer: '' })
export async function refreshSaveInfo() {
  const w = window
  if (!w.go?.main?.App?.SaveInfo) return saveInfo
  try {
    const j = await w.go.main.App.SaveInfo()
    if (j) {
      Object.assign(saveInfo, j)
      // 18 项探索度跟存档信息一起读（status.json 比 /progress 可靠）。
      // 没有当前存档时同步清空——进度和存档要么都在、要么都没有，不留旧档残影。
      if (j.counts && Object.keys(j.counts).length) {
        progressAll.counts = j.counts
        progressAll.stats = j.stats || {}
        progressAll.ok = true
        if (j.counts['神庙'] || j.counts.shrine) counts.shrine = toPair(j.counts['神庙'] || j.counts.shrine)
        if (j.counts['克洛格'] || j.counts.korok) counts.korok = toPair(j.counts['克洛格'] || j.counts.korok)
      } else {
        progressAll.counts = {}
        progressAll.stats = {}
        progressAll.ok = false
        counts.shrine = [0, 0]
        counts.korok = [0, 0]
      }
    }
  } catch (e) { /* 忽略抖动 */ }
  return saveInfo
}

let versionLocked = false
let mapAutoOpened = false  // 本会话是否已自动开过网页（只开一次）
let mapArmed = false       // 用户主动点了定位，等待锁定后开网页

// lockVersion 由 App 用 Go 侧版本号锁定，避免被 core 的 /pos 覆盖（core 仍报旧的 v3.3.4）
export function lockVersion(v) {
  if (v) { version.value = v; versionLocked = true }
}

// ---- 端口发现：认 app=="xnavi" 指纹，不要求 ok:true（停定位时也要能连上）----
export async function discover() {
  for (const p of PORTS) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/pos?who=gui&t=${Date.now()}`, {
        cache: 'no-store', signal: AbortSignal.timeout(600)
      })
      if (!r.ok) continue
      const j = await r.json()
      if (j && (j.app === 'totknavi' || 'gx' in j)) {
        api.value = `http://127.0.0.1:${p}`
        connected.value = true
        return true
      }
    } catch (e) { /* 该口没服务，试下一个 */ }
  }
  connected.value = false
  api.value = ''
  return false
}

async function jget(path) {
  const r = await fetch(api.value + path + (path.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' })
  return await r.json()
}

async function jpost(path, body) {
  const r = await fetch(api.value + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  return await r.json()
}

// ---- 打开在线地图：走系统默认浏览器（Wails 绑定），不是 WebView2 内置窗口 ----
export function openMap() {
  const w = window
  if (w.go?.main?.App?.OpenMap) {
    try { w.go.main.App.OpenMap(); return } catch (e) { /* 下面兜底 */ }
  }
  window.open('https://totk.yalin.site/?follow=1', '_blank')
}

// 用系统默认浏览器打开外部链接（网盘 / GitHub / 官网）。
export function openUrl(url) {
  const w = window
  if (w.go?.main?.App?.OpenUrl) {
    try { w.go.main.App.OpenUrl(url); return } catch (e) { /* 下面兜底 */ }
  }
  window.open(url, '_blank')
}

// resetMapAutoOpen 保留给外部显式复位（默认不用；整个会话只自动开一次网页）
export function resetMapAutoOpen() { mapAutoOpened = false; mapArmed = false }

// ---- 轮询：一次拿齐 control + pos ----
// core 没启动（api 为空）时直接返回——界面显示待命，探端口只在用户点定位时做。
export async function refresh() {
  if (!api.value) return
  try {
    const [c, p] = await Promise.all([jget('/control'), jget('/pos')])
    if (c && c.locate) {
      phase.value = c.locate.phase || 'idle'
      locateRunning.value = !!c.locate.running
      key.value = c.locate.key || ''
      family.value = c.locate.family || 'emu'
      pid.value = c.locate.pid || 0
      platformName.value = c.locate.name || ''
      forcedKey.value = c.locate.forced || 'auto'
    }
    if (c && c.save) savePath.value = c.save.path || ''
    if (p) {
      pos.ok = !!p.ok
      // /pos 的坐标是平铺字段（gx/gy/gz）；兼容个别版本嵌套在 pos 里的形状
      const src = p.pos || p
      pos.gx = src.gx || 0
      pos.gy = src.gy || 0
      pos.gz = src.gz || 0
      pos.layer = typeof p.layer === 'number' ? p.layer : 18
      if (p.ver && !versionLocked) version.value = p.ver
      if (p.saveSource) saveSource.value = p.saveSource
      if (p.saveKey) saveKey.value = p.saveKey
      if (p.lanUrl) lanUrl.value = p.lanUrl
      if (p.save) savePathReal.value = p.save
      if (p.saveMtime) saveMtime.value = p.saveMtime
      if (p.playtime !== undefined) playtime.value = p.playtime
      if (p.emuVer) emuVer.value = p.emuVer
      if (p.gameVer) gameVer.value = p.gameVer
      if (typeof p.profileName === 'string') profileName.value = p.profileName
      const nowVerified = !!p.verified
      // 只有"用户主动点定位"武装过、且本会话还没开过，才在刚锁定时开一次网页
      if (mapArmed && !mapAutoOpened && nowVerified && !verified.value) {
        mapAutoOpened = true
        mapArmed = false
        let opts = {}
        try { opts = JSON.parse(localStorage.getItem('xnavi.opts') || '{}') } catch (e) { /* 忽略 */ }
        if (opts.autoMap !== false) openMap()
      }
      verified.value = nowVerified
    }
    connected.value = true
  } catch (e) {
    connected.value = false
    api.value = ''
  }
}

export async function refreshProgress() {
  if (!api.value) return
  try {
    const j = await jget('/progress')
    if (j && j.counts) {
      if (j.counts['神庙'] || j.counts.shrine) counts.shrine = toPair(j.counts['神庙'] || j.counts.shrine)
      if (j.counts['克洛格'] || j.counts.korok) counts.korok = toPair(j.counts['克洛格'] || j.counts.korok)
    }
  } catch (e) { /* 忽略：进度不是关键路径 */ }
}

// ---- 动作 ----
// 启动时若发现"已经存在的 core"（上次残留的进程），先停掉它的定位，保证界面干净待命。
// 注意：不杀进程（存档/地图服务要留着），只关定位模块。
export async function ensureFreshStart() {
  if (!(await discover())) return   // 没有 core 是最理想状态，什么都不用做
  try { await jpost('/control', { target: 'locate', action: 'stop' }) } catch (e) { /* 忽略 */ }
  verified.value = false
  mapArmed = false
}

// startCore 拉起 core 并等它就绪。GUI 启动时不调用，只有用户点定位才走这里。
async function startCore() {
  if (api.value && await discover()) return true
  const w = window
  if (!w.go?.main?.App?.StartCore) return false   // 浏览器调试态没有 core，直接失败
  try { await w.go.main.App.StartCore() } catch (e) { /* 下面重试兜底 */ }
  for (let i = 0; i < 24; i++) {
    await new Promise(r => setTimeout(r, 250))
    if (await discover()) return true
  }
  return false
}

// syncSaveOnly 只同步存档不开启定位：按需拉起 core（不带 --autostart），
// 仅运行 HTTP 服务与存档解析，不启动内存定位扫描。
export async function syncSaveOnly() {
  if (!(await startCore())) {
    await refreshSaveInfo()
    return false
  }
  await refreshProgress()
  await refreshSaveInfo()
  return true
}

// startLocate 开始定位：先按需拉起 core，再开启定位。
// pid = 指定进程；platform = 指定平台（"auto" 恢复自动）。
export async function startLocate(targetPid, platform) {
  if (!(await startCore())) return false
  // 用户主动点定位 → 武装一次性自动开网页（锁定成功后开一次，之后本会话不再开）
  if (!mapAutoOpened) mapArmed = true
  const body = { target: 'locate', action: 'start' }
  if (targetPid) body.pid = targetPid
  if (platform) body.key = platform
  await jpost('/control', body)
  await refresh()
  return true
}

// 导出诊断包（zip）：Wails 环境下由 Go 写文件；浏览器调试时退化为复制日志。
export async function exportDiag() {
  const w = window
  if (w.go?.main?.App?.ExportDiagnostics) {
    try { return await w.go.main.App.ExportDiagnostics() } catch (e) { return '导出失败' }
  }
  const txt = logs.value.map(l => l.text).join('\n')
  try { await navigator.clipboard.writeText(txt); return '日志已复制' } catch (e) { return '导出失败' }
}

// 上传反馈给作者（标签 + 附注 + 可选邮箱 + 脱敏诊断摘要），沿用旧版 /api/diag 接口。
export async function uploadDiag(tags, note, contact = '') {
  const w = window
  if (w.go?.main?.App?.UploadDiagnostics) {
    try { return await w.go.main.App.UploadDiagnostics(tags, note, contact || '') } catch (e) { return '发送失败: ' + e }
  }
  return '浏览器调试模式不支持发送'
}

// 真网络自检：回环 HTTP + 系统代理 + 局域网地址（Go 侧实测）。
export async function networkCheck() {
  const w = window
  if (w.go?.main?.App?.NetworkCheck) {
    try { return await w.go.main.App.NetworkCheck() } catch (e) { return null }
  }
  return null
}

export async function stopLocate() {
  if (!api.value) return
  await jpost('/control', { target: 'locate', action: 'stop' })
  mapArmed = false          // 停止即取消武装；已开过也不复位（本会话只开一次）
  verified.value = false
  await refresh()
}

export async function listProcesses() {
  if (!api.value && !(await discover())) return []
  try { const j = await jget('/processes'); return (j && j.items) || [] } catch (e) { return [] }
}

export async function listProfiles() {
  if (!api.value && !(await discover())) return null
  try { return await jget('/profiles') } catch (e) { return null }
}

export async function selectProfile(id) {
  if (!api.value && !(await startCore())) return null
  try {
    const j = await jpost('/profiles', { id: id || 'auto' })
    if (j && j.ok && j.activeName) profileName.value = j.activeName
    return j
  } catch (e) {
    return null
  }
}

export async function rescan(x, z) {
  if (!api.value) return
  const q = (x || z) ? `?x=${x}&z=${z}` : ''
  await fetch(api.value + '/rescan' + q, { cache: 'no-store' })
}

export async function openSaveDir() {
  if (window.go?.main?.App?.OpenSaveDir) {
    try {
      return await window.go.main.App.OpenSaveDir(saveInfo.save || '')
    } catch (e) { /* ignore */ }
  }
  if (api.value) await fetch(api.value + '/open-save', { cache: 'no-store' })
  return ''
}

// ---- 日志：Wails 环境才有 Go 绑定；浏览器调试时为空 ----
// 刷屏治理：同文本在 8 秒内的重复日志合并为一条（"... ×N"），避免"检测中/等待场景加载"刷屏。
// 参考旧版 xnavi 的日志口径：关键日志（ok/warn/error）不去重，只压重复的 info。
const REPEAT_WINDOW_MS = 8000
const lastLogAt = new Map()
function dedupeKey(text) {
  const k = text.replace(/\s*\.\.\. ?×\d+\s*$/, '').replace(/0x[0-9A-Fa-f]+/g, '0xX').replace(/[\d.]+/g, '#')
  return /等待|检测|未检测到|扫描中|探测|waiting|scanning|no emulator|detecting|probe/i.test(k) ? k : ''
}
export function pushLogs(lines) {
  if (!lines || !lines.length) return
  const now = Date.now()
  const items = []
  for (const l of lines) {
    const m = l.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) ?(.*)$/)
    const time = m ? m[1].slice(11) : ''
    let text = m ? m[2] : l
    let level = 'info'
    if (/ERROR|FAILED|panic/i.test(text)) level = 'error'
    else if (/WARN|!!|占用|disconnected/i.test(text)) level = 'warn'
    else if (/confirmed|锁定|connected|命中/i.test(text)) level = 'ok'
    const key = level === 'info' ? dedupeKey(text) : ''
    if (key) {
      const prev = logs.value[logs.value.length - 1]
      if (prev && prev._key === key && now - (lastLogAt.get(key) || 0) < REPEAT_WINDOW_MS) {
        const n = (prev._repeat || 1) + 1
        prev._repeat = n
        prev.text = text.replace(/\s*\.\.\. ?×\d+\s*$/, '') + ' … ×' + n
        lastLogAt.set(key, now)
        continue
      }
      lastLogAt.set(key, now)
    }
    items.push({ time, text, level, _key: key, _repeat: 1 })
  }
  if (items.length) logs.value = logs.value.concat(items).slice(-1500)
}

let logTimer = null
export async function initLogs() {
  const w = window
  if (w.go?.main?.App?.PollLogs) {
    if (logTimer) clearInterval(logTimer)
    try { pushLogs(await w.go.main.App.PollLogs()) } catch (e) { /* 老版本无此绑定 */ }
    logTimer = setInterval(async () => {
      try { pushLogs(await w.go.main.App.PollLogs()) } catch (e) { /* 忽略 */ }
    }, 800)
  }
}

// ---- 三平台存档目录（存档页用）----
export const saveDirs = reactive({ totkpc: '', ryujinx: '', eden: '' })

export async function loadSaveDirs() {
  if (!api.value && !(await discover())) return
  try {
    const j = await jget('/save-dirs')
    if (j && j.ok) {
      saveDirs.totkpc = j.totkpc || ''
      saveDirs.ryujinx = j.ryujinx || ''
      saveDirs.eden = j.eden || ''
    }
  } catch (e) { /* 忽略 */ }
}

export async function applySaveDirs() {
  if (!api.value) return false
  try {
    await jpost('/save-dirs', { totkpc: saveDirs.totkpc, ryujinx: saveDirs.ryujinx, eden: saveDirs.eden })
    await refreshProgress()
    return true
  } catch (e) { return false }
}

// ---- TOTK PC/Eden 坐标校准 & L1 配置单闭环 ----
export async function setCoords(x, y, z) {
  if (!api.value && !(await discover())) return { ok: false, error: '核心未启动' }
  try {
    return await jpost('/set-coords', { x, y, z })
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

export async function deepScan(x = 0, y = 0, z = 0) {
  if (!api.value && !(await discover())) return { ok: false, error: '核心未启动' }
  try {
    return await jpost('/deep-scan', { x, y, z })
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

export async function syncCloudProfiles() {
  const w = window
  if (w.go?.main?.App?.SyncCloudProfiles) {
    return await w.go.main.App.SyncCloudProfiles()
  }
  return '仅桌面端支持'
}

export async function shareLocalProfile() {
  const w = window
  if (w.go?.main?.App?.ShareLocalProfile) {
    return await w.go.main.App.ShareLocalProfile()
  }
  return '仅桌面端支持'
}

export function openProfilesDir() {
  const w = window
  if (w.go?.main?.App?.OpenProfilesDir) {
    w.go.main.App.OpenProfilesDir()
  }
}

// 单行保存某个平台的存档目录（不动其他行）
export async function saveDir(key, path) {
  if (!api.value) return false
  try {
    await jpost('/save-dirs', { key, path })
    await refresh()
    await refreshProgress()
    return true
  } catch (e) { return false }
}

// 目录选择：Wails 环境走 Go 的文件夹对话框
export async function pickDir(title) {
  const w = window
  if (w.go?.main?.App?.PickDir) {
    try { return await w.go.main.App.PickDir(title) } catch (e) { return '' }
  }
  return ''
}

// 存档位置：可手动指定路径（走 core 的 /save-override），传空 = 恢复自动查找。
export async function setSaveOverride(path) {
  if (!api.value) return false
  try {
    await jpost('/save-override', path ? { path } : { clear: true })
    await refresh()
    return true
  } catch (e) { return false }
}

// ---- 增量更新（S5）：状态由 GUI 侧轮询，界面只读 ----
export const upd = reactive({
  busy: false, kind: '', phase: 'idle', msg: '', error: '', checkError: '',
  bytesDone: 0, bytesTotal: 0, filesDone: 0, filesTotal: 0,
  navLocal: '', mapLocal: '', navVersion: '', mapVersion: '',
  navLocalBuild: '', navRemoteBuild: '', navBuild: '',
  navReady: false, mapReady: false, tilesInstalled: false,
  tilesIncomplete: false, localTilesCount: 0, localTilesBytes: 0,
  tilesExpectedCount: 0, tilesExpectedBytes: 0,
  mapCanInstall: false, mapInstallBytes: 0, pendingRestart: false,
  navNotes: [], mapNotes: [], checkedAt: '', base: ''
})

function hasBindings() { return !!window.go?.main?.App?.UpdateState }

export async function refreshUpdateState() {
  if (!hasBindings()) { upd.checkError = '浏览器调试模式不支持更新'; return upd }
  try {
    const j = await window.go.main.App.UpdateState()
    if (j) Object.assign(upd, j)
  } catch (e) { /* 忽略抖动 */ }
  return upd
}

export async function checkUpdates() {
  if (!hasBindings()) { upd.checkError = '浏览器调试模式不支持更新'; return false }
  await window.go.main.App.UpdateCheck()
  await refreshUpdateState()
  return true
}

export async function startUpdate(kind) {
  if (!hasBindings()) return false
  await window.go.main.App.UpdateStart(kind)
  await refreshUpdateState()
  return true
}

export async function verifyTiles() {
  if (!hasBindings() || !window.go?.main?.App?.VerifyTiles) return null
  const res = await window.go.main.App.VerifyTiles()
  await refreshUpdateState()
  return res
}

// 更新后重启自己（程序本体被替换，旧进程还在跑旧代码）
export async function restartApp() {
  const w = window
  if (w.go?.main?.App?.RestartApp) {
    try { await w.go.main.App.RestartApp() } catch (e) { /* 进程即将退出，忽略 */ }
  }
}

// 更新中轮询（别的页面不用管，只在这一页轮播）
export function watchUpdate(tick = 600) {
  const t = setInterval(refreshUpdateState, tick)
  return () => clearInterval(t)
}

// ---- 游戏内无边框小地图浮窗（Edge/Chrome --app + Win32 去顶栏置顶）----
export const overlay = reactive({
  open: false,
  visible: false,
  locked: true,
  clickThrough: false,
  url: '',
  actualSource: '',
  browser: '',
  hotkeyOk: false,
  error: '',
  busy: false,
  config: {
    source: 'local',
    x: -1,
    y: -1,
    width: 380,
    height: 380,
    opacity: 100,
    clickThrough: false,
    syncDisplay: true,
    shape: 'rect',
    hotkey: 'F8'
  }
})

function applyOverlayStatus(st) {
  if (!st) return overlay
  overlay.open = !!st.open
  overlay.visible = !!st.visible
  overlay.locked = st.locked !== false
  overlay.clickThrough = !!st.clickThrough
  overlay.url = st.url || ''
  overlay.actualSource = st.actualSource || ''
  overlay.browser = st.browser || ''
  overlay.hotkeyOk = !!st.hotkeyOk
  overlay.error = st.error || ''
  if (st.config) Object.assign(overlay.config, st.config)
  return overlay
}

export async function refreshOverlayStatus() {
  const fn = window.go?.main?.App?.OverlayStatus
  if (!fn) return overlay
  try { applyOverlayStatus(await fn()) } catch (e) { /* 忽略抖动 */ }
  return overlay
}

export async function openOverlay() {
  const fn = window.go?.main?.App?.OpenOverlay
  if (!fn) { overlay.error = '浏览器调试模式不支持浮窗'; return overlay }
  overlay.busy = true
  try { return applyOverlayStatus(await fn()) } finally { overlay.busy = false }
}

export async function closeOverlay() {
  const fn = window.go?.main?.App?.CloseOverlay
  if (!fn) return overlay
  try { return applyOverlayStatus(await fn()) } catch (e) { return overlay }
}

export async function toggleOverlayVisible() {
  const fn = window.go?.main?.App?.ToggleOverlayVisible
  if (!fn) return overlay
  try { return applyOverlayStatus(await fn()) } catch (e) { return overlay }
}

export async function setOverlayLocked(locked) {
  const fn = window.go?.main?.App?.SetOverlayLocked
  if (!fn) return overlay
  try { return applyOverlayStatus(await fn(!!locked)) } catch (e) { return overlay }
}

export async function updateOverlayConfig(patch) {
  const next = { ...overlay.config, ...(patch || {}) }
  Object.assign(overlay.config, next)
  const fn = window.go?.main?.App?.UpdateOverlayConfig
  if (!fn) return overlay
  try { return applyOverlayStatus(await fn(next)) } catch (e) { return overlay }
}

export async function resetOverlayPosition() {
  const fn = window.go?.main?.App?.ResetOverlayPosition
  if (!fn) return overlay
  try { return applyOverlayStatus(await fn()) } catch (e) { return overlay }
}
