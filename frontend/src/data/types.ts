/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

/** 交接单里的一条样本：登记时的快照 + 实收时的快照。 */
export type HandoverItem = {
  entryId: number
  /** 生成交接单时的记录内容（值班员核过的查询范围内的当时状态） */
  snapshot: EntryRow
  /** 实收时间；null 表示尚未领取 */
  receivedAt: string | null
  /** 实收时的记录内容（「当时收到的内容」，之后撤回/变更都不影响这份快照） */
  receivedSnapshot: EntryRow | null
}

/** 交接单：一次交接下载对应一笔，凭交接编号回查。 */
export type Handover = {
  /** 交接编号，如 JJ-0001 */
  id: string
  moduleKey: string
  /** 生成交接单时已提交（值班员核过）的查询条件 */
  filters: Record<string, string>
  createdAt: string
  items: HandoverItem[]
}

/** 交接单条目在接班详情里的领取状态。 */
export type HandoverItemState = '已领取' | '可领取' | '待同批重审'

export type HandoverItemView = HandoverItem & {
  /** 条目当前最新内容（跨标签页也会重读）；记录不存在时为 null */
  live: EntryRow | null
  state: HandoverItemState
}

export type HandoverDetail = {
  handover: Handover
  items: HandoverItemView[]
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
