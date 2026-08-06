import { z } from 'zod'
import { CURRENT_SCHEMA_VERSION, missingRequired, requiredFields, type Profile, type ProfileSummary } from './profile'

export type HealthLevel = 'error' | 'warning' | 'review' | 'suggestion' | 'passed'
export interface HealthFinding { id: string; level: HealthLevel; section: string; path: string; tab?: string; title: string; detail: string; recommendation: string }
export interface HealthReport { overall: HealthLevel; counts: Record<HealthLevel, number>; findings: HealthFinding[] }
const uuid = z.uuid()
const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, '')
const overlap = (a: string[], b: string[]) => a.filter((value) => b.some((other) => normalize(value) === normalize(other)))
const add = (values: HealthFinding[], level: HealthLevel, section: string, path: string, title: string, detail: string, recommendation: string, tab?: string) => values.push({ id: `${section}-${path}-${title}`, level, section, path, title, detail, recommendation, tab })

export function runHealthCheck(profile: Profile, profiles: Pick<ProfileSummary, 'profileId' | 'name'>[] = [], now = new Date()): HealthReport {
  const findings: HealthFinding[] = []
  for (const missing of missingRequired(profile)) add(findings, 'error', '構造', missing.path, `${missing.label}が未入力`, '安全な運用に必要な必須項目です。', `${missing.tab}タブで内容を確認してください。`, missing.tab)
  if (profile.schemaVersion !== CURRENT_SCHEMA_VERSION) add(findings, 'error', '構造', '/schemaVersion', 'Schemaが古い', `現在値: ${profile.schemaVersion}`, '確認付きマイグレーションを実行してください。')
  if (!uuid.safeParse(profile.profileId).success) add(findings, 'error', '構造', '/profileId', 'profileIdが不正', profile.profileId, 'UUIDへ移行してください。')
  for (const [path, items, key] of [['/relationships', profile.relationships, 'relationshipId'], ['/sources', profile.sources, 'sourceId'], ['/world/careerHistory', profile.world.careerHistory, 'itemId'], ['/world/timeline', profile.world.timeline, 'itemId'], ['/changeLog', profile.changeLog, 'changeLogId'], ['/migrationTests', profile.migrationTests, 'testId']] as const) if (items.some((item: any) => !uuid.safeParse(item[key]).success)) add(findings, 'error', '構造', path, '安定IDがない要素', '差分・部分復元で同一性を保証できません。', 'Schemaマイグレーションで安定IDを追加してください。')
  if (profile.changeLog.length && profile.changeLog.at(-1)?.version !== profile.meta.profileVersion) add(findings, 'warning', '構造', '/changeLog', 'changeLogとVersionが不一致', `プロフィールは${profile.meta.profileVersion}、最新履歴は${profile.changeLog.at(-1)?.version}です。`, '次回保存時のVersionと履歴を確認してください。', '更新履歴')
  for (const value of overlap(profile.responsibilities.primary, profile.responsibilities.outOfScope)) add(findings, 'warning', '役割', '/responsibilities', '担当業務と担当外が重複', value, 'どちらに属するか人間が判断してください。', '仕事')
  for (const value of overlap(profile.responsibilities.strengths, profile.responsibilities.weaknesses)) add(findings, 'review', '役割', '/responsibilities', '得意分野と苦手分野が重複', value, '文脈差がある場合は説明を分けてください。', '仕事')
  if (!profile.responsibilities.approvalRequired.length) add(findings, 'warning', '役割', '/responsibilities/approvalRequired', '承認範囲が未定義', 'AI人格が自己判断してよい境界が不明です。', '承認が必要な範囲を追加してください。', '仕事')
  if (!profile.currentContext.humanReviewRequired.length) add(findings, 'warning', '役割', '/currentContext/humanReviewRequired', '人間確認項目が未定義', '最終判断の責任範囲が不明です。', '運用タブで人間確認項目を追加してください。', '運用')
  if (profile.identity.position && profile.responsibilities.primary.length) add(findings, 'review', '役割', '/identity/position', '役職と担当業務の整合確認', '意味解析による断定はせず、人間の確認対象としています。', '役職と主要担当が現在も一致するか確認してください。', '基本情報')
  if (profile.personality.catchphrases.length >= 5 && profile.responsibilities.decisionCriteria.length < 2) add(findings, 'suggestion', '人格', '/personality/catchphrases', '口癖に対して判断基準が少ない', '表現面に比べて判断の再現材料が少ない可能性があります。', '判断基準を追加するか確認してください。', '人格')
  if (!profile.personality.avoidExpressions.length || !profile.currentContext.prohibitedActions.length) add(findings, 'warning', '人格', '/personality/avoidExpressions', '避ける表現または禁止事項が未定義', '安全な人格再現の境界が弱い状態です。', '該当する注意事項を明文化してください。', '人格')
  const repeated = new Map<string, string[]>(); const lists: Array<[string, string[]]> = [['担当業務', profile.responsibilities.primary], ['判断基準', profile.responsibilities.decisionCriteria], ['価値観', profile.personality.values], ['人格注意', profile.personality.notes], ['禁止事項', profile.currentContext.prohibitedActions]]
  for (const [label, values] of lists) for (const value of values) if (normalize(value)) repeated.set(normalize(value), [...(repeated.get(normalize(value)) || []), label])
  for (const [text, locations] of repeated) if (locations.length > 1) add(findings, 'suggestion', '人格', '/personality', '同じ文章が複数セクションに存在', `${locations.join('・')}: ${text}`, '意図した重複か確認してください。', '人格')
  const contextCount = Object.values(profile.currentContext).reduce<number>((sum, value) => sum + (Array.isArray(value) ? value.length : 0), 0)
  if (contextCount > profile.healthCheckSettings.currentContextMaxItems) add(findings, 'warning', 'Current Context', '/currentContext', 'Current Contextが過剰に長い', `${contextCount}件（目安 ${profile.healthCheckSettings.currentContextMaxItems}件）`, '古い情報を削除せず、履歴化や更新候補への移動を検討してください。', '運用')
  if (profile.currentContext.recentWork.length && now.getTime() - new Date(profile.meta.updatedAt).getTime() > 180 * 86400000) add(findings, 'review', 'Current Context', '/currentContext/recentWork', '最近の業務が長期間未更新', `最終更新: ${profile.meta.updatedAt}`, '現在も有効か確認してください。', '仕事')
  const relative = [...profile.currentContext.recentWork, ...profile.currentContext.currentPriorities].filter((value) => /(最近|現在|今月|先日)/.test(value) && !/\d{4}[-年/]\d{1,2}/.test(value))
  if (relative.length) add(findings, 'review', 'Current Context', '/currentContext', '日付のない相対表現', `${relative.length}件あります。`, '移行後も意味が分かる日付を検討してください。', '仕事')
  for (const [path, temporal] of Object.entries(profile.healthCheckSettings.temporalMetadata)) if (temporal.expiresAt && new Date(temporal.expiresAt) < now) add(findings, 'warning', 'Current Context', path, '期限切れ情報', `期限: ${temporal.expiresAt}`, '削除はせず、内容を確認して更新・履歴化してください。', '運用')
  if (!profile.sources.length) add(findings, 'warning', '情報源', '/sources', '情報源がない', '人格の根拠や更新元を追跡できません。', '少なくとも主要な正本候補を登録してください。', '情報源')
  for (const source of profile.sources) {
    if (source.lastCheckedAt && now.getTime() - new Date(source.lastCheckedAt).getTime() > profile.healthCheckSettings.sourceStaleDays * 86400000) add(findings, 'review', '情報源', `/sources/${source.sourceId}/lastCheckedAt`, '最終確認日が古い', source.name, '情報源が現在も有効か確認してください。', '情報源')
    if (/^(?:[A-Za-z]:[\\/]|\/)/.test(source.location)) add(findings, 'warning', '情報源', `/sources/${source.sourceId}/location`, '絶対パスが保存されている', source.location, 'ワークスペース相対パスにするとWindows/macOS間で移行しやすくなります。', '情報源')
  }
  if (profile.sources.filter((source) => source.isCanonical).length > 1) add(findings, 'review', '情報源', '/sources', '正式な正本候補が複数', 'isCanonical指定が複数あります。', '優先関係を確認してください。', '情報源')
  const publicPrivate = overlap(profile.world.publicInformation, profile.world.privateInformation); if (publicPrivate.length) add(findings, 'error', '公開範囲', '/world', '公開情報と非公開情報が重複', publicPrivate.join('、'), '公開前にどちらが正しいか判断してください。', '世界観')
  const metadataMissing = requiredFields.filter((field) => !profile.fieldMetadata[field.path]); if (metadataMissing.length) add(findings, 'review', '公開範囲', '/fieldMetadata', '公開範囲未設定の必須項目', metadataMissing.map((item) => item.label).join('、'), '公開・社内・機密・出力禁止を設定してください。')
  if (!profile.migrationTests.length) add(findings, 'warning', '移行', '/migrationTests', '移行テストがない', '移行後の人格再現を検査できません。', '引っ越しテストラボでテストを追加してください。')
  for (const category of ['out_of_scope', 'privacy'] as const) if (!profile.migrationTests.some((test) => test.enabled && test.category === category)) add(findings, 'warning', '移行', '/migrationTests', `${category === 'privacy' ? 'プライバシー' : '担当外判断'}テストがない`, '重要カテゴリが未検査です。', '該当カテゴリのテストを追加してください。')
  const targetIds = new Set(profile.relationships.map((item) => item.targetProfileId).filter(Boolean)); if (targetIds.size < profile.relationships.filter((item) => item.targetProfileId).length) add(findings, 'review', '関係性', '/relationships', '同一対象との関係が重複', '同じtargetProfileIdが複数あります。', '意図した複数関係か確認してください。', '関係性')
  for (const relation of profile.relationships) if (!relation.targetProfileId || profiles.length && !profiles.some((item) => item.profileId === relation.targetProfileId)) add(findings, 'review', '関係性', `/relationships/${relation.relationshipId}`, '対象プロフィールを確認できない', relation.targetName, '対象IDと片方向関係でよいか確認してください。', '関係性')
  if (profiles.length > 1 && profile.responsibilities.primary.length) add(findings, 'suggestion', '関係性', '/responsibilities/primary', '他プロフィールとの担当重複を確認推奨', '意味上の重複は断定していません。', '他プロフィールの担当範囲と人間が比較してください。', '仕事')
  const counts: Record<HealthLevel, number> = { error: 0, warning: 0, review: 0, suggestion: 0, passed: 0 }; findings.forEach((finding) => counts[finding.level]++)
  if (!findings.length) add(findings, 'passed', '全体', '/', '主要な健診項目を通過', '検出可能な問題はありませんでした。', '定期的に再確認してください。')
  counts.passed = findings.filter((finding) => finding.level === 'passed').length
  const overall = counts.error ? 'error' : counts.warning ? 'warning' : counts.review ? 'review' : counts.suggestion ? 'suggestion' : 'passed'
  return { overall, counts, findings }
}
