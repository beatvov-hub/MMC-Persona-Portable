import { describe, expect, it } from 'vitest'
import { createProfile, defaultFieldMetadata } from './profile'
import { generateAdapterOutput, type AdapterService, type ContentPreset } from './adapters'

describe('サービス別アダプター', () => {
  it('5プリセットと5サービスを生成できる', () => {
    const profile = createProfile(); profile.identity.name = '灯'; const presets: ContentPreset[] = ['minimal', 'standard', 'full', 'work', 'casual']; const services: AdapterService[] = ['chatgpt', 'claude', 'gemini', 'generic', 'local_llm']
    for (const preset of presets) for (const service of services) expect(generateAdapterOutput(profile, { preset, service, purpose: 'system_prompt' }).text.length).toBeGreaterThan(20)
  })
  it('文字・UTF-8・概算トークンを計測し上限超過候補を返す', () => {
    const profile = createProfile(); profile.identity.name = '長い人格名'; profile.world.careerHistory.push({ itemId: crypto.randomUUID(), text: '長い経歴' })
    const output = generateAdapterOutput(profile, { preset: 'full', service: 'generic', purpose: 'system_prompt', characterLimit: 10 })
    expect(output.characters).toBeGreaterThan(10); expect(output.utf8Bytes).toBeGreaterThan(output.characters); expect(output.estimatedTokens).toBeGreaterThan(0); expect(output.exclusionCandidates).toContain('長い経歴')
  })
  it('never_export本文を外部AI出力へ含めない', () => {
    const profile = createProfile(); profile.personality.speakingStyle = '絶対秘密'; profile.fieldMetadata['/personality/speakingStyle'] = defaultFieldMetadata('never_export')
    expect(generateAdapterOutput(profile, { preset: 'full', service: 'chatgpt', purpose: 'custom_instructions' }).text).not.toContain('絶対秘密')
  })
})
