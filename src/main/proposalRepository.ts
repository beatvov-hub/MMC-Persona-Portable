import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { proposalSchema, reviewProposal, type ProposalDecision, type ProposalReview } from '../shared/proposal'
import type { Profile } from '../shared/profile'
import { requireWorkspace, safeChild } from './workspace'

async function proposalRoot(profileId: string) { return safeChild(path.join(await requireWorkspace(), 'profiles'), profileId, 'proposals') }
async function atomic(file: string, value: unknown) { const temp = `${file}.${randomUUID()}.tmp`; await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8'); await rename(temp, file) }

export async function importProposal(profile: Profile, file: string): Promise<ProposalReview> {
  let raw: unknown; try { raw = JSON.parse(await readFile(file, 'utf8')) } catch { throw new Error('proposal.jsonを解析できません。元ファイルと正本は変更されていません。') }
  const review = reviewProposal(profile, raw); const root = await proposalRoot(profile.profileId); const pending = safeChild(root, 'pending'); await mkdir(pending, { recursive: true }); await atomic(safeChild(pending, `${review.proposal.proposalId}.json`), review.proposal); return review
}
export async function archiveProposal(profileId: string, proposalInput: unknown, decisions: Record<number, ProposalDecision>) {
  const proposal = proposalSchema.parse(proposalInput); const statuses = Object.values(decisions).map((value) => value.status); const folder = statuses.includes('accepted') ? 'reviewed' : statuses.length && statuses.every((value) => value === 'rejected') ? 'rejected' : 'pending'
  const root = await proposalRoot(profileId); const destination = safeChild(root, folder); await mkdir(destination, { recursive: true }); const file = safeChild(destination, `${proposal.proposalId}.json`); await atomic(file, { ...proposal, reviewDecisions: decisions, reviewedAt: new Date().toISOString() })
  if (folder !== 'pending') await rm(safeChild(root, 'pending', `${proposal.proposalId}.json`), { force: true })
  return file
}
