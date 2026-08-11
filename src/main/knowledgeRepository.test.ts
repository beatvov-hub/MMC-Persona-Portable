import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createProfile } from '../shared/profile'
import { createKnowledgeSourceFromText } from '../shared/knowledge'

let workspace = ''
vi.mock('./workspace', async () => {
  const safety = await import('./pathSafety')
  return { requireWorkspace: async () => workspace, safeChild: safety.safeChild }
})

import { knowledgeSourceAsProfileSource, listKnowledgeHistory, listKnowledgeSources, readKnowledgeSource, saveKnowledgeMarkdown, saveKnowledgeSource } from './knowledgeRepository'
import { saveProfile } from './repository'

describe('Knowledge保存', () => {
  beforeEach(async () => { workspace = await mkdtemp(path.join(os.tmpdir(), 'mmc-knowledge-test-')) })
  afterEach(async () => { await rm(workspace, { recursive: true, force: true }) })

  it('Knowledge Sourceを保存して読み込める', async () => {
    const source = createKnowledgeSourceFromText('会社概要.txt', '本文', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000301')
    const saved = await saveKnowledgeSource({ source })
    expect((await readKnowledgeSource(saved.sourceId)).meta.title).toBe('会社概要')
  })

  it('保存前履歴を作成する', async () => {
    const source = createKnowledgeSourceFromText('沿革.txt', '初版', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000302')
    const saved = await saveKnowledgeSource({ source })
    saved.meta.description = '更新'
    await saveKnowledgeSource({ source: saved, expectedUpdatedAt: saved.meta.updatedAt, changeSummary: '説明更新' })
    expect(await listKnowledgeHistory(saved.sourceId)).toHaveLength(1)
  })

  it('Personaからの参照数を一覧へ表示する', async () => {
    const source = await saveKnowledgeSource({ source: createKnowledgeSourceFromText('制度.txt', '本文', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000303') })
    const profile = createProfile('2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000304')
    profile.sources.push(await knowledgeSourceAsProfileSource(source.sourceId))
    await saveProfile({ profile })
    expect((await listKnowledgeSources()).find((item) => item.sourceId === source.sourceId)?.referenceCount).toBe(1)
  })

  it('Markdownを派生物として書き出す', async () => {
    const source = await saveKnowledgeSource({ source: createKnowledgeSourceFromText('ラウンジ.txt', 'ラウンジ本文', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000305') })
    const file = await saveKnowledgeMarkdown(source.sourceId)
    expect(await readFile(file, 'utf8')).toContain('ラウンジ本文')
  })
})
