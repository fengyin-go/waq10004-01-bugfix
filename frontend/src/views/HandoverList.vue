<template>
  <section class="page" data-module="handover">
    <header class="page-head">
      <div>
        <h2>交接记录</h2>
        <p class="page-desc">每次交接下载都会登记一笔交接单，接班人凭交接编号在接班详情里领取样本。</p>
      </div>
    </header>

    <form class="filter-bar" @submit.prevent="openById">
      <label class="filter-item">
        <span>交接编号</span>
        <input v-model="searchId" data-testid="handover-search-input" placeholder="按交接编号查找，如 JJ-0001" />
      </label>
      <button class="btn" data-testid="handover-search-submit" type="submit">查找交接单</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th>交接编号</th>
          <th>业务模块</th>
          <th>查询范围</th>
          <th>创建时间</th>
          <th>样本条数</th>
          <th>已领取</th>
          <th>待领取</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="handover in handovers" :key="handover.id" :data-testid="`handover-row-${handover.id}`">
          <td>{{ handover.id }}</td>
          <td>{{ moduleName(handover.moduleKey) }}</td>
          <td>{{ scopeText(handover.filters) }}</td>
          <td>{{ formatTime(handover.createdAt) }}</td>
          <td>{{ handover.items.length }}</td>
          <td>{{ receivedCount(handover) }}</td>
          <td>{{ handover.items.length - receivedCount(handover) }}</td>
          <td class="row-actions">
            <button class="link" type="button" :data-testid="`open-handover-${handover.id}`" @click="openDetail(handover.id)">
              接班详情
            </button>
          </td>
        </tr>
        <tr v-if="!handovers.length">
          <td colspan="8" class="empty-state">暂无交接记录，可在各业务模块页面点「交接下载」生成</td>
        </tr>
      </tbody>
    </table></div>

    <footer class="page-foot">
      <span>共 {{ handovers.length }} 笔交接单</span>
      <span v-if="errorMessage" class="error-text" data-testid="handover-error">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import { listHandovers, moduleMeta } from '@/api/local-service'
import type { Handover } from '@/data/types'

const router = useRouter()
const handovers = ref<Handover[]>([])
const searchId = ref('')
const errorMessage = ref('')

function moduleName(key: string): string {
  try {
    return moduleMeta(key).name
  } catch {
    return key
  }
}

function scopeText(filters: Record<string, string>): string {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (!pairs.length) return '全部记录'
  return pairs.map(([field, value]) => `${field}含「${value}」`).join('，')
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function receivedCount(handover: Handover): number {
  return handover.items.filter((item) => item.receivedAt).length
}

function openDetail(id: string) {
  void router.push({ name: 'handover-detail', params: { handoverId: id } })
}

function openById() {
  const id = searchId.value.trim()
  if (!id) return
  errorMessage.value = ''
  openDetail(id)
}

function reload() {
  handovers.value = listHandovers()
}

function onStorage() {
  reload()
}

onMounted(() => {
  reload()
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => {
  window.removeEventListener('storage', onStorage)
})
</script>
