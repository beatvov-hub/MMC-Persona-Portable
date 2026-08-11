import { describe, expect, it } from 'vitest'
import { createEmptyKnowledgeSource, createKnowledgeSourceFromText, knowledgeMarkdown, knowledgeSourceSchema, knowledgeToProfileSource, normalizeImportedKnowledge } from './knowledge'

describe('Knowledge Schema', () => {
  it('documentを正本として検証できる', () => {
    const source = createKnowledgeSourceFromText('会社概要.txt', '本文', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000201')
    expect(knowledgeSourceSchema.parse(source).meta.contentType).toBe('document')
  })

  it('sourceIdと日時の空値を取り込み時に補完する', () => {
    const source = normalizeImportedKnowledge({ schemaVersion: '1.0.0', sourceId: '', meta: { title: '沿革', createdAt: '', updatedAt: '' }, content: { sections: [] } }, '2026-08-08T00:00:00.000Z', () => '00000000-0000-4000-8000-000000000202')
    expect(source.sourceId).toBe('00000000-0000-4000-8000-000000000202')
    expect(source.meta.createdAt).toBe('2026-08-08T00:00:00.000Z')
    expect(source.meta.updatedAt).toBe('2026-08-08T00:00:00.000Z')
  })

  it('不正な非空sourceIdは拒否する', () => {
    expect(() => normalizeImportedKnowledge({ schemaVersion: '1.0.0', sourceId: 'bad', meta: { title: 'x' }, content: { sections: [] } })).toThrow('sourceId')
  })

  it('Knowledge URIをPersona sourceへ変換する', () => {
    const source = createEmptyKnowledgeSource('document', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000203')
    const profileSource = knowledgeToProfileSource(source)
    expect(profileSource.location).toBe('knowledge://00000000-0000-4000-8000-000000000203')
    expect(profileSource.type).toBe('internal_document')
  })

  it('Markdownを派生物として生成できる', () => {
    const source = createKnowledgeSourceFromText('社内通貨.txt', 'MMC本文', '2026-08-08T00:00:00.000Z', '00000000-0000-4000-8000-000000000204')
    expect(knowledgeMarkdown(source)).toContain('MMC本文')
  })
})
