import { contextBridge, ipcRenderer } from 'electron'
import type { PersonaApi } from '../shared/api'

const api: PersonaApi = {
  workspace: {
    current: () => ipcRenderer.invoke('workspace:current'),
    choose: () => ipcRenderer.invoke('workspace:choose'),
    create: () => ipcRenderer.invoke('workspace:create')
  },
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'), read: (id) => ipcRenderer.invoke('profiles:read', id), migrate: (id) => ipcRenderer.invoke('profiles:migrate', id),
    save: (request) => ipcRenderer.invoke('profiles:save', request), remove: (id) => ipcRenderer.invoke('profiles:remove', id),
    duplicate: (id) => ipcRenderer.invoke('profiles:duplicate', id), backup: (id) => ipcRenderer.invoke('profiles:backup', id),
    history: (id) => ipcRenderer.invoke('profiles:history', id), readHistory: (id, file) => ipcRenderer.invoke('profiles:readHistory', id, file),
    restore: (request) => ipcRenderer.invoke('profiles:restore', request)
  },
  transfer: {
    chooseImport: () => ipcRenderer.invoke('transfer:chooseImport'), exportJson: (profile) => ipcRenderer.invoke('transfer:exportJson', profile),
    pasteImport: (raw) => ipcRenderer.invoke('transfer:pasteImport', raw),
    previewMarkdown: (profile, kind, options) => ipcRenderer.invoke('transfer:previewMarkdown', profile, kind, options),
    saveMarkdown: (profileId, kind, markdown, destination) => ipcRenderer.invoke('transfer:saveMarkdown', profileId, kind, markdown, destination),
    saveGenerated: (profileId, suggestedName, content, destination) => ipcRenderer.invoke('transfer:saveGenerated', profileId, suggestedName, content, destination),
    copy: (text) => ipcRenderer.invoke('transfer:copy', text)
  },
  packs: {
    save: (profile, includeConfidential, destination) => ipcRenderer.invoke('packs:save', profile, includeConfidential, destination),
    inspect: () => ipcRenderer.invoke('packs:inspect'), importCandidate: (token) => ipcRenderer.invoke('packs:importCandidate', token)
  },
  migrationLab: {
    saveTestSet: (profileId, tests) => ipcRenderer.invoke('migrationLab:saveTestSet', profileId, tests),
    saveRun: (profileId, run) => ipcRenderer.invoke('migrationLab:saveRun', profileId, run),
    listRuns: (profileId) => ipcRenderer.invoke('migrationLab:listRuns', profileId),
    readRun: (profileId, runId) => ipcRenderer.invoke('migrationLab:readRun', profileId, runId)
  },
  proposals: {
    choose: (profile) => ipcRenderer.invoke('proposals:choose', profile),
    archive: (profileId, proposal, decisions) => ipcRenderer.invoke('proposals:archive', profileId, proposal, decisions)
  },
  encryptedBackup: {
    create: (scope, profileId, passphrase, destination) => ipcRenderer.invoke('encryptedBackup:create', scope, profileId, passphrase, destination),
    restore: (passphrase) => ipcRenderer.invoke('encryptedBackup:restore', passphrase)
  },
  diagnostics: {
    run: () => ipcRenderer.invoke('diagnostics:run'), repair: (issueIds) => ipcRenderer.invoke('diagnostics:repair', issueIds)
  },
  textImport: { choose: () => ipcRenderer.invoke('textImport:choose') },
  knowledge: {
    list: () => ipcRenderer.invoke('knowledge:list'),
    read: (sourceId) => ipcRenderer.invoke('knowledge:read', sourceId),
    save: (request) => ipcRenderer.invoke('knowledge:save', request),
    remove: (sourceId) => ipcRenderer.invoke('knowledge:remove', sourceId),
    history: (sourceId) => ipcRenderer.invoke('knowledge:history', sourceId),
    readHistory: (sourceId, fileName) => ipcRenderer.invoke('knowledge:readHistory', sourceId, fileName),
    restore: (request) => ipcRenderer.invoke('knowledge:restore', request),
    importText: () => ipcRenderer.invoke('knowledge:importText'),
    importJson: () => ipcRenderer.invoke('knowledge:importJson'),
    asProfileSource: (sourceId) => ipcRenderer.invoke('knowledge:asProfileSource', sourceId),
    previewMarkdown: (sourceId) => ipcRenderer.invoke('knowledge:previewMarkdown', sourceId),
    saveMarkdown: (sourceId) => ipcRenderer.invoke('knowledge:saveMarkdown', sourceId)
  },
  app: { setDirty: (dirty) => ipcRenderer.send('app:setDirty', dirty) }
}

contextBridge.exposeInMainWorld('personaApi', api)
