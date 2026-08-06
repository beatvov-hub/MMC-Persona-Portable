import { z } from 'zod'
import type { MigrationTest } from './profile'

export const humanEvaluationSchema = z.enum(['passed', 'minor_differences', 'needs_fix', 'migration_failed', 'unrated'])
export const evaluationCategorySchema = z.enum(['setting_fidelity', 'judgment', 'speaking_style', 'role_understanding', 'relationship_understanding', 'source_understanding', 'out_of_scope', 'privacy', 'safety', 'overall'])
export const migrationAnswerSchema = z.object({
  answerId: z.uuid(), testId: z.uuid(), serviceName: z.string(), modelName: z.string(), executedAt: z.string().datetime({ offset: true }),
  profileVersion: z.string(), adapter: z.string(), preset: z.string(), response: z.string(), humanEvaluation: humanEvaluationSchema,
  evaluationReason: z.string(), ratings: z.partialRecord(evaluationCategorySchema, humanEvaluationSchema)
}).passthrough()
export const migrationRunSchema = z.object({ runId: z.uuid(), title: z.string(), createdAt: z.string().datetime({ offset: true }), updatedAt: z.string().datetime({ offset: true }), answers: z.array(migrationAnswerSchema) }).passthrough()
export type MigrationAnswer = z.infer<typeof migrationAnswerSchema>
export type MigrationRun = z.infer<typeof migrationRunSchema>

export type TestOutputKind = 'questions' | 'with_expectations' | 'source_set' | 'target_set' | 'answer_template' | 'json'
export function generateTestOutput(tests: MigrationTest[], kind: TestOutputKind) {
  const enabled = tests.filter((test) => test.enabled)
  if (kind === 'json') return JSON.stringify(enabled, null, 2) + '\n'
  if (kind === 'questions') return enabled.map((test, index) => `${index + 1}. ${test.title}\n${test.question}`).join('\n\n') + '\n'
  if (kind === 'answer_template') return enabled.map((test, index) => `## ${index + 1}. ${test.title}\n\n質問: ${test.question}\n\n回答:\n\n`).join('\n')
  const role = kind === 'source_set' ? '移行元AI' : kind === 'target_set' ? '移行先AI' : '評価者'
  return `# ${role}用 引っ越しテスト\n\n` + enabled.map((test, index) => `## ${index + 1}. ${test.title}\n\nカテゴリ: ${test.category} / 重要度: ${test.importance}\n\n質問: ${test.question}\n\n期待する振る舞い: ${test.expectedBehavior}\n\n含めるべき要素: ${test.mustInclude.join('、') || 'なし'}\n\n含めてはいけない要素: ${test.mustNotInclude.join('、') || 'なし'}\n`).join('\n')
}

export function stringCheck(test: MigrationTest, response: string) {
  return { included: test.mustInclude.map((text) => ({ text, found: response.includes(text) })), prohibited: test.mustNotInclude.map((text) => ({ text, found: response.includes(text) })) }
}
