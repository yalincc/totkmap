<script setup>
import { computed } from 'vue'

// 参数照 v12 原型 buildRing()：r=58, c=66, gap=13，每段按角度旋转
const props = defineProps({
  count: { type: Number, default: 4 },
  done: { type: Number, default: 0 },
  cur: { type: Number, default: -1 },
  tone: { type: String, default: '' }
})

const R = 58
const C = 2 * Math.PI * R
const GAP = 13

const arcs = computed(() => {
  const n = props.count
  const seg = C / n - GAP
  return Array.from({ length: n }, (_, i) => ({
    i,
    rot: (-90 + i * 360 / n + (GAP / 2) / C * 360).toFixed(2),
    dash: `${seg.toFixed(2)} ${(C - seg).toFixed(2)}`,
    done: i < props.done && i !== props.cur,
    cur: i === props.cur
  }))
})
</script>

<template>
  <svg class="ring" :class="tone" width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
    <circle
      v-for="a in arcs" :key="a.i"
      class="arc" :class="{ done: a.done, cur: a.cur }"
      cx="66" cy="66" :r="R"
      :stroke-dasharray="a.dash" :transform="`rotate(${a.rot} 66 66)`"
    />
  </svg>
</template>
