import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path'
import { createProfile } from '../shared/profile'; import type { MigrationRun } from '../shared/migrationLab'
let workspace = ''
vi.mock('./workspace', async () => { const safety = await import('./pathSafety'); return { requireWorkspace: async () => workspace, safeChild: safety.safeChild } })
import { listMigrationRuns, readMigrationRun, saveMigrationRun, saveTestSet } from './migrationTestRepository'

describe('引っ越しテスト保存', () => {
  beforeEach(async () => { workspace = await mkdtemp(path.join(os.tmpdir(), 'mmc-test-lab-')) }); afterEach(async () => rm(workspace, { recursive: true, force: true }))
  it('テストセットを保存できる', async () => { const p = createProfile(); const now = new Date().toISOString(); p.migrationTests.push({ testId: crypto.randomUUID(), title: '役割', category: 'role_understanding', question: '役割は？', expectedBehavior: '説明', mustInclude: ['編集'], mustNotInclude: [], importance: 3, enabled: true, notes: '', createdAt: now, updatedAt: now }); const file = await saveTestSet(p.profileId, p.migrationTests); expect(await readFile(file, 'utf8')).toContain('role_understanding') })
  it('回答と人間評価を正本外へ保存して履歴取得できる', async () => { const p = createProfile(); const now = new Date().toISOString(); const run: MigrationRun = { runId: crypto.randomUUID(), title: '比較1', createdAt: now, updatedAt: now, answers: [{ answerId: crypto.randomUUID(), testId: crypto.randomUUID(), serviceName: 'Local', modelName: 'A', executedAt: now, profileVersion: '1.0.0', adapter: 'generic', preset: 'standard', response: '回答', humanEvaluation: 'passed', evaluationReason: '再現できた', ratings: { overall: 'passed' } }] }; await saveMigrationRun(p.profileId, run); expect((await listMigrationRuns(p.profileId))[0]?.answerCount).toBe(1); expect((await readMigrationRun(p.profileId, run.runId)).answers[0]?.humanEvaluation).toBe('passed') })
})
