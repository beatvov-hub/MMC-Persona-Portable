import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { createProfile, defaultFieldMetadata } from '../shared/profile'
import { createPersonaPack, inspectPersonaPack } from './personaPack'

describe('Persona Pack', () => {
  it('Packを書き出しchecksumを検証できる', () => { const pack = createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.0' }); const checked = inspectPersonaPack(pack.bytes); expect(checked.valid).toBe(true); expect(checked.manifest.includedFiles).toContain('profile.json') })
  it('PackへZodから生成した完全な公式Schemaを含める', () => { const files = unzipSync(createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.0' }).bytes); const schema = JSON.parse(strFromU8(files['schema/profile.schema.json']!)); expect(schema.properties.profileId.format).toBe('uuid'); expect(schema.properties.fieldMetadata).toBeDefined() })
  it('改ざんをchecksum不一致として検知する', () => { const pack = createPersonaPack(createProfile(), { includeConfidential: false, applicationVersion: '1.4.0' }); const files = unzipSync(pack.bytes); const changed = JSON.parse(strFromU8(files['profile.json']!)); changed.identity.name = '改ざん'; files['profile.json'] = strToU8(JSON.stringify(changed)); const checked = inspectPersonaPack(zipSync(files)); expect(checked.valid).toBe(false); expect(checked.mismatches).toContain('profile.json') })
  it('privacy reportに秘密本文を書かずprofile.jsonだけを正本候補として返す', () => {
    const p = createProfile(); p.world.privateInformation = ['秘密本文']; p.fieldMetadata['/world/privateInformation'] = defaultFieldMetadata('confidential')
    const checked = inspectPersonaPack(createPersonaPack(p, { includeConfidential: false, applicationVersion: '1.4.0' }).bytes)
    expect(checked.privacyReport).not.toContain('秘密本文'); expect(checked.profile.world.privateInformation).toEqual([]); expect(checked.manifest.includedFiles).toContain('core-profile.md')
  })
})
