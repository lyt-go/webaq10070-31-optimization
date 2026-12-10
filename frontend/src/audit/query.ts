import type { EntryRow } from '@/data/types'

/**
 * 审计日志的快速检索索引。
 *
 * 审计日志是唯一会按「经手者 / 操作人 / 操作名称」反复筛查的模块。
 * 首次检索时一次性建立倒排表，之后同一份数据上的查询不再全表扫描。
 * 该模块只由审计页面按需加载，概览与普通登记不会引入。
 */
export type AuditQueryIndex = {
  rows: EntryRow[]
  byEditor: Map<string, EntryRow[]>
  byOperator: Map<string, EntryRow[]>
  byOperation: Map<string, EntryRow[]>
  byEditorOperation: Map<string, EntryRow[]>
  byOperatorOperation: Map<string, EntryRow[]>
  editors: string[]
  operators: string[]
  operations: string[]
}

export type AuditQuery = {
  editor?: string
  operator?: string
  operation?: string
}

const EMPTY = '\u0000'
const cache = new WeakMap<EntryRow[], AuditQueryIndex>()

function push(map: Map<string, EntryRow[]>, key: string, row: EntryRow): void {
  if (!key) return
  const bucket = map.get(key)
  if (bucket) bucket.push(row)
  else map.set(key, [row])
}

function uniqueSorted(map: Map<string, EntryRow[]>): string[] {
  return [...map.keys()].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
}

export function buildAuditIndex(rows: EntryRow[]): AuditQueryIndex {
  const byEditor = new Map<string, EntryRow[]>()
  const byOperator = new Map<string, EntryRow[]>()
  const byOperation = new Map<string, EntryRow[]>()
  const byEditorOperation = new Map<string, EntryRow[]>()
  const byOperatorOperation = new Map<string, EntryRow[]>()
  for (const row of rows) {
    const editor = String(row['经手编辑'] ?? '').trim()
    const operator = String(row['操作人'] ?? '').trim()
    const operation = String(row['操作名称'] ?? '').trim()
    push(byEditor, editor, row)
    push(byOperator, operator, row)
    push(byOperation, operation, row)
    if (editor && operation) push(byEditorOperation, `${editor}${EMPTY}${operation}`, row)
    if (operator && operation) push(byOperatorOperation, `${operator}${EMPTY}${operation}`, row)
  }
  return {
    rows,
    byEditor,
    byOperator,
    byOperation,
    byEditorOperation,
    byOperatorOperation,
    editors: uniqueSorted(byEditor),
    operators: uniqueSorted(byOperator),
    operations: uniqueSorted(byOperation),
  }
}

export function auditIndex(rows: EntryRow[]): AuditQueryIndex {
  const cached = cache.get(rows)
  if (cached) return cached
  const index = buildAuditIndex(rows)
  cache.set(rows, index)
  return index
}

function newestFirst(a: EntryRow, b: EntryRow): number {
  const byDate = String(b['操作时刻'] ?? '').localeCompare(String(a['操作时刻'] ?? ''))
  return byDate !== 0 ? byDate : Number(b.id) - Number(a.id)
}

/**
 * 命中索引键：精确值直接取桶；没有精确值时才退化为按索引键包含匹配。
 * 这里扫描的是去重后的键而不是全部记录，输入诸如「签名」也能逐步收敛。
 */
function resolveKeys(map: Map<string, EntryRow[]>, term: string): string[] {
  if (!term) return []
  if (map.has(term)) return [term]
  return [...map.keys()].filter((key) => key.includes(term))
}

function collect(map: Map<string, EntryRow[]>, keys: string[]): EntryRow[] {
  const seen = new Set<number>()
  const out: EntryRow[] = []
  for (const key of keys) {
    for (const row of map.get(key) ?? []) {
      const id = Number(row.id)
      if (seen.has(id)) continue
      seen.add(id)
      out.push(row)
    }
  }
  return out.sort(newestFirst)
}

/** 三个条件同时给出时，用命中的索引键集合校验候选行。 */
function matchesAll(row: EntryRow, editors: Set<string>, operators: Set<string>, operations: Set<string>): boolean {
  return (
    editors.has(String(row['经手编辑'] ?? '')) &&
    operators.has(String(row['操作人'] ?? '')) &&
    operations.has(String(row['操作名称'] ?? ''))
  )
}

/**
 * 精确筛查：先用倒排表取候选集，再对候选集校验其余条件。
 * 只选「经手者 + 操作名称」时直接命中复合索引，复杂度与结果条数相关。
 */
export function queryAudit(index: AuditQueryIndex, query: AuditQuery = {}): EntryRow[] {
  const editor = query.editor?.trim() ?? ''
  const operator = query.operator?.trim() ?? ''
  const operation = query.operation?.trim() ?? ''

  if (!editor && !operator && !operation) {
    return [...index.rows].sort(newestFirst)
  }

  const editors = resolveKeys(index.byEditor, editor)
  const operators = resolveKeys(index.byOperator, operator)
  const operations = resolveKeys(index.byOperation, operation)
  if ((editor && !editors.length) || (operator && !operators.length) || (operation && !operations.length)) {
    return []
  }

  // 经手者 + 操作名称 + 操作人：复合索引先取候选，再校验操作人。
  if (editor && operator && operation) {
    const keys: string[] = []
    for (const e of editors) {
      for (const op of operations) {
        const key = `${e}${EMPTY}${op}`
        if (index.byEditorOperation.has(key)) keys.push(key)
      }
    }
    return collect(index.byEditorOperation, keys).filter((row) =>
      matchesAll(row, new Set(editors), new Set(operators), new Set(operations)),
    )
  }
  if (editor && operation) {
    const keys: string[] = []
    for (const e of editors) {
      for (const op of operations) {
        const key = `${e}${EMPTY}${op}`
        if (index.byEditorOperation.has(key)) keys.push(key)
      }
    }
    return collect(index.byEditorOperation, keys)
  }
  if (operator && operation) {
    const keys: string[] = []
    for (const o of operators) {
      for (const op of operations) {
        const key = `${o}${EMPTY}${op}`
        if (index.byOperatorOperation.has(key)) keys.push(key)
      }
    }
    return collect(index.byOperatorOperation, keys)
  }
  if (editor && operator) {
    const allowed = new Set(operators)
    return collect(index.byEditor, editors).filter((row) => allowed.has(String(row['操作人'] ?? '')))
  }
  if (editor) return collect(index.byEditor, editors)
  if (operator) return collect(index.byOperator, operators)
  if (operation) return collect(index.byOperation, operations)
  return []
}
