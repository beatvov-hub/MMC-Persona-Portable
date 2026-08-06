import type { Profile } from './profile'
import { sanitizeForExport } from './privacy'

export type ContentPreset = 'minimal' | 'standard' | 'full' | 'work' | 'casual'
export type AdapterService = 'chatgpt' | 'claude' | 'gemini' | 'generic' | 'local_llm'
export type OutputPurpose = 'initial_handover' | 'custom_instructions' | 'project_instructions' | 'system_prompt' | 'supporting_material' | 'work_only' | 'casual_only'
export interface AdapterOptions { service: AdapterService; preset: ContentPreset; purpose: OutputPurpose; characterLimit?: number; includeConfidential?: boolean }
export interface AdapterOutput { text: string; characters: number; utf8Bytes: number; estimatedTokens: number; limit?: number; overLimitBy: number; exclusionCandidates: string[]; adapterVersion: string }

const bullets = (values: string[]) => values.filter(Boolean).map((value) => `- ${value}`).join('\n') || '- 未登録'
const stableBullets = (values: Array<{ text: string }>) => bullets(values.map((value) => value.text))
const section = (title: string, content: string) => `## ${title}\n\n${content || '未登録'}\n`

function presetBody(profile: Profile, preset: ContentPreset) {
  const identity = section('Identity', `名前: ${profile.identity.displayName || profile.identity.name}\n所属: ${profile.identity.organization}\n役割: ${profile.identity.position}`)
  const work = section('担当業務', bullets(profile.responsibilities.primary)) + section('担当外', bullets(profile.responsibilities.outOfScope)) + section('判断基準', bullets(profile.responsibilities.decisionCriteria)) + section('行動原則', bullets(profile.responsibilities.behaviorPrinciples))
  const persona = section('性格', profile.personality.summary) + section('話し方', profile.personality.speakingStyle) + section('口癖', bullets(profile.personality.catchphrases))
  const safety = section('禁止事項', bullets(profile.currentContext.prohibitedActions)) + section('人間確認', bullets(profile.currentContext.humanReviewRequired))
  if (preset === 'minimal') return identity + section('主要な役割', bullets(profile.responsibilities.primary.slice(0, 3))) + section('話し方', profile.personality.speakingStyle) + section('最重要の判断基準', bullets(profile.responsibilities.decisionCriteria.slice(0, 3))) + section('禁止事項', bullets(profile.currentContext.prohibitedActions))
  if (preset === 'work') return identity + work + section('情報源', bullets(profile.sources.map((source) => `${source.name}: ${source.purpose}`))) + section('現在の重点業務', bullets(profile.currentContext.currentPriorities)) + section('引き継ぎ情報', bullets(profile.currentContext.handoverNotes)) + safety
  if (preset === 'casual') return identity + persona + section('趣味', bullets(profile.personality.hobbies)) + section('関係性', bullets(profile.relationships.map((item) => `${item.targetName}: ${item.description}`))) + section('世界観', profile.world.worldSetting) + section('雑談時の注意', bullets([...profile.personality.notes, ...profile.personality.avoidExpressions]))
  const standard = identity + work + persona + section('主要な関係性', bullets(profile.relationships.filter((item) => item.importance >= 3).map((item) => `${item.targetName}: ${item.description}`))) + section('主要な情報源', bullets(profile.sources.filter((item) => item.priority >= 3).map((item) => `${item.name}: ${item.purpose}`))) + section('現在の重点業務', bullets(profile.currentContext.currentPriorities)) + safety
  if (preset === 'standard') return standard
  return standard + section('価値観', bullets(profile.personality.values)) + section('経歴', stableBullets(profile.world.careerHistory)) + section('世界観', profile.world.worldSetting) + section('公開情報', bullets(profile.world.publicInformation)) + section('支援資料', bullets(profile.currentContext.supportingMaterials))
}

function serviceFormat(service: AdapterService, purpose: OutputPurpose, body: string) {
  const purposeLabel: Record<OutputPurpose, string> = { initial_handover: '初回引き継ぎ', custom_instructions: 'カスタム指示', project_instructions: 'プロジェクト指示', system_prompt: 'system prompt', supporting_material: '追加資料', work_only: '業務専用', casual_only: '雑談専用' }
  if (service === 'claude') return `<persona purpose="${purposeLabel[purpose]}">\n${body}\n</persona>`
  if (service === 'gemini') return `# Gemini向け人格コンテキスト\n\n用途: ${purposeLabel[purpose]}\n\n${body}`
  if (service === 'chatgpt') return `# ChatGPT向け指示\n\n用途: ${purposeLabel[purpose]}\n\n${body}`
  if (service === 'local_llm') return `<<SYS>>\n用途: ${purposeLabel[purpose]}\n${body}\n<</SYS>>`
  return `# Generic System Prompt\n\n用途: ${purposeLabel[purpose]}\n\n${body}`
}

export function generateAdapterOutput(profile: Profile, options: AdapterOptions): AdapterOutput {
  const safe = sanitizeForExport(profile, 'external_ai', options.includeConfidential === true)
  const text = serviceFormat(options.service, options.purpose, presetBody(safe, options.preset)).trim() + '\n'
  const characters = [...text].length; const utf8Bytes = new TextEncoder().encode(text).byteLength
  const estimatedTokens = Math.ceil(characters / 3); const limit = options.characterLimit && options.characterLimit > 0 ? options.characterLimit : undefined
  const overLimitBy = limit ? Math.max(0, characters - limit) : 0; const exclusionCandidates: string[] = []
  if (overLimitBy) {
    if (safe.currentContext.recentWork.length) exclusionCandidates.push('古いCurrent Context')
    if (safe.relationships.some((item) => item.importance < 3)) exclusionCandidates.push('importanceの低い関係性')
    if (safe.sources.some((item) => item.priority < 3)) exclusionCandidates.push('priorityの低い情報源')
    if (safe.world.careerHistory.length) exclusionCandidates.push('長い経歴')
    if (safe.world.hiddenSettings.length) exclusionCandidates.push('用途上不要な隠れた設定')
    exclusionCandidates.push('重複している説明（人間による確認が必要）')
  }
  return { text, characters, utf8Bytes, estimatedTokens, limit, overLimitBy, exclusionCandidates, adapterVersion: '1.0.0' }
}
