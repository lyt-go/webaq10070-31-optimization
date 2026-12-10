import { listRows, saveRows } from './local-store'
import type { EntryRow } from './types'

/**
 * 审计日志与「真实签名操作」之间的关联字段。
 *
 * 这些键只作为记录上的附加元数据，不会改变审计日志模块的列定义。
 * 关键在于：交接只认这里的签名记录编号与当时的快照，绝不按「操作名称」
 * 反查签名操作，避免同名操作把复核引到另一个构建上。
 */
export const LINK_MODULE = '关联模块'
export const LINK_ID = '关联编号'
export const LINK_REF = '关联标识'
export const LINK_OBJECT = '关联对象'
export const LINK_RESULT = '关联结果'
export const LINK_BUILD = '关联构建'
export const AUDIT_EVENT = '审计事件'

export const REVIEW_STATUS = '复核状态'
export const CORRECTION_TARGET = '更正针对'
export const CORRECTION_NOTE = '更正说明'

export const SIGN_MODULE = 'sign'

export type AuditAttribution = {
  linked: boolean
  signId: number | null
  signRef: string
  object: string
  result: string
  build: string
}

export function localDate(value: Date = new Date()): string {
  const y = value.getFullYear()
  const m = String(value.getMonth() + 1).padStart(2, '0')
  const d = String(value.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function timestamp(value: Date = new Date()): string {
  return value.toISOString()
}

export function nextRowId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

export function signIdOf(row: EntryRow): number | null {
  if (String(row[LINK_MODULE] ?? '') !== SIGN_MODULE) return null
  const id = Number(row[LINK_ID])
  return Number.isFinite(id) && id > 0 ? id : null
}

export function attributionOf(row: EntryRow): AuditAttribution {
  const signId = signIdOf(row)
  return {
    linked: signId !== null,
    signId,
    signRef: String(row[LINK_REF] ?? ''),
    object: String(row[LINK_OBJECT] ?? ''),
    result: String(row[LINK_RESULT] ?? ''),
    build: String(row[LINK_BUILD] ?? ''),
  }
}

/**
 * 依据签名对象解析所属构建。同一路径若有多个构建登记，取最近登记的那一条。
 * 这里只用于生成/展示快照；复核归属始终以签名记录编号为准。
 */
export function resolveBuildForSign(signObject: string, artifactRows: EntryRow[]): string {
  const target = signObject.trim()
  if (!target) return ''
  const exact = artifactRows.filter((row) => String(row['产物路径'] ?? '') === target)
  const fuzzy = exact.length
    ? exact
    : artifactRows.filter((row) => {
        const path = String(row['产物路径'] ?? '')
        return path !== '' && (path.includes(target) || target.includes(path))
      })
  if (!fuzzy.length) return ''
  const latest = [...fuzzy].sort((a, b) => {
    const byDate = String(b['登记日期'] ?? '').localeCompare(String(a['登记日期'] ?? ''))
    return byDate !== 0 ? byDate : Number(b.id) - Number(a.id)
  })[0]
  return String(latest['编译版本'] ?? '')
}

function signAuditRowBase(signRow: EntryRow, auditRows: EntryRow[], artifactRows: EntryRow[], now: Date): EntryRow {
  const id = nextRowId(auditRows)
  const signId = Number(signRow.id)
  const signObject = String(signRow['签名对象'] ?? '')
  return {
    id,
    status: '已确认',
    pending: false,
    abnormal: false,
    '操作人': String(signRow['经手编辑'] ?? '系统'),
    '操作名称': '签名验证',
    '操作时刻': localDate(now),
    '稿件标识': `AUDI-${String(id).padStart(4, '0')}`,
    '经手编辑': String(signRow['经手编辑'] ?? '系统'),
    '登记日期': localDate(now),
    '备注': '',
    [LINK_MODULE]: SIGN_MODULE,
    [LINK_ID]: String(signId),
    [LINK_REF]: String(signRow['稿件标识'] ?? ''),
    [LINK_OBJECT]: signObject,
    [LINK_RESULT]: String(signRow['验证结果'] ?? ''),
    [LINK_BUILD]: resolveBuildForSign(signObject, artifactRows),
  }
}

export function buildSignWithdrawalAuditRow(
  signRow: EntryRow,
  auditRows: EntryRow[],
  artifactRows: EntryRow[],
  now: Date = new Date(),
): EntryRow {
  const row = signAuditRowBase(signRow, auditRows, artifactRows, now)
  row['备注'] = `撤回签名验证操作：${row[LINK_OBJECT]}（签名记录 #${row[LINK_ID]} ${row[LINK_REF]}）`
  row[AUDIT_EVENT] = '签名撤回'
  row[REVIEW_STATUS] = '待移交'
  return row
}

export function buildSignCorrectionAuditRow(
  signRow: EntryRow,
  auditRows: EntryRow[],
  artifactRows: EntryRow[],
  note = '',
  now: Date = new Date(),
): EntryRow {
  const row = signAuditRowBase(signRow, auditRows, artifactRows, now)
  const signId = Number(signRow.id)
  const detail = note.trim() || `按实际受理记录更正签名操作 #${signId} ${row[LINK_REF]} 的审计结果。`
  row['备注'] = detail
  row[AUDIT_EVENT] = '签名更正'
  row[CORRECTION_TARGET] = String(signId)
  row[CORRECTION_NOTE] = detail
  return row
}

/**
 * 签名验证办理撤回后，把「实际办理的那一条签名操作」写进审计日志。
 * 同一签名记录只补一次撤回审计，避免重复点击生成多份交接材料。
 */
export function recordSignWithdrawalAudit(signRow: EntryRow): EntryRow | null {
  const signId = Number(signRow.id)
  if (!Number.isFinite(signId)) return null
  const auditRows = listRows('audit')
  const linkedWithdrawal = auditRows.find(
    (row) => signIdOf(row) === signId && String(row[AUDIT_EVENT] ?? '') === '签名撤回',
  )
  if (linkedWithdrawal) return null
  const signObject = String(signRow['签名对象'] ?? '')
  // 兼容旧材料：早期登记的撤回日志没有关联编号，只能按备注里的路径补齐归属。
  const legacy = auditRows.find(
    (row) =>
      String(row[AUDIT_EVENT] ?? '') === '' &&
      String(row['操作名称'] ?? '') === '签名验证' &&
      !signIdOf(row) &&
      row['备注'] !== undefined &&
      signObject !== '' &&
      String(row['备注']).includes(signObject) &&
      String(row['备注']).includes(String(signRow['稿件标识'] ?? '')) &&
      String(row['稿件标识'] ?? '') !== ''
  )
  if (legacy) {
    const index = auditRows.indexOf(legacy)
    const next = [...auditRows]
    next[index] = {
      ...legacy,
      [LINK_MODULE]: SIGN_MODULE,
      [LINK_ID]: String(signId),
      [LINK_REF]: String(signRow['稿件标识'] ?? ''),
      [LINK_OBJECT]: signObject,
      [LINK_RESULT]: String(signRow['验证结果'] ?? ''),
      [LINK_BUILD]: resolveBuildForSign(signObject, listRows('artifact')),
      [AUDIT_EVENT]: '签名撤回',
      [REVIEW_STATUS]: '待移交',
    }
    saveRows('audit', next)
    return next[index]
  }
  const row = buildSignWithdrawalAuditRow(signRow, auditRows, listRows('artifact'))
  saveRows('audit', [...auditRows, row])
  return row
}

/**
 * 按同一真实受理的签名操作补一条更正。更正绑定签名记录编号，
 * 接收人核对时能依此把更正和原签名操作对上，而不依赖同名匹配。
 */
export function recordSignCorrectionAudit(signRow: EntryRow, note = ''): EntryRow {
  const auditRows = listRows('audit')
  const signObject = String(signRow['签名对象'] ?? '')
  const signId = Number(signRow.id)
  const sameName = listRows('sign').filter(
    (row) => Number(row.id) !== signId && String(row['签名对象'] ?? '') === signObject,
  )
  const detail =
    note.trim() ||
    `按实际受理记录更正签名操作 #${signId}（${String(signRow['稿件标识'] ?? '')}）。` +
      (sameName.length
        ? `同名对象另登记为 ${sameName.map((row) => `#${row.id} ${String(row['稿件标识'] ?? '')}`).join('、')}，本次更正不指向这些记录。`
        : '')
  const row = buildSignCorrectionAuditRow(signRow, auditRows, listRows('artifact'), detail)
  saveRows('audit', [...auditRows, row])
  return row
}
