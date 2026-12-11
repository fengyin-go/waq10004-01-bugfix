import { describe, it, expect, beforeEach, vi } from 'vitest'

// 在导入被测模块前装好 window/localStorage 模拟，
// 让数据层走 localStorage 分支，这样才能模拟「另一个标签页」直接写存储。
const backing = new Map<string, string>()
const storageListeners = new Set<(event: { key: string | null }) => void>()

vi.stubGlobal('window', {
  localStorage: {
    getItem: (key: string) => (backing.has(key) ? backing.get(key)! : null),
    setItem: (key: string, value: string) => {
      backing.set(key, String(value))
    },
    removeItem: (key: string) => {
      backing.delete(key)
    },
  },
  addEventListener: (type: string, cb: (event: { key: string | null }) => void) => {
    if (type === 'storage') storageListeners.add(cb)
  },
  removeEventListener: (_type: string, _cb: unknown) => {},
})

const svc = await import('@/api/local-service')
const { MODULES } = await import('@/data/modules')
const { resetRows, saveRows, storageKey } = await import('@/data/local-store')
const { resetHandovers } = await import('@/data/handover-store')
const { SEED_ROWS } = await import('@/data/seed')
import type { EntryRow } from '@/data/types'

function makeRow(id: number, point: string, status = '已确认'): EntryRow {
  return {
    id,
    status,
    pending: status !== '已确认',
    abnormal: false,
    采样点编号: point,
    pH值: '7.0',
    溶解氧: '8.0',
    登记编号: `REG-${String(id).padStart(4, '0')}`,
    负责人: '值班员',
    生效版本: 'v1',
    附注: '',
  }
}

function seedWatersamples(rows: EntryRow[]) {
  saveRows('watersample', rows)
}

/** 模拟另一个标签页直接改台账（绕过本页内存缓存）。 */
function writeEntriesAsAnotherTab(moduleKey: string, rows: EntryRow[]) {
  const raw = backing.get(storageKey())
  const all = raw ? (JSON.parse(raw) as Record<string, EntryRow[]>) : structuredClone(SEED_ROWS)
  all[moduleKey] = rows
  backing.set(storageKey(), JSON.stringify(all))
}

beforeEach(() => {
  MODULES.forEach((m) => resetRows(m.key))
  resetHandovers()
})

describe('交接下载的查询范围', () => {
  it('只交付值班员核过（已提交）的查询范围，未提交的输入不生效', () => {
    seedWatersamples([makeRow(1, '东湾-A17'), makeRow(2, '东湾-A18'), makeRow(3, '西岸-B52')])

    // 值班员查过「东湾」；输入框里改成「西岸」但没点查询 —— 交接下载仍按东湾出件。
    const { handover, filename, content } = svc.exportHandover('watersample', { 采样点编号: '东湾' })

    expect(filename).toBe(`watersample-${handover.id}.csv`)
    const lines = content.replace(/^﻿/, '').split('\n')
    expect(lines[0]).toContain('交接编号')
    expect(lines[1]).toContain('东湾-A17') // 下载首条是东湾，不是西岸-B52
    expect(content).toContain('东湾-A18')
    expect(content).not.toContain('西岸-B52')
    expect(handover.items.map((item) => item.entryId)).toEqual([1, 2])
    expect(handover.filters).toEqual({ 采样点编号: '东湾' })
  })

  it('每次下载生成可区分的交接编号，旧文件仍按原编号查到', () => {
    seedWatersamples([makeRow(1, '东湾-A17')])
    const first = svc.exportHandover('watersample', { 采样点编号: '东湾' })
    const second = svc.exportHandover('watersample', { 采样点编号: '东湾' })
    expect(first.handover.id).not.toBe(second.handover.id)
    expect(first.filename).not.toBe(second.filename)
    // 两份文件各自认得自己的编号
    expect(svc.getHandoverDetail(first.handover.id)?.handover.id).toBe(first.handover.id)
    expect(svc.getHandoverDetail(second.handover.id)?.handover.id).toBe(second.handover.id)
    expect(svc.listHandovers().map((h) => h.id)).toEqual(
      expect.arrayContaining([first.handover.id, second.handover.id]),
    )
  })
})

describe('大台账分页', () => {
  it('3003 条水样每页最多 100 行，仍能按采样点编号查到最末条', () => {
    const rows = Array.from({ length: 3003 }, (_, i) =>
      makeRow(i + 1, `东湾-A${String(i + 1).padStart(4, '0')}`),
    )
    seedWatersamples(rows)

    const page1 = svc.listEntries('watersample', {}, 1, svc.PAGE_SIZE)
    expect(svc.PAGE_SIZE).toBe(100)
    expect(page1.items.length).toBe(100) // 数据行最多 100 条
    expect(page1.total).toBe(3003)

    const lastPage = svc.listEntries('watersample', {}, 31, svc.PAGE_SIZE)
    expect(lastPage.items.length).toBe(3)

    const found = svc.listEntries('watersample', { 采样点编号: '东湾-A3003' }, 1, svc.PAGE_SIZE)
    expect(found.total).toBe(1)
    expect(Number(found.items[0].id)).toBe(3003) // 最末条查得到
  })
})

describe('交接领取', () => {
  it('文件还没收到时撤回东湾-A17，接班人领不到已撤回的水样，A18 可独立领取', () => {
    seedWatersamples([makeRow(1, '东湾-A17'), makeRow(2, '东湾-A18')])
    const { handover } = svc.exportHandover('watersample', { 采样点编号: '东湾' })

    // 接班人还没领取，值班员这边撤回了 A17
    expect(svc.runAction('watersample', 1, '撤回记录').ok).toBe(true)

    const detail = svc.getHandoverDetail(handover.id)!
    expect(detail.items.find((i) => i.entryId === 1)!.state).toBe('待同批重审')
    expect(detail.items.find((i) => i.entryId === 2)!.state).toBe('可领取')

    // A17 不能领
    const blocked = svc.receiveHandoverItems(handover.id, [1])
    expect(blocked.ok).toBe(false)
    expect(blocked.received).toEqual([])

    // A18 仍有效，可独立领取
    const ok = svc.receiveHandoverItems(handover.id, [2])
    expect(ok.ok).toBe(true)
    expect(ok.received).toEqual([2])

    const after = svc.getHandoverDetail(handover.id)!
    expect(after.items.find((i) => i.entryId === 2)!.state).toBe('已领取')
    expect(after.items.find((i) => i.entryId === 1)!.state).toBe('待同批重审')

    // 已领取过的不能重复领
    expect(svc.receiveHandoverItems(handover.id, [2]).ok).toBe(false)
  })

  it('有撤回样本时不能一次收齐，同批重审后才能一次收齐', () => {
    seedWatersamples([makeRow(1, '东湾-A17'), makeRow(2, '东湾-A18')])
    const { handover } = svc.exportHandover('watersample', { 采样点编号: '东湾' })
    svc.runAction('watersample', 1, '撤回记录')

    const blocked = svc.receiveHandoverAll(handover.id)
    expect(blocked.ok).toBe(false)

    // 同批重审：撤回 → 提交确认 → 确认记录
    expect(svc.runAction('watersample', 1, '提交确认').ok).toBe(true)
    expect(svc.runAction('watersample', 1, '确认记录').ok).toBe(true)

    const done = svc.receiveHandoverAll(handover.id)
    expect(done.ok).toBe(true)
    expect([...done.received].sort()).toEqual([1, 2])

    const detail = svc.getHandoverDetail(handover.id)!
    expect(detail.items.every((item) => item.state === '已领取')).toBe(true)
  })

  it('已经交付的旧文件仍按原交接编号查到当时收到的内容', () => {
    seedWatersamples([makeRow(1, '东湾-A17'), makeRow(2, '东湾-A18')])
    const { handover } = svc.exportHandover('watersample', { 采样点编号: '东湾' })

    expect(svc.receiveHandoverItems(handover.id, [2]).ok).toBe(true)
    // 领取之后 A18 在台账里又被撤回
    svc.runAction('watersample', 2, '撤回记录')

    const detail = svc.getHandoverDetail(handover.id)!
    const a18 = detail.items.find((i) => i.entryId === 2)!
    expect(a18.state).toBe('已领取')
    expect(a18.receivedSnapshot?.status).toBe('已确认') // 当时收到的内容不变
    expect(a18.live?.status).toBe('已撤回') // 当前状态另算
    expect(a18.receivedAt).toBeTruthy()
  })

  it('撤回和领取在两个标签页并发发生，已收的东湾单仍能回查', () => {
    seedWatersamples([makeRow(1, '东湾-A17'), makeRow(2, '东湾-A18')])
    const { handover } = svc.exportHandover('watersample', { 采样点编号: '东湾' })

    // 另一个标签页直接把 A17 撤回（本页内存缓存还是旧的）
    writeEntriesAsAnotherTab('watersample', [
      { ...makeRow(1, '东湾-A17'), status: '已撤回', abnormal: true },
      makeRow(2, '东湾-A18'),
    ])

    // 接班详情按最新台账判断：A17 待同批重审，领不到
    const detail = svc.getHandoverDetail(handover.id)!
    expect(detail.items.find((i) => i.entryId === 1)!.state).toBe('待同批重审')
    expect(svc.receiveHandoverItems(handover.id, [1]).ok).toBe(false)

    // 同一时刻另一标签页领取 A18 成功
    expect(svc.receiveHandoverItems(handover.id, [2]).ok).toBe(true)

    // 已收的东湾单按原交接编号仍能回查
    const again = svc.getHandoverDetail(handover.id)!
    expect(again.handover.id).toBe(handover.id)
    expect(again.items.find((i) => i.entryId === 2)!.state).toBe('已领取')
    expect(again.items.find((i) => i.entryId === 1)!.state).toBe('待同批重审')
  })

  it('交接编号不存在时给出明确提示', () => {
    expect(svc.getHandoverDetail('JJ-9999')).toBeNull()
    const result = svc.receiveHandoverItems('JJ-9999', [1])
    expect(result.ok).toBe(false)
    expect(result.message).toContain('JJ-9999')
  })
})
