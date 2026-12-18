<script setup>
import { computed, ref, watch } from 'vue'
import * as core from '../composables/useCore'
import qqGroupQr from '../assets/qq-group.jpg'

// 全局反馈弹窗：普通模式 / 高级设置都能直接弹出，不必先跳到运行日志页。
const FB_TAGS = [
  { id: 'nofind', label: '一直找不到' },
  { id: 'wrong', label: '红点位置不对' },
  { id: 'lag', label: '红点卡住 / 乱跳' },
  { id: 'save', label: '存档读不出' },
  { id: 'update', label: '更新 / 下载失败' }
]
const QQ_GROUP_URL = 'https://qm.qq.com/q/CInBOJfpew'
const QQ_GROUP_NO = '1129187280'

const fbTag = ref('wrong')
const fbNote = ref('')
const fbContact = ref('')
const fbSending = ref(false)
const showThanks = ref(false)
const exportHint = ref('')
let lastSentAt = 0

const platformText = computed(() => {
  const k = core.key.value || core.forcedKey.value || ''
  return ({ totkpc: 'TotK-PC', ryujinx: 'Ryujinx', eden: 'Eden' })[k] || k || '未检测'
})

// 弹窗打开时按当前状态预选问题标签
watch(() => core.feedbackOpen.value, open => {
  if (!open) return
  const ph = core.phase.value
  fbTag.value = core.feedbackTag.value === 'wrong' && (ph === 'hunt' || ph === 'scan' || ph === 'lost')
    ? 'nofind'
    : (core.feedbackTag.value || 'wrong')
  fbNote.value = ''
  fbContact.value = ''
  exportHint.value = ''
})

async function doExport() {
  const r = await core.exportDiag()
  if (!r || r === '已取消') return
  exportHint.value = r.includes('失败') ? r : '诊断包已导出'
}

async function submitFeedback() {
  if (fbSending.value) return
  const waitSec = Math.ceil((15000 - (Date.now() - lastSentAt)) / 1000)
  if (lastSentAt > 0 && waitSec > 0) {
    exportHint.value = `刚刚已发送，请 ${waitSec}s 后再试`
    return
  }
  fbSending.value = true
  exportHint.value = ''
  try {
    const label = FB_TAGS.find(t => t.id === fbTag.value)?.label || ''
    const r = await core.uploadDiag(label, fbNote.value, fbContact.value)
    if (r && r.includes('失败')) {
      exportHint.value = r
    } else {
      lastSentAt = Date.now()
      core.feedbackOpen.value = false
      showThanks.value = true
    }
  } finally {
    fbSending.value = false
  }
}
</script>

<template>
  <div v-if="core.feedbackOpen.value" class="modal-overlay open" @click.self="core.feedbackOpen.value = false">
    <div class="modal-card">
      <button class="modal-close" @click="core.feedbackOpen.value = false">✕</button>
      <div class="modal-title">反馈问题</div>
      <div class="modal-sub">遇到什么问题？选一个就行</div>
      <div class="fb-tags">
        <button v-for="t in FB_TAGS" :key="t.id" class="fb-tag" :class="{ selected: fbTag === t.id }" @click="fbTag = t.id">{{ t.label }}</button>
      </div>
      <textarea v-model="fbNote" class="fb-textarea" placeholder="补充一句（选填），比如刚做了什么操作"></textarea>
      <input v-model="fbContact" type="email" class="fb-input" maxlength="120" placeholder="邮箱（选填，方便作者回复）" />
      <div class="fb-snap">会一起发送：当前状态 <b>{{ platformText }}</b> · 日志摘要与环境信息（已脱敏，不含存档内容）</div>
      <div style="display:flex; align-items:center; justify-content:space-between; margin-top:9px;">
        <button class="text-link" @click="doExport">先导出诊断包</button>
        <span v-if="exportHint" class="hint">{{ exportHint }}</span>
        <button class="sm-btn primary" :disabled="fbSending" @click="submitFeedback">{{ fbSending ? '发送中…' : '发送' }}</button>
      </div>
    </div>
  </div>

  <div v-if="showThanks" class="modal-overlay open" @click.self="showThanks = false">
    <div class="modal-card thanks-card">
      <button class="modal-close" @click="showThanks = false">✕</button>
      <div class="modal-title">感谢反馈！</div>
      <div class="modal-sub">你的日志已收到，我会尽快查看</div>
      <div class="thanks-body">
        <img :src="qqGroupQr" alt="TOTKnavi 技术交流群二维码" class="thanks-qr" />
        <div class="thanks-side">
          <div class="thanks-lead">有问题欢迎加入</div>
          <div class="thanks-group">TOTKnavi / 塞尔达地图交流群</div>
          <div class="thanks-no mono">QQ 群 {{ QQ_GROUP_NO }}</div>
          <button class="sm-btn primary" @click="core.openUrl(QQ_GROUP_URL)">加入群聊 ↗</button>
        </div>
      </div>
      <div class="thanks-foot">扫码或点按钮加入，反馈进度也会在群里同步</div>
    </div>
  </div>
</template>
