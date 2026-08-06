import { z } from 'zod'

export const packManifestSchema = z.object({
  packFormatVersion: z.literal('1.0.0'), profileId: z.uuid(), profileName: z.string(), profileVersion: z.string(), schemaVersion: z.string(),
  applicationVersion: z.string(), createdAt: z.string(), sourceService: z.string(), defaultVisibility: z.string(), includedFiles: z.array(z.string()),
  excludedPrivateFields: z.array(z.string()), checksums: z.record(z.string(), z.string()), adapterVersions: z.record(z.string(), z.string()),
  packPurpose: z.enum(['external', 'internal']).optional()
}).passthrough()

export type PackManifest = z.infer<typeof packManifestSchema>
