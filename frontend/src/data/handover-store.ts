import type { Handover } from './types'

// 交接单持久化：和台账一样放在 localStorage 里，刷新、换标签页都还在。
// 每次读写都直接走 storage，不做内存缓存，保证两个标签页并发时看到的是同一份。
const HANDOVER_STORAGE_KEY = 'eco-monitor:handovers'

// 测试等无 window 环境下的内存兜底。
const memoryStorage = new Map<string, string>()

type StorageLike = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function storage(): StorageLike {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage
  }
  return {
    getItem: (key) => memoryStorage.get(key) ?? null,
    setItem: (key, value) => {
      memoryStorage.set(key, value)
    },
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 直接重读 storage 里的全部交接单（不用缓存，跨标签页也是最新）。 */
export function readHandovers(): Handover[] {
  const raw = storage().getItem(HANDOVER_STORAGE_KEY)
  if (!raw) {
    return []
  }
  try {
    const parsed = JSON.parse(raw) as Handover[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function writeHandovers(handovers: Handover[]): void {
  storage().setItem(HANDOVER_STORAGE_KEY, JSON.stringify(handovers))
}

export function getHandover(id: string): Handover | null {
  const found = readHandovers().find((handover) => handover.id === id.trim())
  return found ? clone(found) : null
}

function nextHandoverId(handovers: Handover[]): string {
  const max = handovers.reduce((acc, handover) => {
    const match = /^JJ-(\d+)$/.exec(handover.id)
    return match ? Math.max(acc, Number(match[1])) : acc
  }, 0)
  return `JJ-${String(max + 1).padStart(4, '0')}`
}

/** 登记一笔交接单并返回（交接编号在此生成）。 */
export function createHandover(
  input: Omit<Handover, 'id' | 'createdAt'> & { createdAt?: string },
): Handover {
  const handovers = readHandovers()
  const handover: Handover = {
    id: nextHandoverId(handovers),
    createdAt: input.createdAt ?? new Date().toISOString(),
    moduleKey: input.moduleKey,
    filters: { ...input.filters },
    items: clone(input.items),
  }
  writeHandovers([...handovers, handover])
  return clone(handover)
}

/** 覆盖写回一笔交接单（领取后更新实收快照）。 */
export function saveHandover(handover: Handover): void {
  const handovers = readHandovers()
  const index = handovers.findIndex((item) => item.id === handover.id)
  if (index < 0) {
    writeHandovers([...handovers, handover])
    return
  }
  const next = [...handovers]
  next[index] = clone(handover)
  writeHandovers(next)
}

/** 测试用：清空全部交接单。 */
export function resetHandovers(): void {
  writeHandovers([])
}

export function handoverStorageKey(): string {
  return HANDOVER_STORAGE_KEY
}
