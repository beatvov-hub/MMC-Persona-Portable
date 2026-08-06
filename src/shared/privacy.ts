import type { Profile } from './profile'
import { parseAndValidatePointer, removeOwnPointerValue } from './jsonPointer'

export type ExportAudience = 'web' | 'external_ai' | 'persona_pack' | 'json'
export interface PrivacySummary {
  publicCount: number; internalCount: number; confidentialCount: number; neverExportCount: number;
  includedPaths: string[]; excludedPaths: string[]; confidentialPaths: string[]; neverExportPaths: string[];
  nonPublicSources: string[]; hiddenSettingsCount: number; currentContextCount: number; humanReviewCount: number; warnings: string[]
}

export interface PersonaPackPrivacyStats {
  purpose: 'external' | 'internal'; includedSourceCount: number; publicSourceCount: number; nonPublicSourceCount: number;
  excludedSourceCount: number; localPathSourceCount: number; confidentialItemCount: number; neverExportExcludedCount: number;
  privateInformationExcludedCount: number
}

export interface PersonaPackPrepared { profile: Profile; stats: PersonaPackPrivacyStats }

function hasContent(value: unknown) { return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== '' }

export function privacySummary(profile: Profile, audience: ExportAudience, includeConfidential = false): PrivacySummary {
  const counts = { public: 0, internal: 0, confidential: 0, never_export: 0 }
  const includedPaths: string[] = []; const excludedPaths: string[] = []; const confidentialPaths: string[] = []; const neverExportPaths: string[] = []
  for (const [path, metadata] of Object.entries(profile.fieldMetadata)) {
    parseAndValidatePointer(path)
    counts[metadata.visibility]++
    const excluded = metadata.visibility === 'never_export' || audience === 'web' && metadata.visibility !== 'public' || metadata.visibility === 'confidential' && !includeConfidential
    if (excluded) excludedPaths.push(path); else includedPaths.push(path)
    if (metadata.visibility === 'confidential') confidentialPaths.push(path)
    if (metadata.visibility === 'never_export') neverExportPaths.push(path)
  }
  if (audience === 'web' || !includeConfidential) {
    const semanticPrivate = { '/world/privateInformation': profile.world.privateInformation, '/world/hiddenSettings': profile.world.hiddenSettings }
    for (const [path, values] of Object.entries(semanticPrivate)) if (values.length && !excludedPaths.includes(path)) excludedPaths.push(path)
  }
  const nonPublicSources = profile.sources.filter((source) => !source.isPublic).map((source) => source.name || source.sourceId)
  const currentContextCount = Object.values(profile.currentContext).reduce<number>((total, value) => total + (Array.isArray(value) ? value.filter(hasContent).length : 0), 0)
  const warnings: string[] = []
  if (includeConfidential && confidentialPaths.length) warnings.push(`機密指定の${confidentialPaths.length}項目を含みます。出力先と保管方法を確認してください。`)
  if (audience === 'web' && nonPublicSources.length) warnings.push(`非公開情報源${nonPublicSources.length}件を除外します。`)
  if (!includeConfidential && (profile.world.privateInformation.length || profile.world.hiddenSettings.length)) warnings.push('非公開情報と隠れた設定は安全側で除外します。含める場合は機密情報を含む操作として明示確認が必要です。')
  if (neverExportPaths.length) warnings.push(`出力禁止の${neverExportPaths.length}項目は常に除外されます。`)
  return { publicCount: counts.public, internalCount: counts.internal, confidentialCount: counts.confidential, neverExportCount: counts.never_export,
    includedPaths, excludedPaths, confidentialPaths, neverExportPaths, nonPublicSources, hiddenSettingsCount: profile.world.hiddenSettings.length,
    currentContextCount, humanReviewCount: profile.currentContext.humanReviewRequired.length, warnings }
}

export function sanitizeForExport(profile: Profile, audience: ExportAudience, includeConfidential = false): Profile {
  const output = structuredClone(profile); const report = privacySummary(profile, audience, includeConfidential)
  for (const path of report.excludedPaths) removeOwnPointerValue(output, path, { preserveShape: true })
  if (audience === 'web') {
    output.sources = output.sources.filter((source) => source.isPublic); output.world.privateInformation = []; output.world.hiddenSettings = []
    output.currentContext.handoverNotes = []; output.currentContext.operationNotes = []; output.currentContext.updateCandidates = []
  }
  output.fieldMetadata = Object.fromEntries(Object.entries(output.fieldMetadata).filter(([path]) => !report.excludedPaths.includes(path)))
  return output
}

function isAbsoluteLocalLocation(location: string) { return /^(?:[A-Za-z]:[\\/]|[/\\]{1,2})/u.test(location.trim()) }

export function preparePersonaPackProfile(profile: Profile, includeConfidential: boolean): PersonaPackPrepared {
  const purpose = includeConfidential ? 'internal' : 'external'
  const output = sanitizeForExport(profile, 'persona_pack', includeConfidential)
  if (purpose === 'external') {
    output.sources = output.sources.filter((source) => source.isPublic && !isAbsoluteLocalLocation(source.location)).map((source) => ({ ...source, notes: '' }))
    output.fieldMetadata = Object.fromEntries(Object.entries(output.fieldMetadata).filter(([pointer]) => !pointer.startsWith('/sources/')))
    output.currentContext.handoverNotes = []
    output.currentContext.operationNotes = []
    output.world.privateInformation = []
    output.world.hiddenSettings = []
  }
  const includedIds = new Set(output.sources.map((source) => source.sourceId))
  const stats: PersonaPackPrivacyStats = {
    purpose,
    includedSourceCount: output.sources.length,
    publicSourceCount: output.sources.filter((source) => source.isPublic).length,
    nonPublicSourceCount: output.sources.filter((source) => !source.isPublic).length,
    excludedSourceCount: profile.sources.filter((source) => !includedIds.has(source.sourceId)).length,
    localPathSourceCount: output.sources.filter((source) => isAbsoluteLocalLocation(source.location)).length,
    confidentialItemCount: Object.values(output.fieldMetadata).filter((metadata) => metadata.visibility === 'confidential').length,
    neverExportExcludedCount: Object.values(profile.fieldMetadata).filter((metadata) => metadata.visibility === 'never_export').length,
    privateInformationExcludedCount: Math.max(0, profile.world.privateInformation.length - output.world.privateInformation.length)
  }
  return { profile: output, stats }
}
