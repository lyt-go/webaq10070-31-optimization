import {
  AUDIT_EVENT,
  CORRECTION_NOTE,
  CORRECTION_TARGET,
  REVIEW_STATUS,
  attributionOf,
  resolveBuildForSign,
  timestamp,
} from '@/data/audit-link'
import type { EntryRow } from '@/data/types'
import { listRows, saveRows } from '@/data/local-store'

const HANDOFF_KEY = 'build-trace-desk:handoffs'

export type HandoffStatus = '待复核' | '已受理' | '需人工核对'
export type ReceiptState = '已提交' | '已回执'

export type HandoffSignSnapshot = {
  signId: number
  signRef: string
  object: string
  result: string
  /** 发起移交那一刻，签名对象所属的构建。 */
  build: string
}

export type HandoffCorrection = {
  auditId: number
  auditRef: string
  note: string
  at: string
  operator: string
}

export type AuditHandoff = {
  id: number
  status: HandoffStatus
  auditId: number
  auditRef: string
  operation: string
  editor: string
  submittedBy: string
  submittedAt: string
  receiptNo: string
  receiptState: ReceiptState
  receipt: string
  /** 归属可靠时才有签名快照；旧材料可能为 null。 */
  snapshot: HandoffSignSnapshot | null
  attributionReliable: boolean
  corrections: HandoffCorrection[]
  reviewedAt: string
  reviewNote: string
}

export type HandoffVerification = {
  ok: boolean
  status: HandoffStatus
  reason: string
  sign: EntryRow | null
  snapshotBuild: string
  currentBuild: string
  buildChanged: boolean
  corrections: HandoffCorrection[]
  /** 编号对不上、只能按同名找到的候选，仅用于提示。 */
  nameOnlyCandidates: EntryRow[]
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function loadHandoffs(): AuditHandoff[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const raw = window.localStorage.getItem(HANDOFF_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as AuditHandoff[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveHandoffs(handoffs: AuditHandoff[]): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(HANDOFF_KEY, JSON.stringify(handoffs))
  }
}

export function resetHandoffs(): void {
  saveHandoffs([])
}

export function nextHandoffId(handoffs: AuditHandoff[]): number {
  return Math.max(0, ...handoffs.map((item) => Number(item.id) || 0)) + 1
}

export function nextReceiptNo(now: Date = new Date()): string {
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const seq = String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0') + String(now.getSeconds()).padStart(2, '0')
  return `HF-${stamp}-${seq}`
}

/** 找出针对某条签名操作的更正，可按来源审计编号限定「之后」。 */
export function correctionsForSign(
  auditRows: EntryRow[],
  signId: number,
  afterAuditId = 0,
): HandoffCorrection[] {
  return auditRows
    .filter((row) => {
      if (String(row[AUDIT_EVENT] ?? '') !== '签名更正') return false
      if (String(row[CORRECTION_TARGET] ?? '') !== String(signId)) return false
      return Number(row.id) > afterAuditId
    })
    .map((row) => ({
      auditId: Number(row.id),
      auditRef: String(row['稿件标识'] ?? ''),
      note: String(row[CORRECTION_NOTE] ?? row['备注'] ?? ''),
      at: String(row['操作时刻'] ?? ''),
      operator: String(row['操作人'] ?? ''),
    }))
    .sort((a, b) => a.auditId - b.auditId)
}

export type CreateHandoffInput = {
  auditId: number
  submittedBy?: string
  /** 经过筛查后显式选中的签名编号；与记录实际关联不一致时拒绝，防止误用旧选择。 */
  expectedSignId?: number | null
  now?: Date
}

export type CreateHandoffResult = { ok: boolean; message: string; handoff?: AuditHandoff }

export function createHandoff(
  input: CreateHandoffInput,
  auditRows: EntryRow[],
  signRows: EntryRow[],
  artifactRows: EntryRow[],
): CreateHandoffResult {
  const audit = auditRows.find((row) => Number(row.id) === input.auditId)
  if (!audit) {
    return { ok: false, message: `没有找到编号为 ${input.auditId} 的审计日志` }
  }
  const attribution = attributionOf(audit)
  if (
    input.expectedSignId !== undefined &&
    input.expectedSignId !== null &&
    input.expectedSignId !== attribution.signId
  ) {
    return { ok: false, message: '选中的记录与签名操作不一致，请重新筛查后明确选择' }
  }

  const now = input.now ?? new Date()
  const handoffs = loadHandoffs()
  const id = nextHandoffId(handoffs)
  const operator = input.submittedBy?.trim() || String(audit['经手编辑'] ?? audit['操作人'] ?? '经办人')

  let snapshot: HandoffSignSnapshot | null = null
  let reliable = false
  let corrections: HandoffCorrection[] = []
  let receipt: string

  if (attribution.linked && attribution.signId !== null) {
    const sign = signRows.find((row) => Number(row.id) === attribution.signId)
    if (sign) {
      reliable = true
      snapshot = {
        signId: attribution.signId,
        signRef: attribution.signRef || String(sign['稿件标识'] ?? ''),
        object: attribution.object || String(sign['签名对象'] ?? ''),
        result: attribution.result || String(sign['验证结果'] ?? ''),
        build: attribution.build || resolveBuildForSign(String(sign['签名对象'] ?? ''), artifactRows),
      }
      corrections = correctionsForSign(auditRows, attribution.signId, Number(audit.id))
      receipt = `复核已提交（${snapshot.signRef || `#${snapshot.signId}`}）：受理签名操作 #${snapshot.signId}，所属构建 ${snapshot.build || '未登记'}；等待接收人核对。`
    } else {
      receipt = `复核已提交：关联的签名操作 #${attribution.signId} 已不存在，请接收人另外核对。`
    }
  } else {
    receipt = '复核已提交：该日志未记录可靠归属，请接收人另外核对签名操作后再确认。'
  }

  const handoff: AuditHandoff = {
    id,
    status: reliable ? '待复核' : '需人工核对',
    auditId: Number(audit.id),
    auditRef: String(audit['稿件标识'] ?? ''),
    operation: String(audit['操作名称'] ?? ''),
    editor: String(audit['经手编辑'] ?? ''),
    submittedBy: operator,
    submittedAt: timestamp(now),
    receiptNo: nextReceiptNo(now),
    receiptState: '已提交',
    receipt,
    snapshot,
    attributionReliable: reliable,
    corrections,
    reviewedAt: '',
    reviewNote: '',
  }
  saveHandoffs([handoff, ...handoffs])
  markAuditHandedOff(audit, handoff)
  return { ok: true, message: receipt, handoff }
}

/** 把来源审计记录标记为已移交，便于列表区分尚未交接的记录。 */
function markAuditHandedOff(audit: EntryRow, handoff: AuditHandoff): void {
  const rows = listRows('audit')
  const index = rows.findIndex((row) => Number(row.id) === handoff.auditId)
  if (index < 0) return
  const next = [...rows]
  next[index] = { ...rows[index], [REVIEW_STATUS]: '已移交' }
  saveRows('audit', next)
}

/**
 * 核对回执：以移交时锁定的签名编号为准。
 * 同名操作只作为提示，绝不据此自动确认版本。
 */
export function verifyHandoff(
  handoff: AuditHandoff,
  auditRows: EntryRow[],
  signRows: EntryRow[],
  artifactRows: EntryRow[],
): HandoffVerification {
  const base: HandoffVerification = {
    ok: false,
    status: '需人工核对',
    reason: '',
    sign: null,
    snapshotBuild: handoff.snapshot?.build ?? '',
    currentBuild: '',
    buildChanged: false,
    corrections: handoff.corrections,
    nameOnlyCandidates: [],
  }

  if (!handoff.attributionReliable || !handoff.snapshot) {
    return {
      ...base,
      reason: '该移交来源于没有可靠归属的旧日志，需要另外核对签名操作，不能直接确认。',
    }
  }

  const snapshot = handoff.snapshot
  const sign = signRows.find((row) => Number(row.id) === snapshot.signId)
  const nameCandidates = signRows.filter(
    (row) =>
      Number(row.id) !== snapshot.signId &&
      (String(row['签名对象'] ?? '') === snapshot.object ||
        (snapshot.signRef !== '' && String(row['稿件标识'] ?? '') === snapshot.signRef)),
  )

  if (!sign) {
    return {
      ...base,
      nameOnlyCandidates: nameCandidates,
      reason: nameCandidates.length
        ? `受理的签名操作 #${snapshot.signId} 已不存在；虽然找到同名操作，但编号不一致，不能据此确认版本，需要另外核对。`
        : `受理的签名操作 #${snapshot.signId} 已不存在，需要另外核对。`,
    }
  }

  const currentObject = String(sign['签名对象'] ?? '')
  if (snapshot.signRef && String(sign['稿件标识'] ?? '') !== snapshot.signRef) {
    return {
      ...base,
      sign,
      currentBuild: resolveBuildForSign(currentObject, artifactRows),
      nameOnlyCandidates: nameCandidates,
      reason: `签名操作 #${snapshot.signId} 的标识已变为 ${String(sign['稿件标识'] ?? '')}，与移交时的 ${snapshot.signRef} 不一致，需要另外核对。`,
    }
  }

  const currentBuild = resolveBuildForSign(currentObject, artifactRows)
  const corrections = correctionsForSign(auditRows, snapshot.signId, handoff.auditId)
  const buildChanged = Boolean(snapshot.build && currentBuild && snapshot.build !== currentBuild)
  return {
    ok: true,
    status: '已受理',
    reason: `已核对受理的签名操作 #${snapshot.signId}（${snapshot.signRef}）：当时的所属构建 ${snapshot.build || '未登记'}${
      buildChanged ? `，当前构建已变为 ${currentBuild}` : ''
    }；之后有 ${corrections.length} 条更正。`,
    sign,
    snapshotBuild: snapshot.build,
    currentBuild,
    buildChanged,
    corrections,
    nameOnlyCandidates: nameCandidates,
  }
}

export function acknowledgeHandoff(
  handoffId: number,
  auditRows: EntryRow[],
  signRows: EntryRow[],
  artifactRows: EntryRow[],
  now: Date = new Date(),
): { ok: boolean; message: string; verification?: HandoffVerification } {
  const handoffs = loadHandoffs()
  const index = handoffs.findIndex((item) => Number(item.id) === handoffId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${handoffId} 的移交` }
  const verification = verifyHandoff(handoffs[index], auditRows, signRows, artifactRows)
  const updated: AuditHandoff = {
    ...handoffs[index],
    status: verification.status,
    receiptState: '已回执',
    reviewedAt: timestamp(now),
    reviewNote: verification.reason,
    corrections: verification.corrections,
  }
  const next = [...handoffs]
  next[index] = updated
  saveHandoffs(next)
  return { ok: verification.ok, message: verification.reason, verification }
}

/** 接收人界面上直接可读的移交详情行，便于逐项核对。 */
export function handoffDetailLines(handoff: AuditHandoff): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [
    { label: '复核编号', value: handoff.receiptNo },
    { label: '来源审计', value: `${handoff.auditRef || '—'}（#${handoff.auditId}）` },
    { label: '操作名称', value: handoff.operation || '—' },
    { label: '提交人', value: handoff.submittedBy },
  ]
  if (handoff.snapshot) {
    lines.push(
      { label: '受理签名操作', value: `#${handoff.snapshot.signId} ${handoff.snapshot.signRef}`.trim() },
      { label: '移交时所属构建', value: handoff.snapshot.build || '未登记' },
      { label: '签名对象', value: handoff.snapshot.object || '—' },
      { label: '验证结果', value: handoff.snapshot.result || '—' },
    )
  } else {
    lines.push({ label: '受理签名操作', value: '无可靠归属' })
  }
  lines.push({ label: '复核状态', value: handoff.status })
  if (handoff.reviewNote) lines.push({ label: '核对说明', value: handoff.reviewNote })
  return lines
}
