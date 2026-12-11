<template>
  <section class="page" data-module="handover-detail">
    <header class="page-head">
      <div>
        <h2>接班详情</h2>
        <p class="page-desc">凭交接编号核对样本并领取：有效样本可分行签领，已撤回的样本待同批重审后才能一次收齐。</p>
      </div>
      <div class="page-actions">
        <button class="btn ghost" type="button" @click="backToList">返回交接记录</button>
      </div>
    </header>

    <form class="filter-bar" @submit.prevent="openById">
      <label class="filter-item">
        <span>交接编号</span>
        <input v-model="searchId" data-testid="handover-search-input" placeholder="按交接编号查找，如 JJ-0001" />
      </label>
      <button class="btn" data-testid="handover-search-submit" type="submit">查找交接单</button>
    </form>

    <template v-if="detail">
      <div class="stat-row" data-testid="handover-detail">
        <article class="stat-card">
          <span class="stat-label">交接编号</span>
          <strong class="stat-value" data-testid="handover-id">{{ detail.handover.id }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">业务模块</span>
          <strong class="stat-value">{{ moduleName }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">查询范围</span>
          <strong class="stat-value">{{ scopeText }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">已领取 / 总条数</span>
          <strong class="stat-value">{{ receivedCount }} / {{ detail.items.length }}</strong>
        </article>
      </div>

      <p v-if="holdCount > 0" class="hold-hint" data-testid="hold-hint">
        有 {{ holdCount }} 条样本已撤回，待同批重审；有效样本可分行签领，或待同批重审后一次收齐。
      </p>

      <div class="page-actions handover-actions">
        <button
          class="btn primary"
          data-testid="receive-all"
          type="button"
          :disabled="!canReceiveAll"
          @click="receiveAll"
        >
          一次收齐
        </button>
        <span v-if="!canReceiveAll && holdCount > 0" class="hint-text">存在待同批重审的样本，暂不能一次收齐</span>
      </div>

      <div class="table-scroll"><table class="data-table">
        <thead>
          <tr>
            <th v-for="column in fields" :key="column">{{ column }}</th>
            <th>当前状态</th>
            <th>领取状态</th>
            <th>实收时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in detail.items"
            :key="item.entryId"
            :data-testid="`handover-item-${item.entryId}`"
            :data-state="item.state"
          >
            <td v-for="column in fields" :key="column">{{ displayRow(item)[column] ?? '—' }}</td>
            <td>{{ item.live ? item.live.status : '已删除' }}</td>
            <td>{{ item.state }}</td>
            <td>{{ item.receivedAt ? formatTime(item.receivedAt) : '—' }}</td>
            <td class="row-actions">
              <button
                class="link"
                type="button"
                :data-testid="`receive-${item.entryId}`"
                :disabled="item.state !== '可领取'"
                @click="receiveOne(item.entryId)"
              >
                签领
              </button>
            </td>
          </tr>
          <tr v-if="!detail.items.length">
            <td :colspan="fields.length + 4" class="empty-state">这笔交接单没有样本</td>
          </tr>
        </tbody>
      </table></div>
    </template>

    <p v-else class="empty-state" data-testid="handover-missing">
      没有找到交接编号为 {{ handoverId }} 的交接单，请核对编号后重试。
    </p>

    <footer class="page-foot">
      <span v-if="noticeMessage" class="notice-text" data-testid="handover-message">{{ noticeMessage }}</span>
      <span v-if="errorMessage" class="error-text" data-testid="handover-error">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import {
  getHandoverDetail,
  moduleMeta,
  receiveHandoverAll,
  receiveHandoverItems,
} from '@/api/local-service'
import type { EntryRow, HandoverDetail, HandoverItemView } from '@/data/types'

const props = defineProps<{ handoverId: string }>()
const router = useRouter()
const detail = ref<HandoverDetail | null>(null)
const searchId = ref('')
const errorMessage = ref('')
const noticeMessage = ref('')

const fields = computed(() => (detail.value ? moduleMeta(detail.value.handover.moduleKey).fields : []))
const moduleName = computed(() => (detail.value ? moduleMeta(detail.value.handover.moduleKey).name : ''))
const scopeText = computed(() => {
  if (!detail.value) return ''
  const pairs = Object.entries(detail.value.handover.filters).filter(([, value]) => value.trim() !== '')
  if (!pairs.length) return '全部记录'
  return pairs.map(([field, value]) => `${field}含「${value}」`).join('，')
})
const receivedCount = computed(() => detail.value?.items.filter((item) => item.receivedAt).length ?? 0)
const holdCount = computed(() => detail.value?.items.filter((item) => item.state === '待同批重审').length ?? 0)
const canReceiveAll = computed(
  () => !!detail.value && detail.value.items.some((item) => !item.receivedAt) && holdCount.value === 0,
)

// 实收内容以领取时的快照为准；未领取的看交接时的快照。
function displayRow(item: HandoverItemView): EntryRow {
  return item.receivedSnapshot ?? item.snapshot
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function reload() {
  detail.value = getHandoverDetail(props.handoverId)
}

function openById() {
  const id = searchId.value.trim()
  if (!id) return
  void router.push({ name: 'handover-detail', params: { handoverId: id } })
}

function backToList() {
  void router.push({ name: 'handover-list' })
}

function receiveOne(entryId: number) {
  errorMessage.value = ''
  noticeMessage.value = ''
  const result = receiveHandoverItems(props.handoverId, [entryId])
  if (result.ok) {
    noticeMessage.value = result.message
  } else {
    errorMessage.value = result.message
  }
  reload()
}

function receiveAll() {
  errorMessage.value = ''
  noticeMessage.value = ''
  const result = receiveHandoverAll(props.handoverId)
  if (result.ok) {
    noticeMessage.value = result.message
  } else {
    errorMessage.value = result.message
  }
  reload()
}

function onStorage() {
  // 别的标签页撤回/领取后，这里跟着刷新，撤回和领取并发时也能看到最新结果。
  reload()
}

watch(() => props.handoverId, () => {
  errorMessage.value = ''
  noticeMessage.value = ''
  reload()
})

onMounted(() => {
  reload()
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => {
  window.removeEventListener('storage', onStorage)
})
</script>
