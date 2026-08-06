import { describe, expect, it } from 'vitest'
import { createProfile, defaultFieldMetadata } from './profile'
import { applyProposalDecisions, reviewProposal } from './proposal'

function proposal(profileId: string, version = '1.0.0') { return { proposalSchemaVersion: '1.0.0', proposalId: crypto.randomUUID(), targetProfileId: profileId, targetProfileVersion: version, createdAt: new Date().toISOString(), proposedBy: { service: 'AI', model: 'M', name: '' }, sourceReferences: [{ type: 'conversation_log', label: '会話', location: '', quotedEvidence: '根拠' }], summary: '話し方更新', changes: [{ operation: 'replace', path: '/personality/speakingStyle', proposedValue: '端的に話す', reason: '会話に基づく', confidence: 'medium' }] } }
describe('AI提案箱', () => {
  it('正常proposalを検証して古いVersionを検知する', () => { const p = createProfile(); const review = reviewProposal(p, proposal(p.profileId, '0.9.0')); expect(review.staleVersion).toBe(true); expect(review.issues).toHaveLength(0) })
  it('不正パスを拒否する', () => { const p = createProfile(); const value = proposal(p.profileId); value.changes[0]!.path = '/__proto__/polluted'; expect(reviewProposal(p, value).issues.some((issue) => issue.level === 'error')).toBe(true) })
  it('採用項目だけ反映し根拠をfieldMetadataへ残す', () => { const p = createProfile(); p.personality.speakingStyle = '丁寧'; p.personality.summary = '元の性格'; const value = proposal(p.profileId); value.changes.push({ operation: 'replace', path: '/personality/summary', proposedValue: '別の性格', reason: '推測', confidence: 'medium' }); const review = reviewProposal(p, value); const applied = applyProposalDecisions(p, review, { 0: { status: 'accepted' }, 1: { status: 'rejected' } }, 'director'); expect(applied.personality.speakingStyle).toBe('端的に話す'); expect(applied.personality.summary).toBe('元の性格'); expect(applied.fieldMetadata['/personality/speakingStyle']?.sourceType).toBe('ai_proposal'); expect(applied.proposalHistory.at(-1)?.status).toBe('partially_accepted') })
  it('never_exportへの変更でも公開区分を維持する', () => { const p = createProfile(); p.fieldMetadata['/personality/speakingStyle'] = defaultFieldMetadata('never_export'); const review = reviewProposal(p, proposal(p.profileId)); const applied = applyProposalDecisions(p, review, { 0: { status: 'accepted' } }, 'director'); expect(applied.fieldMetadata['/personality/speakingStyle']?.visibility).toBe('never_export') })
  it('別プロフィール宛てのproposalは共有適用処理でも拒否する', () => {
    const current = createProfile(); current.personality.speakingStyle = '元の話し方'
    const review = reviewProposal(current, proposal(crypto.randomUUID()))
    expect(() => applyProposalDecisions(current, review, { 0: { status: 'accepted' } }, 'director')).toThrow('提案全体の検証エラー')
    expect(current.personality.speakingStyle).toBe('元の話し方')
  })
  it('レビュー後に対象プロフィールが変わっても適用直前に再検証する', () => {
    const target = createProfile(); const review = reviewProposal(target, proposal(target.profileId))
    const another = createProfile(); another.personality.speakingStyle = '変更前'
    expect(() => applyProposalDecisions(another, review, { 0: { status: 'accepted' } }, 'director')).toThrow('targetProfileId')
    expect(another.personality.speakingStyle).toBe('変更前')
  })
  it('編集後の値も適用直前に型検証する', () => {
    const p = createProfile(); p.personality.speakingStyle = '文字列'; const review = reviewProposal(p, proposal(p.profileId))
    expect(() => applyProposalDecisions(p, review, { 0: { status: 'accepted', editedValue: 123 } }, 'director')).toThrow('編集後の値の型')
    expect(p.personality.speakingStyle).toBe('文字列')
  })
  it('add操作だけ配列末尾記号を許可する', () => {
    const p = createProfile(); const value: any = proposal(p.profileId)
    value.changes = [{ operation: 'add', path: '/responsibilities/primary/-', proposedValue: '新しい担当', reason: '追加', confidence: 'high' }]
    const review = reviewProposal(p, value); expect(review.issues.filter((issue) => issue.level === 'error')).toHaveLength(0)
    const applied = applyProposalDecisions(p, review, { 0: { status: 'accepted' } }, 'director'); expect(applied.responsibilities.primary).toEqual(['新しい担当'])
    value.changes[0].operation = 'replace'; expect(reviewProposal(p, value).issues.some((issue) => issue.level === 'error')).toBe(true)
  })
})
