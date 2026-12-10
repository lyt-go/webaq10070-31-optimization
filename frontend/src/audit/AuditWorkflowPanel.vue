<template>
  <section class="audit-panel" data-testid="audit-workflow">
    <header class="audit-panel-head">
      <div>
        <h3>审计复核交接</h3>
        <p class="audit-panel-desc">
          按经手者与操作名称筛查审计日志，选中一条后提交复核。概览与普通登记不会加载这里的资源。
        </p>
      </div>
    </header>

    <form class="filter-bar audit-filter" @submit.prevent="runQuery">
      <label class="filter-item">
        <span>经手者</span>
        <input v-model="form.editor" list="audit-editors" data-testid="audit-filter-editor" placeholder="按经手者检索" />
      </label>
      <label class="filter-item">
        <span>操作名称</span>
        <input v-model="form.operation" list="audit-operations" data-testid="audit-filter-operation" placeholder="按操作名称检索" />
      </label>
      <label class="filter-item">
        <span>操作人</span>
        <input v-model="form.operator" list="audit-operators" data-testid="audit-filter-operator" placeholder="按操作人检索" />
      </label>
      <button class="btn primary" data-testid="audit-query" type="submit">重新筛查</button>
      <button class="btn ghost" data-testid="audit-reset" type="button" @click="resetQuery">重置条件</button>
      <datalist id="audit-editors"><option v-for="item in index.editors" :key="item" :value="item" /></datalist>
      <datalist id="audit-operations"><option v-for="item in index.operations" :key="item" :value="item" /></datalist>
      <datalist id="audit-operators"><option v-for="item in index.operators" :key="item" :value="item" /></datalist>
    </form>

    <p class="audit-count" data-testid="audit-result-count">
      筛得 {{ results.length }} 条，已选
      {{ selected ? `#${selected.id} ${selected['稿件标识'] ?? ''}` : '未选择' }}
    </p>

    <div class="table-scroll"><table class="data-table audit-table">
      <thead>
        <tr>
          <th>选择</th>
          <th>操作人</th>
          <th>操作名称</th>
          <th>经手编辑</th>
          <th>操作时刻</th>
          <th>稿件标识</th>
          <th>归属签名操作</th>
          <th>所属构建</th>
          <th>复核</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in results"
          :key="String(row.id)"
          :data-testid="`audit-row-${row.id}`"
          :class="{ selected: selectedId === Number(row.id) }"
        >
          <td>
            <input
              type="radio"
              name="audit-selection"
              :data-testid="`audit-select-${row.id}`"
              :checked="selectedId === Number(row.id)"
              @change="select(row)"
            />
          </td>
          <td>{{ row['操作人'] ?? '—' }}</td>
          <td>{{ row['操作名称'] ?? '—' }}</td>
          <td>{{ row['经手编辑'] ?? '—' }}</td>
          <td>{{ row['操作时刻'] ?? '—' }}</td>
          <td>{{ row['稿件标识'] ?? '—' }}</td>
          <td>
            <span v-if="attributionOf(row).linked" data-testid="audit-linked-sign">
              签名 #{{ attributionOf(row).signId }} {{ attributionOf(row).signRef }}
            </span>
            <span v-else class="muted" data-testid="audit-unlinked-sign">未关联</span>
          </td>
          <td>{{ attributionOf(row).build || '—' }}</td>
          <td>{{ row['复核状态'] ?? '—' }}</td>
        </tr>
        <tr v-if="!results.length">
          <td colspan="9" class="empty-state">没有符合条件审计日志，可放宽条件重新筛查</td>
        </tr>
      </tbody>
    </table></div>

    <div class="audit-actions">
      <label class="audit-inline">
        <span>提交人</span>
        <input v-model="submitter" data-testid="audit-submitter" placeholder="默认取经手编辑" />
      </label>
      <button class="btn primary" data-testid="audit-submit-review" type="button" :disabled="!selected" @click="submitReview">
        提交复核
      </button>
      <span v-if="flash" class="audit-flash" data-testid="audit-flash">{{ flash }}</span>
    </div>

    <details class="audit-handoffs" open>
      <summary>待接收的移交（{{ handoffs.length }}）</summary>
      <article v-for="handoff in handoffs" :key="handoff.id" class="handoff-card" :data-testid="`handoff-${handoff.id}`">
        <header class="handoff-head">
          <strong>#{{ handoff.id }} {{ handoff.receiptNo }}</strong>
          <span class="badge" :class="statusClass(handoff.status)" :data-testid="`handoff-status-${handoff.id}`">{{ handoff.status }}</span>
          <span class="muted">回执：{{ handoff.receiptState }}</span>
        </header>
        <dl class="cross-dl handoff-detail">
          <div v-for="line in handoffDetailLines(handoff)" :key="line.label">
            <dt>{{ line.label }}</dt><dd>{{ line.value }}</dd>
          </div>
        </dl>
        <p class="handoff-receipt" :data-testid="`handoff-receipt-${handoff.id}`">{{ handoff.receipt }}</p>
        <div v-if="liveCorrections(handoff).length" class="handoff-corrections" :data-testid="`handoff-corrections-${handoff.id}`">
          <span>之后的更正：</span>
          <ul>
            <li v-for="item in liveCorrections(handoff)" :key="item.auditId">
              #{{ item.auditId }} {{ item.auditRef }} · {{ item.at }} · {{ item.note }}
            </li>
          </ul>
        </div>
        <p v-if="handoff.reviewNote" class="handoff-review-note" :data-testid="`handoff-review-${handoff.id}`">{{ handoff.reviewNote }}</p>
        <div class="page-actions">
          <button class="btn" :data-testid="`handoff-verify-${handoff.id}`" type="button" @click="openVerify(handoff)">核对回执</button>
          <button
            class="btn primary"
            :data-testid="`handoff-ack-${handoff.id}`"
            type="button"
            :disabled="handoff.status === '已受理'"
            @click="acknowledge(handoff)"
          >
            确认受理
          </button>
        </div>
      </article>
      <p v-if="!handoffs.length" class="muted">暂无移交记录。</p>
    </details>

    <div v-if="pendingReview" class="modal-backdrop" data-testid="audit-review-modal">
      <div class="modal">
        <h3>复核提交回执</h3>
        <p>{{ pendingReview.receipt }}</p>
        <dl class="cross-dl">
          <div v-for="line in handoffDetailLines(pendingReview)" :key="line.label">
            <dt>{{ line.label }}</dt><dd>{{ line.value }}</dd>
          </div>
        </dl>
        <p class="muted">
          回执未到时，接收人看到的是本次锁定下来的签名操作编号与快照，不会被之后补录的同名记录替换。
        </p>
        <div class="page-actions">
          <button class="btn primary" data-testid="audit-review-close" type="button" @click="pendingReview = null">知道了</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { listRows } from '@/data/local-store'
import { attributionOf } from '@/data/audit-link'
import type { EntryRow } from '@/data/types'
import { auditIndex, queryAudit } from './query'
import {
  acknowledgeHandoff,
  correctionsForSign,
  createHandoff,
  handoffDetailLines,
  loadHandoffs,
  verifyHandoff,
  type AuditHandoff,
} from './handoffs'

const rows = ref<EntryRow[]>(listRows('audit'))
const index = computed(() => auditIndex(rows.value))
const form = ref({ editor: '', operation: '', operator: '' })
const results = ref<EntryRow[]>(queryAudit(auditIndex(rows.value)))
const selectedId = ref<number | null>(null)
const submitter = ref('')
const flash = ref('')
const handoffs = ref<AuditHandoff[]>(loadHandoffs())
const pendingReview = ref<AuditHandoff | null>(null)

const selected = computed(() => results.value.find((row) => Number(row.id) === selectedId.value) ?? null)

function syncFromStore() {
  rows.value = listRows('audit')
}

function runQuery() {
  syncFromStore()
  results.value = queryAudit(index.value, form.value)
  // 重新筛查后仍保留同一条选择；若它已不在结果里就清空，必须显式重新选。
  if (!results.value.some((row) => Number(row.id) === selectedId.value)) {
    selectedId.value = null
  }
  flash.value = ''
}

function resetQuery() {
  form.value = { editor: '', operation: '', operator: '' }
  runQuery()
}

function select(row: EntryRow) {
  selectedId.value = Number(row.id)
  flash.value = ''
}

function refreshHandoffs() {
  handoffs.value = loadHandoffs()
}

function liveCorrections(handoff: AuditHandoff) {
  if (!handoff.snapshot) return handoff.corrections
  return correctionsForSign(rows.value, handoff.snapshot.signId, handoff.auditId)
}

function submitReview() {
  if (!selected.value) return
  const signId = attributionOf(selected.value).signId
  const result = createHandoff(
    { auditId: Number(selected.value.id), submittedBy: submitter.value, expectedSignId: signId },
    listRows('audit'),
    listRows('sign'),
    listRows('artifact'),
  )
  flash.value = result.message
  if (result.ok && result.handoff) {
    pendingReview.value = result.handoff
    refreshHandoffs()
  }
}

function openVerify(handoff: AuditHandoff) {
  syncFromStore()
  const verification = verifyHandoff(handoff, rows.value, listRows('sign'), listRows('artifact'))
  flash.value = verification.reason
}

function acknowledge(handoff: AuditHandoff) {
  syncFromStore()
  const result = acknowledgeHandoff(handoff.id, rows.value, listRows('sign'), listRows('artifact'))
  flash.value = result.message
  refreshHandoffs()
}

function statusClass(status: AuditHandoff['status']): string {
  if (status === '已受理') return 'badge-green'
  if (status === '需人工核对') return 'badge-yellow'
  return 'badge-blue'
}
</script>

<style scoped>
.audit-panel { margin: 18px 0; padding: 16px; background: #fff; border: 1px solid var(--border); border-radius: 10px; }
.audit-panel-head h3 { margin: 0 0 4px; font-size: 16px; }
.audit-panel-desc { margin: 0 0 10px; color: var(--muted); font-size: 13px; }
.audit-filter { margin-top: 0; }
.audit-count { font-size: 13px; color: var(--muted); }
.audit-table tr.selected { background: #eef6ef; }
.audit-actions { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin: 12px 0; }
.audit-inline { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.audit-inline input { border: 1px solid #9eafa4; border-radius: 6px; padding: 8px; font: inherit; }
.audit-flash { color: var(--muted); font-size: 13px; }
.audit-handoffs { margin-top: 12px; border-top: 1px dashed var(--border); padding-top: 10px; }
.audit-handoffs summary { cursor: pointer; font-weight: 600; color: var(--muted); }
.handoff-card { border: 1px solid var(--border); border-radius: 8px; padding: 12px; margin-top: 10px; }
.handoff-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.handoff-detail { margin: 0; }
.handoff-receipt, .handoff-review-note { font-size: 13px; margin: 8px 0; }
.handoff-review-note { color: #8a5a00; }
.handoff-corrections { font-size: 12px; color: var(--muted); }
.handoff-corrections ul { margin: 4px 0 8px; padding-left: 18px; }
.muted { color: var(--muted); }
</style>
