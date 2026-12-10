import type { EntryRow } from '@/data/types'

export const MODULE = 'sign'
export const ENTITY = '签名验证'
export const NAME = '签名验证'
export const OPERATION_TERM = "验证签名"
export const FIELDS = ["签名对象", "签名算法", "验证结果", "稿件标识", "经手编辑", "登记日期", "备注"]
export const REQUIRED_FIELDS = ["签名对象", "签名算法", "验证结果"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"验证签名": "已确认", "提交确认": "待确认", "撤回记录": "已撤回", "补录更正": "待确认"}

const VALID_ALGOS = ['RSA-SHA256', 'ECDSA-P256', 'Ed25519', 'HMAC-SHA256', 'GPG']
const VALID_RESULTS = ['通过', '未通过', '警告', '跳过']

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const f of REQUIRED_FIELDS) { if (!values[f]?.trim()) errors.push(f) }
  if (values['签名算法']?.trim() && !VALID_ALGOS.includes(values['签名算法'].trim())) errors.push(`签名算法必须为：${VALID_ALGOS.join('、')}`)
  if (values['验证结果']?.trim() && !VALID_RESULTS.includes(values['验证结果'].trim())) errors.push(`验证结果必须为：${VALID_RESULTS.join('、')}`)
  if (values['签名对象']?.trim() && values['签名对象'].trim().length < 5) errors.push('签名对象路径长度不足')
  if (values['稿件标识']?.trim() && !/^SIGN-\d{4}$/.test(values['稿件标识'].trim())) errors.push('稿件标识格式需为 SIGN-XXXX')
  return errors
}

export function actionTarget(action: string): string | undefined { return ACTION_RULES[action] }

export function domainSnapshot(rows: EntryRow[]) {
  const b = Object.fromEntries(STATUS_ORDER.map(s => [s, rows.filter(r => r.status === s).length]))
  const rd: Record<string, number> = {}; for (const r of rows) { rd[String(r['验证结果'] ?? '')] = (rd[String(r['验证结果'] ?? '')] || 0) + 1 }
  const ad: Record<string, number> = {}; for (const r of rows) { ad[String(r['签名算法'] ?? '')] = (ad[String(r['签名算法'] ?? '')] || 0) + 1 }
  const passed = rows.filter(r => String(r['验证结果'] ?? '') === '通过').length
  return { module: MODULE, entity: ENTITY, artifact: `${ENTITY}状态记录`, count: rows.length, abnormal: rows.filter(r => r.abnormal).length, byStatus: b, resultDist: rd, algoDist: ad, passed, passRate: rows.length > 0 ? ((passed / rows.length) * 100).toFixed(1) + '%' : '0%' }
}

export function signsByAlgorithm(rows: EntryRow[]): Record<string, number> { const d: Record<string, number> = {}; for (const r of rows) { d[String(r['签名算法'] ?? '未知')] = (d[String(r['签名算法'] ?? '未知')] || 0) + 1 } return d }

export function signsByResult(rows: EntryRow[]): Record<string, number> {
  const d: Record<string, number> = {}
  for (const r of rows) { d[String(r['验证结果'] ?? '未知')] = (d[String(r['验证结果'] ?? '未知')] || 0) + 1 }
  return d
}

export function failedSigns(rows: EntryRow[]): EntryRow[] { return rows.filter(r => String(r['验证结果'] ?? '') === '未通过') }

export function warningSigns(rows: EntryRow[]): EntryRow[] { return rows.filter(r => String(r['验证结果'] ?? '') === '警告') }

export function signsByEditor(rows: EntryRow[]): Record<string, number> {
  const d: Record<string, number> = {}; for (const r of rows) { d[String(r['经手编辑'] ?? '未知')] = (d[String(r['经手编辑'] ?? '未知')] || 0) + 1 }
  return d
}

// 跨模块：检查签名对象是否与构建产物路径匹配
export function checkSignAgainstArtifact(signObject: string, artifactRows: EntryRow[]): boolean {
  return artifactRows.some(r => String(r['产物路径'] ?? '').includes(signObject) || signObject.includes(String(r['产物路径'] ?? '')))
}

// 按算法和结果交叉分析
export function signCrossAnalysis(rows: EntryRow[]): { algorithm: string; passed: number; failed: number; warned: number }[] {
  const map = new Map<string, { passed: number; failed: number; warned: number }>()
  for (const r of rows) {
    const algo = String(r['签名算法'] ?? '未知')
    const result = String(r['验证结果'] ?? '')
    const m = map.get(algo) || { passed: 0, failed: 0, warned: 0 }
    if (result === '通过') m.passed++
    else if (result === '未通过') m.failed++
    else if (result === '警告') m.warned++
    map.set(algo, m)
  }
  return [...map.entries()].map(([algorithm, v]) => ({ algorithm, ...v }))
}

// 按签名对象分组统计
export function signsByObject(rows: EntryRow[]): Record<string, number> {
  const d: Record<string, number> = {}; for (const r of rows) { d[String(r['签名对象'] ?? '未知')] = (d[String(r['签名对象'] ?? '未知')] || 0) + 1 }
  return d
}