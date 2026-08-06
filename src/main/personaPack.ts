import { createHash } from 'node:crypto'
import { strFromU8, strToU8, zipSync } from 'fflate'
import { z } from 'zod'
import { profileSchema, type Profile } from '../shared/profile'
import { packManifestSchema, type PackManifest } from '../shared/personaPackSchema'
import { generateAdapterOutput, type AdapterService } from '../shared/adapters'
import { preparePersonaPackProfile, privacySummary, type PersonaPackPrivacyStats } from '../shared/privacy'
import { inspectZipArchive, safeUnzipArchive } from './safeArchive'

export { packManifestSchema, type PackManifest } from '../shared/personaPackSchema'
export interface PackBuildResult { bytes: Uint8Array; manifest: PackManifest; privacyReport: string }
export interface PackInspection { valid: boolean; mismatches: string[]; warnings: string[]; manifest: PackManifest; profile: Profile; privacyReport: string; includesConfidential: boolean }

export const PACK_MANIFEST_FILE = 'manifest.json'
export const PACK_CHECKSUM_EXCEPTIONS = [PACK_MANIFEST_FILE] as const
export const PACK_REQUIRED_INCLUDED_FILES = [
  'profile.json', 'README.md', 'privacy-report.md', 'sources.json', 'tests.json', 'core-profile.md', 'current-context.md',
  'history-summary.json', 'schema/profile.schema.json'
] as const
export const PACK_OPTIONAL_INCLUDED_FILES = ['chatgpt', 'claude', 'gemini', 'generic', 'local_llm'].map((service) => `adapters/${service}/standard.md`)
export const PACK_REQUIRED_FILES = [PACK_MANIFEST_FILE, ...PACK_REQUIRED_INCLUDED_FILES] as const

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const json = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + '\n')

function privacyMarkdown(safeProfile: Profile, stats: PersonaPackPrivacyStats, excludedPaths: string[]) {
  return `# Privacy Report\n\n- Pack用途: ${stats.purpose === 'external' ? '外部移行用' : '社内移行用'}\n- Packに含まれる情報源数: ${stats.includedSourceCount}\n- 公開情報源数: ${stats.publicSourceCount}\n- 非公開情報源数: ${stats.nonPublicSourceCount}\n- 除外された情報源数: ${stats.excludedSourceCount}\n- ローカル絶対パスを含む情報源数: ${stats.localPathSourceCount}\n- confidential項目数: ${stats.confidentialItemCount}\n- never_export除外件数: ${stats.neverExportExcludedCount}\n- privateInformation除外件数: ${stats.privateInformationExcludedCount}\n- Pack内privateInformation件数: ${safeProfile.world.privateInformation.length}\n\n## 除外フィールド\n\n${excludedPaths.map((path) => `- ${path}`).join('\n') || '- なし'}\n\n## 注意事項\n\n${stats.purpose === 'external' ? '- 非公開情報源、ローカル絶対パス、社内専用メモ、機密・出力禁止項目を安全側で除外しています。' : '- 非公開情報源と機密項目を含む社内保管向けPackです。出力禁止項目は含みません。'}\n`
}

export function createPersonaPack(profile: Profile, options: { includeConfidential: boolean; applicationVersion: string; sourceService?: string }): PackBuildResult {
  const excludedPaths = privacySummary(profile, 'persona_pack', options.includeConfidential).excludedPaths
  const prepared = preparePersonaPackProfile(profile, options.includeConfidential)
  const safe = profileSchema.parse(prepared.profile)
  const services: AdapterService[] = ['chatgpt', 'claude', 'gemini', 'generic', 'local_llm']
  const files: Record<string, Uint8Array> = {
    'profile.json': json(safe),
    'core-profile.md': strToU8(generateAdapterOutput(safe, { service: 'generic', preset: 'full', purpose: 'initial_handover', includeConfidential: options.includeConfidential }).text),
    'current-context.md': strToU8(`# Current Context\n\n${safe.currentContext.currentPriorities.map((value) => `- ${value}`).join('\n')}\n`),
    'tests.json': json(safe.migrationTests), 'sources.json': json(safe.sources),
    'privacy-report.md': strToU8(privacyMarkdown(safe, prepared.stats, excludedPaths)),
    'history-summary.json': json(safe.changeLog.map(({ changeLogId, version, changedAt, reason, summary }) => ({ changeLogId, version, changedAt, reason, summary }))),
    'schema/profile.schema.json': json(z.toJSONSchema(profileSchema, { target: 'draft-2020-12' })),
    'README.md': strToU8('# MMC Persona Pack\n\nこのファイルは標準ZIP形式の`.mpp`です。正本候補はprofile.jsonだけです。他のファイルは生成物です。\n')
  }
  for (const service of services) files[`adapters/${service}/standard.md`] = strToU8(generateAdapterOutput(safe, { service, preset: 'standard', purpose: 'initial_handover', includeConfidential: options.includeConfidential }).text)
  const checksums = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, hash(bytes)]))
  const manifest: PackManifest = { packFormatVersion: '1.0.0', profileId: safe.profileId, profileName: safe.identity.displayName || safe.identity.name, profileVersion: safe.meta.profileVersion,
    schemaVersion: safe.schemaVersion, applicationVersion: options.applicationVersion, createdAt: new Date().toISOString(), sourceService: options.sourceService || 'MMC Persona Portable', defaultVisibility: options.includeConfidential ? 'confidential' : 'internal', packPurpose: prepared.stats.purpose,
    includedFiles: Object.keys(files), excludedPrivateFields: excludedPaths,
    checksums, adapterVersions: Object.fromEntries(services.map((service) => [service, '1.0.0'])) }
  files['manifest.json'] = json(manifest)
  const bytes = zipSync(files, { level: 6 }); inspectZipArchive(bytes)
  return { bytes, manifest, privacyReport: strFromU8(files['privacy-report.md']!) }
}

export function inspectPersonaPack(bytes: Uint8Array): PackInspection {
  let files: Record<string, Uint8Array>
  try { files = safeUnzipArchive(bytes) } catch (error) { throw new Error(`Persona Packを安全に展開できません: ${error instanceof Error ? error.message : '壊れたZIPまたは別形式です。'}`) }
  const names = Object.keys(files)
  if (!files[PACK_MANIFEST_FILE] || !files['profile.json']) throw new Error('manifest.jsonまたはprofile.jsonがありません。')
  let manifest: PackManifest; let profile: Profile
  try { manifest = packManifestSchema.parse(JSON.parse(strFromU8(files[PACK_MANIFEST_FILE]))); profile = profileSchema.parse(JSON.parse(strFromU8(files['profile.json']))) } catch (error) { throw new Error(`Persona Packの必須データが不正です: ${error instanceof Error ? error.message : ''}`) }
  const mismatches: string[] = []
  const actualIncluded = names.filter((name) => !PACK_CHECKSUM_EXCEPTIONS.includes(name as typeof PACK_CHECKSUM_EXCEPTIONS[number]))
  const included = manifest.includedFiles; const checksumNames = Object.keys(manifest.checksums)
  const duplicateNames = (values: string[]) => values.filter((name, index) => values.findIndex((candidate) => candidate.toLocaleLowerCase('en-US') === name.toLocaleLowerCase('en-US')) !== index)
  for (const name of duplicateNames(included)) mismatches.push(`${name}（includedFiles内で重複）`)
  for (const name of duplicateNames(checksumNames)) mismatches.push(`${name}（checksums内で大文字小文字重複）`)
  for (const name of PACK_REQUIRED_FILES) if (!names.includes(name)) mismatches.push(`${name}（必須ファイル欠落）`)
  for (const name of PACK_CHECKSUM_EXCEPTIONS) {
    if (included.includes(name)) mismatches.push(`${name}（includedFiles対象外）`)
    if (Object.hasOwn(manifest.checksums, name)) mismatches.push(`${name}（checksum対象外）`)
  }
  for (const name of included) {
    if (!actualIncluded.includes(name)) mismatches.push(`${name}（includedFiles記載だが実ファイルなし）`)
    if (!Object.hasOwn(manifest.checksums, name)) mismatches.push(`${name}（checksumなし）`)
  }
  for (const name of checksumNames) {
    if (!actualIncluded.includes(name)) mismatches.push(`${name}（checksum記載だが実ファイルなし）`)
    if (!included.includes(name)) mismatches.push(`${name}（checksum記載だがincludedFilesなし）`)
  }
  for (const name of actualIncluded) if (!included.includes(name)) mismatches.push(`${name}（manifest未登録）`)
  const allowedFiles = new Set<string>([...PACK_REQUIRED_INCLUDED_FILES, ...PACK_OPTIONAL_INCLUDED_FILES])
  for (const name of actualIncluded) if (!allowedFiles.has(name)) mismatches.push(`${name}（Pack仕様で許可されていないファイル）`)
  for (const [name, expected] of Object.entries(manifest.checksums)) if (files[name] && hash(files[name]) !== expected) mismatches.push(`${name}（checksum不一致）`)
  const warnings: string[] = []; if (manifest.profileId !== profile.profileId) warnings.push('manifestとprofile.jsonのprofileIdが一致しません。'); if (manifest.schemaVersion !== profile.schemaVersion) warnings.push('manifestとprofile.jsonのschemaVersionが一致しません。')
  const report = files['privacy-report.md'] ? strFromU8(files['privacy-report.md']) : 'privacy-report.mdは含まれていません。'
  return { valid: mismatches.length === 0 && warnings.length === 0, mismatches: [...new Set(mismatches)], warnings, manifest, profile, privacyReport: report, includesConfidential: manifest.packPurpose === 'internal' || manifest.defaultVisibility === 'confidential' }
}

export function assertPersonaPackImportable(inspection: PackInspection) {
  if (!inspection.valid) throw new Error(`このPersona Packは整合性検証に失敗したため取り込めません。プロフィールは変更されていません。作成元でPackを再生成してください。${[...inspection.mismatches, ...inspection.warnings].join(' / ')}`)
  return inspection.profile
}
