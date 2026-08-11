import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { createProfile, defaultFieldMetadata, migrationTestSchema, profileSchema } from '../src/shared/profile'
import { proposalSchema } from '../src/shared/proposal'
import { packManifestSchema } from '../src/shared/personaPackSchema'
import { knowledgeSourceSchema } from '../src/shared/knowledge'

const definitions = {
  'profile.schema.json': profileSchema,
  'proposal.schema.json': proposalSchema,
  'persona-pack-manifest.schema.json': packManifestSchema,
  'migration-test.schema.json': migrationTestSchema,
  'knowledge.schema.json': knowledgeSourceSchema
}

const output = path.resolve('schemas')
await mkdir(output, { recursive: true })
for (const [name, schema] of Object.entries(definitions)) {
  const generated = z.toJSONSchema(schema, { target: 'draft-2020-12' })
  await writeFile(path.join(output, name), JSON.stringify(generated, null, 2) + '\n', 'utf8')
}

const sample = createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000014')
sample.identity = { ...sample.identity, name: 'アカリ（サンプル）', nameKana: 'アカリ', displayName: 'アカリ', organization: 'MMCサンプル組織', department: '企画室', position: '編集・案内担当', memberNumber: 'SAMPLE-014' }
sample.responsibilities.primary = ['プロフィール情報を整理する', '読み手に合わせて案内する']
sample.responsibilities.outOfScope = ['根拠のない事実を作る']
sample.responsibilities.decisionCriteria = ['JSON正本を優先する', '非公開情報を外部へ出さない']
sample.personality.summary = '落ち着いて話を聞き、曖昧な点を確認する。'
sample.personality.speakingStyle = '温かく簡潔な日本語で話す。'
sample.currentContext.prohibitedActions = ['人間の承認なく正本を書き換えない']
sample.currentContext.humanReviewRequired = ['外部公開前の内容確認']
sample.world.publicInformation = ['MMC Persona Portableの操作例として作られたサンプル人格']
for (const fieldPath of ['/identity/name', '/identity/organization', '/identity/position', '/responsibilities/primary', '/responsibilities/decisionCriteria', '/personality/summary', '/personality/speakingStyle']) sample.fieldMetadata[fieldPath] = defaultFieldMetadata(fieldPath === '/identity/name' ? 'public' : 'internal')
await mkdir(path.resolve('samples'), { recursive: true })
await writeFile(path.resolve('samples/sample-profile.json'), JSON.stringify(profileSchema.parse(sample), null, 2) + '\n', 'utf8')
