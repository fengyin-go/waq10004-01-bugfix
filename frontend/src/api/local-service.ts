import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, listRowsFresh, resetRows, saveRows } from '@/data/local-store'
import { createHandover, getHandover, readHandovers, saveHandover } from '@/data/handover-store'
import type {
  ActionResult,
  EntryRow,
  Handover,
  HandoverDetail,
  HandoverItemState,
  ModuleMeta,
  OverviewResult,
  PageResult,
} from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

// 列表每页最多渲染的数据行数：台账再大，页面也只摆这么多行。
export const PAGE_SIZE = 100

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(
  key: string,
  filters: Record<string, string> = {},
  page = 1,
  size = PAGE_SIZE,
): PageResult {
  const matched = filterRows(listRows(key), filters)
  const total = matched.length
  const pageSize = Math.max(1, size)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(Math.max(1, page), pages)
  const items = matched.slice((current - 1) * pageSize, current * pageSize)
  return { items, total, page: current, size: pageSize }
}

/** 统计当前筛选下各状态的条数（跨全部页，不只当前页）。 */
export function summarizeEntries(
  key: string,
  filters: Record<string, string> = {},
): { total: number; byStatus: Record<string, number> } {
  const matched = filterRows(listRows(key), filters)
  const byStatus: Record<string, number> = {}
  for (const row of matched) {
    const status = String(row.status)
    byStatus[status] = (byStatus[status] ?? 0) + 1
  }
  return { total: matched.length, byStatus }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function buildCsv(meta: ModuleMeta, rows: EntryRow[], handoverId?: string): string {
  const header = handoverId
    ? ['id', ...meta.fields, 'status', '交接编号']
    : ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of rows) {
    const cells = [row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status]
    if (handoverId) cells.push(handoverId)
    lines.push(cells.map(csvCell).join(','))
  }
  return `\uFEFF${lines.join('\n')}`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const content = buildCsv(meta, filterRows(listRows(key), filters))
  return { filename: `${meta.key}.csv`, content }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  triggerDownload(filename, content)
}

function triggerDownload(filename: string, content: string): void {
  if (typeof document === 'undefined') return
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

/**
 * 交接下载：只能用值班员核过（已提交查询）的范围生成。
 * 每下载一次就登记一笔交接单，凭交接编号回查与领取；
 * 文件内容按下载当时的台账数据生成，之后撤回不影响这份文件，
 * 但领取时仍按最新台账状态校验，已撤回的样本领不走。
 */
export function exportHandover(
  key: string,
  appliedFilters: Record<string, string> = {},
): { handover: Handover; filename: string; content: string } {
  const meta = moduleMeta(key)
  const scope = { ...appliedFilters }
  const rows = filterRows(listRows(key), scope)
  const handover = createHandover({
    moduleKey: key,
    filters: scope,
    items: rows.map((row) => ({
      entryId: Number(row.id),
      snapshot: { ...row },
      receivedAt: null,
      receivedSnapshot: null,
    })),
  })
  const content = buildCsv(meta, rows, handover.id)
  return { handover, filename: `${meta.key}-${handover.id}.csv`, content }
}

export function downloadHandover(
  key: string,
  appliedFilters: Record<string, string> = {},
): { handover: Handover; filename: string; content: string } {
  const result = exportHandover(key, appliedFilters)
  triggerDownload(result.filename, result.content)
  return result
}

/** 发件记录：全部交接单（可按模块过滤），新的在前。 */
export function listHandovers(moduleKey?: string): Handover[] {
  const all = readHandovers()
  const filtered = moduleKey ? all.filter((handover) => handover.moduleKey === moduleKey) : all
  return [...filtered].sort((a, b) => b.id.localeCompare(a.id))
}

function itemStateOf(item: { receivedAt: string | null }, live: EntryRow | null): HandoverItemState {
  if (item.receivedAt) return '已领取'
  if (!live || live.status === '已撤回') return '待同批重审'
  return '可领取'
}

/** 接班详情：交接单 + 每条样本的最新状态。每次都重读最新台账，跨标签页也准确。 */
export function getHandoverDetail(id: string): HandoverDetail | null {
  const handover = getHandover(id)
  if (!handover) return null
  const liveRows = listRowsFresh(handover.moduleKey)
  const liveById = new Map(liveRows.map((row) => [Number(row.id), row]))
  const items = handover.items.map((item) => {
    const live = liveById.get(item.entryId) ?? null
    return { ...item, live, state: itemStateOf(item, live) }
  })
  return { handover, items }
}

/**
 * 分行签领：按交接编号领取指定样本。
 * 已撤回的样本领不走（待同批重审）；已领取过的不会重复领。
 * 实收内容按领取当时的台账快照落盘，之后撤回也能回查。
 */
export function receiveHandoverItems(id: string, entryIds: number[]): ActionResult & { received: number[] } {
  const detail = getHandoverDetail(id)
  if (!detail) {
    return { ok: false, message: `没有找到交接编号为 ${id} 的交接单`, received: [] }
  }
  const wanted = new Set(entryIds.map(Number))
  const received: number[] = []
  const blocked: string[] = []
  const now = new Date().toISOString()
  const next: Handover = {
    ...detail.handover,
    items: detail.handover.items.map((item) => {
      if (!wanted.has(item.entryId)) return item
      if (item.receivedAt) {
        blocked.push(`编号 ${item.entryId} 已领取过`)
        return item
      }
      const view = detail.items.find((candidate) => candidate.entryId === item.entryId)
      const live = view?.live ?? null
      if (!live || live.status === '已撤回') {
        blocked.push(`编号 ${item.entryId} 已撤回，待同批重审后才能领取`)
        return item
      }
      received.push(item.entryId)
      return { ...item, receivedAt: now, receivedSnapshot: { ...live } }
    }),
  }
  if (received.length > 0) {
    saveHandover(next)
  }
  if (received.length === 0) {
    return { ok: false, message: blocked.join('；') || '没有可领取的样本', received }
  }
  const suffix = blocked.length ? `；${blocked.join('；')}` : ''
  return { ok: true, message: `已签领 ${received.length} 条样本${suffix}`, received }
}

/**
 * 一次收齐：交接单里还有已撤回（待同批重审）的样本时不能整批收，
 * 等原来同批重审通过后才能一次收齐。
 */
export function receiveHandoverAll(id: string): ActionResult & { received: number[] } {
  const detail = getHandoverDetail(id)
  if (!detail) {
    return { ok: false, message: `没有找到交接编号为 ${id} 的交接单`, received: [] }
  }
  const pending = detail.items.filter((item) => !item.receivedAt)
  if (pending.length === 0) {
    return { ok: false, message: '这笔交接单已全部领取', received: [] }
  }
  const onHold = pending.filter((item) => item.state === '待同批重审')
  if (onHold.length > 0) {
    return {
      ok: false,
      message: `还有 ${onHold.length} 条样本已撤回，待同批重审后才能一次收齐；有效样本可分行签领`,
      received: [],
    }
  }
  return receiveHandoverItems(id, pending.map((item) => item.entryId))
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}


export function getOverview() {
  const all = allRows()
  const plots = all['plot'] || []
  const quadrats = all['quadrat'] || []
  const wildlifes = all['wildlife'] || []
  const summaries = all['summary'] || []
  const species = [...new Set(wildlifes.map(w => w['物种名称']).filter(Boolean))]
  return {
    totalPlots: plots.length,
    confirmedPlots: plots.filter(p => p.status === '已确认').length,
    pendingQuadrats: quadrats.filter(q => q.pending).length,
    speciesCount: species.length,
    summariesCompleted: summaries.filter(s => s.status === '已确认').length,
  }
}
