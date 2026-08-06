import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { migrationTestSchema, type MigrationTest } from '../shared/profile'
import { migrationRunSchema, type MigrationRun } from '../shared/migrationLab'
import { requireWorkspace, safeChild } from './workspace'

const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
async function root(profileId: string) { return safeChild(path.join(await requireWorkspace(), 'profiles'), profileId, 'migration-tests') }
async function atomic(file: string, value: unknown) { const temp = `${file}.${randomUUID()}.tmp`; await writeFile(temp, pretty(value), 'utf8'); await rename(temp, file) }

export async function saveTestSet(profileId: string, tests: MigrationTest[]) {
  const parsed = z.array(migrationTestSchema).parse(tests); const dir = await root(profileId); await mkdir(path.join(dir, 'runs'), { recursive: true }); const file = safeChild(dir, 'test-set.json'); await atomic(file, parsed); return file
}
export async function saveMigrationRun(profileId: string, run: MigrationRun) {
  const parsed = migrationRunSchema.parse(run); const dir = safeChild(await root(profileId), 'runs'); await mkdir(dir, { recursive: true }); const file = safeChild(dir, `${parsed.runId}.json`); await atomic(file, parsed); return parsed
}
export async function listMigrationRuns(profileId: string) {
  const dir = safeChild(await root(profileId), 'runs'); await mkdir(dir, { recursive: true }); const output: Array<{ runId: string; title: string; updatedAt: string; answerCount: number }> = []
  for (const name of await readdir(dir)) if (name.endsWith('.json')) try { const run = migrationRunSchema.parse(JSON.parse(await readFile(safeChild(dir, name), 'utf8'))); output.push({ runId: run.runId, title: run.title, updatedAt: run.updatedAt, answerCount: run.answers.length }) } catch { /* invalid run is diagnosed separately */ }
  return output.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export async function readMigrationRun(profileId: string, runId: string) { return migrationRunSchema.parse(JSON.parse(await readFile(safeChild(await root(profileId), 'runs', `${runId}.json`), 'utf8'))) }
