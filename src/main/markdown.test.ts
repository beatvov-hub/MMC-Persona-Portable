import { describe, expect, it } from 'vitest'
import { createProfile } from '../shared/profile'
import { generateMarkdown } from './markdown'

function sample() {
  const p = createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000002')
  p.identity.name = '灯'; p.personality.summary = '落ち着いた人格'; p.responsibilities.primary = ['案内']
  p.world.publicInformation = ['公開プロフィール']; p.world.privateInformation = ['秘密の設定']
  p.currentContext.operationNotes = ['内部だけの運用']; p.sources = [{ sourceId: '00000000-0000-4000-8000-000000000003', name: '公開資料', type: 'website', location: 'https://example.test', purpose: '紹介', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '', isPublic: true, isCanonical: false }, { sourceId: '00000000-0000-4000-8000-000000000004', name: '秘密資料', type: 'internal_document', location: 'private.md', purpose: '内部', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '', isPublic: false, isCanonical: false }]
  return p
}

describe('Markdown出力', () => {
  it('完全版を生成し、明示指定がなければ非公開情報を除外する', () => { const output = generateMarkdown(sample(), 'full', { includeCareer: false, includePrivate: false }); expect(output).toContain('# 灯'); expect(output).not.toContain('秘密の設定') })
  it('AI読込用を生成できる', () => { expect(generateMarkdown(sample(), 'ai', { includeCareer: false, includePrivate: false })).toContain('## 判断基準') })
  it('Web掲載用から非公開情報と非公開情報源を除外する', () => {
    const output = generateMarkdown(sample(), 'web', { includeCareer: true, includePrivate: true })
    expect(output).toContain('公開プロフィール'); expect(output).toContain('公開資料')
    expect(output).not.toContain('秘密の設定'); expect(output).not.toContain('内部だけの運用'); expect(output).not.toContain('秘密資料')
  })
})
