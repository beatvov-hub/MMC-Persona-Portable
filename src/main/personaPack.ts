import { createHash } from 'node:crypto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { profileSchema, type Profile } from '../shared/profile'
import { packManifestSchema, type PackManifest } from '../shared/personaPackSchema'
import { generateAdapterOutput, type AdapterService } from '../shared/adapters'
import { privacySummary, sanitizeForExport } from '../shared/privacy'

export { packManifestSchema, type PackManifest } from '../shared/personaPackSchema'
export interface PackBuildResult { bytes: Uint8Array; manifest: PackManifest; privacyReport: string }
export interface PackInspection { valid: boolean; mismatches: string[]; warnings: string[]; manifest: PackManifest; profile: Profile; privacyReport: string; includesConfidential: boolean }

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const json = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + '\n')

function privacyMarkdown(profile: Profile, includeConfidential: boolean) {
  const report = privacySummary(profile, 'persona_pack', includeConfidential)
  return `# Privacy Report\n\n- 公開項目数: ${report.publicCount}\n- 社内項目数: ${report.internalCount}\n- 機密項目数: ${report.confidentialCount}\n- 出力禁止項目数: ${report.neverExportCount}\n- 除外された項目数: ${report.excludedPaths.length}\n- 含まれる情報源: ${profile.sources.length - report.nonPublicSources.length}\n- 非公開情報源の除外候補: ${report.nonPublicSources.length}\n- 隠れた設定件数: ${report.hiddenSettingsCount}\n\n## 除外フィールド\n\n${report.excludedPaths.map((path) => `- ${path}`).join('\n') || '- なし'}\n\n## 注意事項\n\n${report.warnings.map((warning) => `- ${warning}`).join('\n') || '- なし'}\n`
}

export function createPersonaPack(profile: Profile, options: { includeConfidential: boolean; applicationVersion: string; sourceService?: string }): PackBuildResult {
  const safe = profileSchema.parse(sanitizeForExport(profile, 'persona_pack', options.includeConfidential))
  const services: AdapterService[] = ['chatgpt', 'claude', 'gemini', 'generic', 'local_llm']
  const files: Record<string, Uint8Array> = {
    'profile.json': json(safe),
    'core-profile.md': strToU8(generateAdapterOutput(safe, { service: 'generic', preset: 'full', purpose: 'initial_handover', includeConfidential: options.includeConfidential }).text),
    'current-context.md': strToU8(`# Current Context\n\n${safe.currentContext.currentPriorities.map((value) => `- ${value}`).join('\n')}\n`),
    'tests.json': json(safe.migrationTests), 'sources.json': json(safe.sources),
    'privacy-report.md': strToU8(privacyMarkdown(profile, options.includeConfidential)),
    'history-summary.json': json(safe.changeLog.map(({ changeLogId, version, changedAt, reason, summary }) => ({ changeLogId, version, changedAt, reason, summary }))),
    'schema/profile.schema.json': json(z.toJSONSchema(profileSchema, { target: 'draft-2020-12' })),
    'README.md': strToU8('# MMC Persona Pack\n\nこのファイルは標準ZIP形式の`.mpp`です。正本候補はprofile.jsonだけです。他のファイルは生成物です。\n')
  }
  for (const service of services) files[`adapters/${service}/standard.md`] = strToU8(generateAdapterOutput(safe, { service, preset: 'standard', purpose: 'initial_handover', includeConfidential: options.includeConfidential }).text)
  const checksums = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, hash(bytes)]))
  const manifest: PackManifest = { packFormatVersion: '1.0.0', profileId: safe.profileId, profileName: safe.identity.displayName || safe.identity.name, profileVersion: safe.meta.profileVersion,
    schemaVersion: safe.schemaVersion, applicationVersion: options.applicationVersion, createdAt: new Date().toISOString(), sourceService: options.sourceService || 'MMC Persona Portable', defaultVisibility: options.includeConfidential ? 'confidential' : 'internal',
    includedFiles: Object.keys(files), excludedPrivateFields: privacySummary(profile, 'persona_pack', options.includeConfidential).excludedPaths,
    checksums, adapterVersions: Object.fromEntries(services.map((service) => [service, '1.0.0'])) }
  files['manifest.json'] = json(manifest)
  return { bytes: zipSync(files, { level: 6 }), manifest, privacyReport: strFromU8(files['privacy-report.md']!) }
}

export function inspectPersonaPack(bytes: Uint8Array): PackInspection {
  let files: Record<string, Uint8Array>
  try { files = unzipSync(bytes) } catch { throw new Error('Persona Packを展開できません。壊れたZIPまたは別形式です。') }
  const names = Object.keys(files); if (names.some((name) => name.startsWith('/') || name.includes('..') || name.includes('\\'))) throw new Error('Persona Packに不正なファイルパスが含まれています。')
  if (!files['manifest.json'] || !files['profile.json']) throw new Error('manifest.jsonまたはprofile.jsonがありません。')
  let manifest: PackManifest; let profile: Profile
  try { manifest = packManifestSchema.parse(JSON.parse(strFromU8(files['manifest.json']))); profile = profileSchema.parse(JSON.parse(strFromU8(files['profile.json']))) } catch (error) { throw new Error(`Persona Packの必須データが不正です: ${error instanceof Error ? error.message : ''}`) }
  const mismatches: string[] = []
  for (const [name, expected] of Object.entries(manifest.checksums)) if (!files[name] || hash(files[name]) !== expected) mismatches.push(name)
  for (const name of names) if (name !== 'manifest.json' && !manifest.includedFiles.includes(name)) mismatches.push(`${name}（manifest未登録）`)
  const warnings: string[] = []; if (manifest.profileId !== profile.profileId) warnings.push('manifestとprofile.jsonのprofileIdが一致しません。'); if (manifest.schemaVersion !== profile.schemaVersion) warnings.push('manifestとprofile.jsonのschemaVersionが一致しません。')
  const report = files['privacy-report.md'] ? strFromU8(files['privacy-report.md']) : 'privacy-report.mdは含まれていません。'
  return { valid: mismatches.length === 0 && warnings.length === 0, mismatches: [...new Set(mismatches)], warnings, manifest, profile, privacyReport: report, includesConfidential: manifest.defaultVisibility === 'confidential' }
}
