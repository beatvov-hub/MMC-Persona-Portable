import { z } from 'zod'
import { defaultFieldMetadata, profileSchema, type Profile } from './profile'

export const proposalSchema = z.object({
  proposalSchemaVersion: z.literal('1.0.0'), proposalId: z.uuid(), targetProfileId: z.uuid(), targetProfileVersion: z.string(), createdAt: z.string().datetime({ offset: true }),
  proposedBy: z.object({ service: z.string(), model: z.string(), name: z.string() }).passthrough(),
  sourceReferences: z.array(z.object({ type: z.string(), label: z.string(), location: z.string(), quotedEvidence: z.string() }).passthrough()),
  summary: z.string(), changes: z.array(z.object({ operation: z.enum(['add', 'replace', 'remove']), path: z.string(), proposedValue: z.unknown().optional(), reason: z.string(), confidence: z.enum(['low', 'medium', 'high']) }).passthrough())
}).passthrough()
export type Proposal = z.infer<typeof proposalSchema>
export type ProposalDecision = { status: 'accepted' | 'rejected' | 'held'; editedValue?: unknown }
export interface ProposalIssue { changeIndex?: number; level: 'error' | 'warning'; message: string }
export interface ProposalReview { proposal: Proposal; staleVersion: boolean; issues: ProposalIssue[]; currentValues: Array<{ exists: boolean; value?: unknown; neverExport: boolean }> }

const forbiddenRoots = new Set(['schemaVersion', 'profileId', 'changeLog', 'proposalHistory', 'migrationHistory'])
const poison = new Set(['__proto__', 'prototype', 'constructor'])
const decode = (value: string) => value.replaceAll('~1', '/').replaceAll('~0', '~')
function parts(pointer: string) { if (!pointer.startsWith('/') || pointer === '/') throw new Error('JSON Pointer形式のフィールドパスが必要です。'); const values = pointer.split('/').slice(1).map(decode); if (values.some((part) => poison.has(part))) throw new Error('危険なフィールドパスです。'); return values }
function stableIndex(array: unknown[], segment: string) { return array.findIndex((item) => item && typeof item === 'object' && ['relationshipId', 'sourceId', 'itemId', 'testId'].some((key) => (item as any)[key] === segment)) }
function read(root: any, pointer: string) { let value = root; for (const part of parts(pointer)) { if (Array.isArray(value)) { const index = /^\d+$/.test(part) ? Number(part) : stableIndex(value, part); if (index < 0) return { exists: false }; value = value[index] } else if (value && typeof value === 'object' && part in value) value = value[part]; else return { exists: false } } return { exists: true, value } }

function typeCompatible(current: unknown, proposed: unknown) { if (current === null || proposed === null) return true; if (Array.isArray(current)) return Array.isArray(proposed); return typeof current === typeof proposed }

export function reviewProposal(profile: Profile, input: unknown): ProposalReview {
  const proposal = proposalSchema.parse(input); const issues: ProposalIssue[] = []
  if (proposal.targetProfileId !== profile.profileId) issues.push({ level: 'error', message: 'targetProfileIdが選択プロフィールと一致しません。' })
  const currentValues = proposal.changes.map((change, index) => {
    let current: { exists: boolean; value?: unknown } = { exists: false }; let neverExport = false
    try {
      const pathParts = parts(change.path); if (forbiddenRoots.has(pathParts[0]!)) issues.push({ changeIndex: index, level: 'error', message: '正本管理情報を提案から変更することはできません。' })
      current = read(profile, change.path); neverExport = profile.fieldMetadata[change.path]?.visibility === 'never_export'
      if (neverExport) issues.push({ changeIndex: index, level: 'warning', message: '出力禁止項目への提案です。根拠と公開範囲を慎重に確認してください。' })
      if ((change.operation === 'replace' || change.operation === 'remove') && !current.exists) issues.push({ changeIndex: index, level: 'error', message: '対象項目が現在の正本に存在しません。' })
      if (change.operation === 'add' && current.exists && !Array.isArray(current.value)) issues.push({ changeIndex: index, level: 'error', message: '既存の非配列項目にはaddできません。replaceを使用してください。' })
      if (change.operation === 'replace' && current.exists && !typeCompatible(current.value, change.proposedValue)) issues.push({ changeIndex: index, level: 'error', message: '提案値の型が現在値と一致しません。' })
    } catch (error) { issues.push({ changeIndex: index, level: 'error', message: error instanceof Error ? error.message : '不正なパスです。' }) }
    return { ...current, neverExport }
  })
  return { proposal, staleVersion: proposal.targetProfileVersion !== profile.meta.profileVersion, issues, currentValues }
}

function mutate(root: any, operation: Proposal['changes'][number]['operation'], pointer: string, proposedValue: unknown) {
  const path = parts(pointer); let current = root
  for (const part of path.slice(0, -1)) { if (Array.isArray(current)) { const index = /^\d+$/.test(part) ? Number(part) : stableIndex(current, part); if (index < 0) throw new Error('対象配列要素が見つかりません。'); current = current[index] } else current = current[part] }
  const leaf = path.at(-1)!
  if (Array.isArray(current)) { const index = /^\d+$/.test(leaf) ? Number(leaf) : stableIndex(current, leaf); if (operation === 'remove') current.splice(index, 1); else if (operation === 'add') current.push(structuredClone(proposedValue)); else current[index] = structuredClone(proposedValue) }
  else if (operation === 'remove') delete current[leaf]
  else if (operation === 'add' && Array.isArray(current[leaf])) current[leaf].push(structuredClone(proposedValue))
  else current[leaf] = structuredClone(proposedValue)
}

export function applyProposalDecisions(profile: Profile, review: ProposalReview, decisions: Record<number, ProposalDecision>, reviewer: string, now = new Date().toISOString()): Profile {
  const output = structuredClone(profile); const acceptedFields: string[] = []; const rejectedFields: string[] = []
  for (const [rawIndex, decision] of Object.entries(decisions)) {
    const index = Number(rawIndex); const change = review.proposal.changes[index]; if (!change) continue
    if (decision.status === 'accepted') {
      if (review.issues.some((issue) => issue.changeIndex === index && issue.level === 'error')) throw new Error(`項目${index + 1}には未解決の検証エラーがあります。`)
      mutate(output, change.operation, change.path, decision.editedValue === undefined ? change.proposedValue : decision.editedValue); acceptedFields.push(change.path)
      output.fieldMetadata[change.path] = { ...defaultFieldMetadata(review.currentValues[index]?.neverExport ? 'never_export' : output.fieldMetadata[change.path]?.visibility || 'internal'), sourceType: 'ai_proposal', sourceReferences: review.proposal.sourceReferences.map((source) => `${source.type}:${source.label}${source.location ? ` (${source.location})` : ''}`), reviewStatus: 'approved', approvedBy: reviewer, approvedAt: now, lastReviewedAt: now, notes: change.reason }
    } else if (decision.status === 'rejected') rejectedFields.push(change.path)
  }
  const status = acceptedFields.length && rejectedFields.length ? 'partially_accepted' : acceptedFields.length ? 'accepted' : rejectedFields.length ? 'rejected' : 'held'
  output.proposalHistory.push({ proposalId: review.proposal.proposalId, importedAt: review.proposal.createdAt, proposedBy: [review.proposal.proposedBy.service, review.proposal.proposedBy.model, review.proposal.proposedBy.name].filter(Boolean).join(' / '), sourceDescription: review.proposal.sourceReferences.map((source) => source.label).join('、'), status, reviewedBy: reviewer, reviewedAt: now, acceptedFields, rejectedFields, summary: review.proposal.summary })
  const parsed = profileSchema.safeParse(output); if (!parsed.success) throw new Error(`採用後のプロフィール構造が不正です: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' / ')}`)
  return parsed.data
}
