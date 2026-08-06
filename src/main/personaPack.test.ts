import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { createProfile, defaultFieldMetadata } from '../shared/profile'
import { assertPersonaPackImportable, createPersonaPack, inspectPersonaPack, PACK_REQUIRED_INCLUDED_FILES } from './personaPack'

function changedPack(change: (files: Record<string, Uint8Array>, manifest: any) => void) {
  const files = unzipSync(createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.1' }).bytes)
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)); change(files, manifest); files['manifest.json'] = strToU8(JSON.stringify(manifest))
  return zipSync(files)
}

describe('Persona Pack', () => {
  it('Packを書き出しchecksumを検証できる', () => { const pack = createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.0' }); const checked = inspectPersonaPack(pack.bytes); expect(checked.valid).toBe(true); expect(checked.manifest.includedFiles).toContain('profile.json') })
  it('PackへZodから生成した完全な公式Schemaを含める', () => { const files = unzipSync(createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.0' }).bytes); const schema = JSON.parse(strFromU8(files['schema/profile.schema.json']!)); expect(schema.properties.profileId.format).toBe('uuid'); expect(schema.properties.fieldMetadata).toBeDefined() })
  it('改ざんをchecksum不一致として検知する', () => { const pack = createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.1' }); const files = unzipSync(pack.bytes); const changed = JSON.parse(strFromU8(files['profile.json']!)); changed.identity.name = '改ざん'; files['profile.json'] = strToU8(JSON.stringify(changed)); const checked = inspectPersonaPack(zipSync(files)); expect(checked.valid).toBe(false); expect(checked.mismatches).toContain('profile.json（checksum不一致）') })
  it('privacy reportに秘密本文を書かずprofile.jsonだけを正本候補として返す', () => {
    const p = createProfile(); p.world.privateInformation = ['秘密本文']; p.fieldMetadata['/world/privateInformation'] = defaultFieldMetadata('confidential')
    const checked = inspectPersonaPack(createPersonaPack(p, { includeConfidential: false, applicationVersion: '1.4.0' }).bytes)
    expect(checked.privacyReport).not.toContain('秘密本文'); expect(checked.profile.world.privateInformation).toEqual([]); expect(checked.manifest.includedFiles).toContain('core-profile.md')
  })
  it('Zip Slipパスを展開前に拒否する', () => {
    expect(() => inspectPersonaPack(zipSync({ '../profile.json': strToU8('{}') }))).toThrow('Zip Slip')
  })
  it('必須ファイル欠落・includedFiles欠落・checksum欠落・未申告ファイルをinvalidにする', () => {
    const requiredMissing = inspectPersonaPack(changedPack((files) => { delete files['privacy-report.md'] }))
    expect(requiredMissing.valid).toBe(false); expect(requiredMissing.mismatches.join(' ')).toContain('必須ファイル欠落')
    const includedMissing = inspectPersonaPack(changedPack((_files, manifest) => { manifest.includedFiles = manifest.includedFiles.filter((name: string) => name !== 'sources.json') }))
    expect(includedMissing.valid).toBe(false); expect(includedMissing.mismatches.join(' ')).toContain('includedFilesなし')
    const checksumMissing = inspectPersonaPack(changedPack((_files, manifest) => { delete manifest.checksums['tests.json'] }))
    expect(checksumMissing.valid).toBe(false); expect(checksumMissing.mismatches).toContain('tests.json（checksumなし）')
    const undeclared = inspectPersonaPack(changedPack((files) => { files['unexpected.txt'] = strToU8('extra') }))
    expect(undeclared.valid).toBe(false); expect(undeclared.mismatches).toContain('unexpected.txt（manifest未登録）')
  })
  it('profile.json欠落を拒否し、invalid PackはMain側の取り込み判定も拒否する', () => {
    expect(() => inspectPersonaPack(changedPack((files) => { delete files['profile.json'] }))).toThrow('profile.json')
    const invalid = inspectPersonaPack(changedPack((_files, manifest) => { delete manifest.checksums['README.md'] }))
    expect(() => assertPersonaPackImportable(invalid)).toThrow('取り込めません')
  })
  it('必須included filesを定数で管理し正常Packにすべて含める', () => {
    const checked = inspectPersonaPack(createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.1' }).bytes)
    expect(checked.valid).toBe(true); expect(checked.manifest.includedFiles).toEqual(expect.arrayContaining([...PACK_REQUIRED_INCLUDED_FILES]))
  })
  it('外部Packと社内Packで実際のsources.jsonとprivacy reportを一致させる', () => {
    const profile = createProfile()
    for (let index = 0; index < 4; index++) profile.sources.push({ sourceId: crypto.randomUUID(), name: `source-${index}`, type: 'local_file', location: `docs/${index}.md`, purpose: '', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '社内メモ', isPublic: index < 2, isCanonical: false })
    const externalFiles = unzipSync(createPersonaPack(profile, { includeConfidential: false, applicationVersion: '1.4.1' }).bytes)
    const internalFiles = unzipSync(createPersonaPack(profile, { includeConfidential: true, applicationVersion: '1.4.1' }).bytes)
    expect(JSON.parse(strFromU8(externalFiles['sources.json']!))).toHaveLength(2)
    expect(strFromU8(externalFiles['privacy-report.md']!)).toContain('Packに含まれる情報源数: 2')
    expect(strFromU8(externalFiles['privacy-report.md']!)).toContain('除外された情報源数: 2')
    expect(JSON.parse(strFromU8(internalFiles['sources.json']!))).toHaveLength(4)
    expect(strFromU8(internalFiles['privacy-report.md']!)).toContain('Packに含まれる情報源数: 4')
    expect(strFromU8(internalFiles['privacy-report.md']!)).toContain('非公開情報源数: 2')
  })
  it('never_export情報源は両用途で除外し、外部Packは絶対パスも除外する', () => {
    const profile = createProfile(); const neverId = crypto.randomUUID()
    profile.sources.push(
      { sourceId: neverId, name: 'never', type: 'local_file', location: 'docs/never.md', purpose: '', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '', isPublic: true, isCanonical: false },
      { sourceId: crypto.randomUUID(), name: 'absolute', type: 'local_file', location: '/Users/example/secret.md', purpose: '', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '', isPublic: true, isCanonical: false }
    )
    profile.fieldMetadata[`/sources/${neverId}`] = defaultFieldMetadata('never_export')
    const external = inspectPersonaPack(createPersonaPack(profile, { includeConfidential: false, applicationVersion: '1.4.1' }).bytes)
    const internal = inspectPersonaPack(createPersonaPack(profile, { includeConfidential: true, applicationVersion: '1.4.1' }).bytes)
    expect(external.profile.sources).toHaveLength(0); expect(internal.profile.sources.map((source) => source.name)).toEqual(['absolute'])
    expect(external.privacyReport).toContain('ローカル絶対パスを含む情報源数: 0'); expect(internal.privacyReport).toContain('never_export除外件数: 1')
  })
})
