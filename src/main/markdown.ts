import type { MarkdownKind, MarkdownOptions, Profile, StableTextItem } from '../shared/profile'
import { profileTypeLabels, statusLabels } from '../shared/profile'
import { sanitizeForExport } from '../shared/privacy'

const esc = (value: string) => value.replaceAll('\r\n', '\n').trim()
const list = (values: Array<string | StableTextItem>) => values.map((value) => typeof value === 'string' ? value : value.text).filter(Boolean).map((v) => `- ${esc(v)}`).join('\n') || '- （未登録）'
const section = (title: string, body: string) => `## ${title}\n\n${body || '（未登録）'}\n`

function identity(p: Profile) {
  return section('基本情報', [
    `- 名前: ${p.identity.name || '（未登録）'}`, `- 表示名: ${p.identity.displayName || '（未登録）'}`,
    `- 所属: ${p.identity.organization || '（未登録）'}${p.identity.department ? ` / ${p.identity.department}` : ''}`,
    `- 役職: ${p.identity.position || '（未登録）'}`, `- 種別: ${profileTypeLabels[p.meta.profileType]}`,
    `- 状態: ${statusLabels[p.meta.status]}`, `- Version: ${p.meta.profileVersion}`
  ].join('\n'))
}

function responsibilities(p: Profile) {
  return section('担当業務', list(p.responsibilities.primary)) + section('担当外業務', list(p.responsibilities.outOfScope)) +
    section('得意分野', list(p.responsibilities.strengths)) + section('苦手分野', list(p.responsibilities.weaknesses)) +
    section('判断基準', list(p.responsibilities.decisionCriteria)) + section('行動原則', list(p.responsibilities.behaviorPrinciples)) +
    section('承認が必要な範囲', list(p.responsibilities.approvalRequired))
}

function personality(p: Profile) {
  return section('性格', esc(p.personality.summary)) + section('考え方・価値観', list(p.personality.values)) +
    section('話し方', esc(p.personality.speakingStyle)) + section('口癖', list(p.personality.catchphrases)) +
    section('趣味', list(p.personality.hobbies)) + section('好きなもの', list(p.personality.likes)) +
    section('苦手なもの', list(p.personality.dislikes)) + section('日常の癖', list(p.personality.habits)) + section('モットー', list(p.personality.motto)) +
    section('一言', esc(p.personality.closingMessage)) + section('避けるべき表現', list(p.personality.avoidExpressions)) + section('人格上の注意点', list(p.personality.notes))
}

function relationships(p: Profile) {
  const body = p.relationships.map((r) => `### ${r.targetName || '名称未設定'}\n\n- 対象ID: ${r.targetProfileId || '未設定'}\n- 関係: ${r.type || '未設定'}\n- 呼び方: ${r.howToAddress || '未設定'}\n- 相手からの評価: ${r.evaluationFromTarget || '未設定'}\n\n${r.description}\n\n共同業務:\n${list(r.sharedResponsibilities)}\n\n注意事項:\n${list(r.notes)}`).join('\n\n')
  return section('関係性', body)
}

function sources(p: Profile, publicOnly = false) {
  const values = p.sources.filter((s) => !publicOnly || s.isPublic)
  return section('情報源', values.map((s) => `- **${s.name || '名称未設定'}**（${s.type}）: ${s.purpose || '用途未設定'}${s.location ? ` — ${s.location}` : ''}`).join('\n'))
}

function context(p: Profile, includeInternal = false) {
  return section('最近の業務', list(p.currentContext.recentWork)) + section('現在の重点業務', list(p.currentContext.currentPriorities)) +
    section('使用中のAIサービス', list(p.currentContext.activeServices)) + section('推奨利用先', list(p.currentContext.recommendedServices)) +
    section('初回起動時に渡す情報', list(p.currentContext.onboardingInstructions)) + section('毎回渡すべき情報', list(p.currentContext.alwaysProvide)) +
    section('必要な補助資料', list(p.currentContext.supportingMaterials)) + section('禁止事項', list(p.currentContext.prohibitedActions)) +
    section('人間が最終確認する項目', list(p.currentContext.humanReviewRequired)) + (includeInternal ? section('引き継ぎ時の注意', list(p.currentContext.handoverNotes)) + section('プロフィール更新候補', list(p.currentContext.updateCandidates)) + section('運用メモ', list(p.currentContext.operationNotes)) : '')
}

export function generateMarkdown(p: Profile, kind: MarkdownKind, options: MarkdownOptions): string {
  p = sanitizeForExport(p, kind === 'web' ? 'web' : 'external_ai', options.includePrivate)
  const title = `# ${p.identity.displayName || p.identity.name || '名称未設定'}\n\n> Version ${p.meta.profileVersion} / ${p.meta.updatedAt}\n\n`
  if (kind === 'web') {
    return title + identity(p) + section('プロフィール', esc(p.personality.summary)) + section('担当領域', list(p.responsibilities.primary)) +
      section('得意分野', list(p.responsibilities.strengths)) + section('価値観', list(p.personality.values)) + section('公開情報', list(p.world.publicInformation)) + sources(p, true)
  }
  if (kind === 'ai') {
    let output = title + identity(p) + responsibilities(p) + personality(p) + relationships(p) + sources(p) + context(p, options.includePrivate)
    if (options.includeCareer) output += section('経歴', list(p.world.careerHistory))
    if (options.includePrivate) output += section('非公開情報', list(p.world.privateInformation)) + section('隠れた設定', list(p.world.hiddenSettings))
    return output
  }
  return title + identity(p) + responsibilities(p) + personality(p) + relationships(p) +
    section('組織・世界観', [p.world.organizationSummary, p.world.worldSetting, p.world.background].filter(Boolean).join('\n\n')) +
    section('経歴', list(p.world.careerHistory)) + section('隠れた設定', list(p.world.hiddenSettings)) + section('時系列上の重要事項', list(p.world.timeline)) +
    section('守るべき前提', list(p.world.immutableFacts)) + section('公開情報', list(p.world.publicInformation)) +
    section('非公開情報', list(p.world.privateInformation)) + sources(p) + context(p, true) +
    section('更新履歴', p.changeLog.map((c) => `- ${c.version} / ${c.changedAt}: ${c.reason} — ${c.summary}`).join('\n'))
}
