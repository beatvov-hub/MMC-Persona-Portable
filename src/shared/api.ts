import type { ApiResult, HistoryEntry, MarkdownKind, MarkdownOptions, Profile, ProfileSource, ProfileSummary, RestoreProfileRequest, SaveProfileRequest } from './profile'
import type { MigrationPreview } from './migration'
import type { PackManifest } from './personaPackSchema'
import type { MigrationRun } from './migrationLab'
import type { MigrationTest } from './profile'
import type { Proposal, ProposalDecision, ProposalReview } from './proposal'
import type { KnowledgeSource, KnowledgeSummary, RestoreKnowledgeRequest, SaveKnowledgeRequest } from './knowledge'
import type { DiagnosticIssue } from '../main/diagnostics'

export interface PersonaApi {
  workspace: {
    current(): Promise<string | null>
    choose(): Promise<ApiResult<string>>
    create(): Promise<ApiResult<string>>
  }
  profiles: {
    list(): Promise<ApiResult<ProfileSummary[]>>
    read(profileId: string): Promise<ApiResult<MigrationPreview>>
    migrate(profileId: string): Promise<ApiResult<MigrationPreview>>
    save(request: SaveProfileRequest): Promise<ApiResult<Profile>>
    remove(profileId: string): Promise<ApiResult<void>>
    duplicate(profileId: string): Promise<ApiResult<Profile>>
    backup(profileId: string): Promise<ApiResult<string>>
    history(profileId: string): Promise<ApiResult<HistoryEntry[]>>
    readHistory(profileId: string, fileName: string): Promise<ApiResult<Profile>>
    restore(request: RestoreProfileRequest): Promise<ApiResult<Profile>>
  }
  transfer: {
    chooseImport(): Promise<ApiResult<{ profile: Profile; duplicate: boolean; warnings: string[] }>>
    pasteImport(raw: string): Promise<ApiResult<{ profile: Profile; duplicate: boolean; warnings: string[] }>>
    exportJson(profile: Profile): Promise<ApiResult<string>>
    previewMarkdown(profile: Profile, kind: MarkdownKind, options: MarkdownOptions): Promise<ApiResult<string>>
    saveMarkdown(profileId: string, kind: MarkdownKind, markdown: string, destination: 'workspace' | 'dialog'): Promise<ApiResult<string>>
    saveGenerated(profileId: string, suggestedName: string, content: string, destination: 'workspace' | 'dialog'): Promise<ApiResult<string>>
    copy(text: string): Promise<ApiResult<void>>
  }
  packs: {
    save(profile: Profile, includeConfidential: boolean, destination: 'workspace' | 'dialog'): Promise<ApiResult<{ path: string; manifest: PackManifest; privacyReport: string }>>
    inspect(): Promise<ApiResult<{ valid: boolean; mismatches: string[]; warnings: string[]; manifest: PackManifest; profile: Profile; privacyReport: string; includesConfidential: boolean; duplicate: boolean; importToken?: string }>>
    importCandidate(token: string): Promise<ApiResult<Profile>>
  }
  migrationLab: {
    saveTestSet(profileId: string, tests: MigrationTest[]): Promise<ApiResult<string>>
    saveRun(profileId: string, run: MigrationRun): Promise<ApiResult<MigrationRun>>
    listRuns(profileId: string): Promise<ApiResult<Array<{ runId: string; title: string; updatedAt: string; answerCount: number }>>>
    readRun(profileId: string, runId: string): Promise<ApiResult<MigrationRun>>
  }
  proposals: {
    choose(profile: Profile): Promise<ApiResult<ProposalReview>>
    archive(profileId: string, proposal: Proposal, decisions: Record<number, ProposalDecision>): Promise<ApiResult<string>>
  }
  encryptedBackup: {
    create(scope: 'workspace' | 'profile', profileId: string | undefined, passphrase: string, destination: 'workspace' | 'dialog'): Promise<ApiResult<string>>
    restore(passphrase: string): Promise<ApiResult<{ destination: string; fileCount: number; scope: string }>>
  }
  diagnostics: {
    run(): Promise<ApiResult<{ checkedAt: string; workspace: string; issues: DiagnosticIssue[]; counts: { error: number; warning: number; review: number } }>>
    repair(issueIds: string[]): Promise<ApiResult<{ backupDir: string; quarantine: string; results: string[] }>>
  }
  textImport: { choose(): Promise<ApiResult<{ name: string; content: string }>> }
  knowledge: {
    list(): Promise<ApiResult<KnowledgeSummary[]>>
    read(sourceId: string): Promise<ApiResult<KnowledgeSource>>
    save(request: SaveKnowledgeRequest): Promise<ApiResult<KnowledgeSource>>
    remove(sourceId: string): Promise<ApiResult<void>>
    history(sourceId: string): Promise<ApiResult<HistoryEntry[]>>
    readHistory(sourceId: string, fileName: string): Promise<ApiResult<KnowledgeSource>>
    restore(request: RestoreKnowledgeRequest): Promise<ApiResult<KnowledgeSource>>
    importText(): Promise<ApiResult<KnowledgeSource>>
    importJson(): Promise<ApiResult<KnowledgeSource>>
    asProfileSource(sourceId: string): Promise<ApiResult<ProfileSource>>
    previewMarkdown(sourceId: string): Promise<ApiResult<string>>
    saveMarkdown(sourceId: string): Promise<ApiResult<string>>
  }
  app: { setDirty(dirty: boolean): void }
}

declare global { interface Window { personaApi: PersonaApi } }
