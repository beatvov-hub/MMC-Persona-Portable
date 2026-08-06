import { z } from 'zod'
import { defaultFieldMetadata, profileSchema, type Profile } from './profile'
import { getOwnPointerValue, parseAndValidatePointer, removeOwnPointerValue, setOwnPointerValue } from './jsonPointer'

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

function typeCompatible(current: unknown, proposed: unknown) { if (current === null || proposed === null) return true; if (Array.isArray(current)) return Array.isArray(proposed); return typeof current === typeof proposed }

export function reviewProposal(profile: Profile, input: unknown): ProposalReview {
  const proposal = proposalSchema.parse(input); const issues: ProposalIssue[] = []
  if (proposal.targetProfileId !== profile.profileId) issues.push({ level: 'error', message: 'targetProfileIdが選択プロフィールと一致しません。' })
  const currentValues = proposal.changes.map((change, index) => {
    let current: { exists: boolean; value?: unknown } = { exists: false }; let neverExport = false
    try {
      const pathParts = parseAndValidatePointer(change.path); if (forbiddenRoots.has(pathParts[0]!)) issues.push({ changeIndex: index, level: 'error', message: '正本管理情報を提案から変更することはできません。' })
      if (change.operation === 'add' && pathParts.at(-1) === '-') {
        const parentPath = change.path.slice(0, change.path.lastIndexOf('/')); const parent = getOwnPointerValue(profile, parentPath)
        if (!parent.exists || !Array.isArray(parent.value)) throw new Error('配列末尾へのadd対象が配列ではありません。')
      } else current = getOwnPointerValue(profile, change.path)
      neverExport = profile.fieldMetadata[change.path]?.visibility === 'never_export'
      if (neverExport) issues.push({ changeIndex: index, level: 'warning', message: '出力禁止項目への提案です。根拠と公開範囲を慎重に確認してください。' })
      if ((change.operation === 'replace' || change.operation === 'remove') && !current.exists) issues.push({ changeIndex: index, level: 'error', message: '対象項目が現在の正本に存在しません。' })
      if (change.operation === 'add' && current.exists && !Array.isArray(current.value)) issues.push({ changeIndex: index, level: 'error', message: '既存の非配列項目にはaddできません。replaceを使用してください。' })
      if (change.operation === 'replace' && current.exists && !typeCompatible(current.value, change.proposedValue)) issues.push({ changeIndex: index, level: 'error', message: '提案値の型が現在値と一致しません。' })
    } catch (error) { issues.push({ changeIndex: index, level: 'error', message: error instanceof Error ? error.message : '不正なパスです。' }) }
    return { ...current, neverExport }
  })
  return { proposal, staleVersion: proposal.targetProfileVersion !== profile.meta.profileVersion, issues, currentValues }
}

function mutate(root: unknown, operation: Proposal['changes'][number]['operation'], pointer: string, proposedValue: unknown) {
  if (operation === 'remove') removeOwnPointerValue(root, pointer)
  else setOwnPointerValue(root, pointer, proposedValue, operation)
}

export function applyProposalDecisions(profile: Profile, review: ProposalReview, decisions: Record<number, ProposalDecision>, reviewer: string, now = new Date().toISOString()): Profile {
  const revalidated = reviewProposal(profile, review.proposal)
  const globalErrors = revalidated.issues.filter((issue) => issue.changeIndex === undefined && issue.level === 'error')
  if (globalErrors.length) throw new Error(`提案全体の検証エラーにより適用できません: ${globalErrors.map((issue) => issue.message).join(' / ')}`)
  const output = structuredClone(profile); const acceptedFields: string[] = []; const rejectedFields: string[] = []
  for (const [rawIndex, decision] of Object.entries(decisions)) {
    const index = Number(rawIndex); const change = revalidated.proposal.changes[index]; if (!change) continue
    if (decision.status === 'accepted') {
      if (revalidated.issues.some((issue) => issue.changeIndex === index && issue.level === 'error')) throw new Error(`項目${index + 1}には未解決の検証エラーがあります。`)
      const value = decision.editedValue === undefined ? change.proposedValue : decision.editedValue
      if (change.operation === 'replace' && revalidated.currentValues[index]?.exists && !typeCompatible(revalidated.currentValues[index]?.value, value)) throw new Error(`項目${index + 1}の編集後の値の型が現在値と一致しません。`)
      mutate(output, change.operation, change.path, value); acceptedFields.push(change.path)
      const metadataPath = change.operation === 'add' && change.path.endsWith('/-') ? change.path.slice(0, change.path.lastIndexOf('/')) : change.path
      output.fieldMetadata[metadataPath] = { ...defaultFieldMetadata(revalidated.currentValues[index]?.neverExport ? 'never_export' : output.fieldMetadata[metadataPath]?.visibility || 'internal'), sourceType: 'ai_proposal', sourceReferences: revalidated.proposal.sourceReferences.map((source) => `${source.type}:${source.label}${source.location ? ` (${source.location})` : ''}`), reviewStatus: 'approved', approvedBy: reviewer, approvedAt: now, lastReviewedAt: now, notes: change.reason }
    } else if (decision.status === 'rejected') rejectedFields.push(change.path)
  }
  const status = acceptedFields.length && rejectedFields.length ? 'partially_accepted' : acceptedFields.length ? 'accepted' : rejectedFields.length ? 'rejected' : 'held'
  output.proposalHistory.push({ proposalId: revalidated.proposal.proposalId, importedAt: revalidated.proposal.createdAt, proposedBy: [revalidated.proposal.proposedBy.service, revalidated.proposal.proposedBy.model, revalidated.proposal.proposedBy.name].filter(Boolean).join(' / '), sourceDescription: revalidated.proposal.sourceReferences.map((source) => source.label).join('、'), status, reviewedBy: reviewer, reviewedAt: now, acceptedFields, rejectedFields, summary: revalidated.proposal.summary })
  const parsed = profileSchema.safeParse(output); if (!parsed.success) throw new Error(`採用後のプロフィール構造が不正です: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' / ')}`)
  return parsed.data
}
