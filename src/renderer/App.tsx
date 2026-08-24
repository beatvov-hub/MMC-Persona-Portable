import { useEffect, useMemo, useState } from 'react'
import { createProfile, defaultFieldMetadata, missingRequired, profileTypeLabels, requiredFields, statusLabels, visibilityLabels, type FieldMetadataEntry, type HistoryEntry, type MarkdownKind, type Profile, type ProfileSource, type ProfileSummary, type Relationship } from '../shared/profile'
import { Dialog, Field, ListEditor, Notice, SelectField, StableListEditor, TextField } from './components'
import { defaultPromptTemplates, type PromptTemplate } from './promptTemplates'
import type { MigrationPreview } from '../shared/migration'
import { restoreSelectedFields, structuredDiff, type DiffEntry } from '../shared/diff'
import { generateAdapterOutput, type AdapterService, type ContentPreset, type OutputPurpose } from '../shared/adapters'
import { preparePersonaPackProfile, privacySummary } from '../shared/privacy'
import { generateTestOutput, stringCheck, type MigrationAnswer, type MigrationRun, type TestOutputKind } from '../shared/migrationLab'
import { migrationTestCategorySchema, type MigrationTest } from '../shared/profile'
import { applyProposalDecisions, type ProposalDecision, type ProposalReview } from '../shared/proposal'
import { runHealthCheck, type HealthLevel } from '../shared/health'
import { requestWorkspaceSwitch } from './workspaceSwitch'
import { createEmptyKnowledgeSource, knowledgeContentTypeSchema, knowledgeMarkdown, knowledgeStatusSchema, knowledgeVisibilitySchema, type KnowledgeContentType, type KnowledgeSource, type KnowledgeSummary } from '../shared/knowledge'

const tabs = ['基本情報', '仕事', '人格', '関係性', '世界観', '情報源', '運用', '更新履歴'] as const
type Tab = typeof tabs[number]
type View = 'profiles' | 'templates' | 'settings' | 'textImport' | 'knowledge'
type ProfileTool = 'profile' | 'diff' | 'pack' | 'adapters' | 'tests' | 'proposals' | 'health'
const profileToolLabels: Record<ProfileTool, string> = { profile: 'プロフィール', diff: '差分・復元', pack: 'Persona Pack', adapters: '出力アダプター', tests: '引っ越しテスト', proposals: '提案箱', health: 'プロフィール健診' }

const sourceTypes = { local_file: 'ローカルファイル', website: 'Webサイト', google_drive: 'Google Drive', github: 'GitHub', internal_document: '社内資料', conversation_log: '会話ログ', database: 'データベース', other: 'その他' }
const kindLabels: Record<MarkdownKind, string> = { full: '完全版プロフィール', ai: 'AI読込用', web: 'Web掲載用' }
const knowledgeTypeLabels: Record<KnowledgeContentType, string> = { company_profile: '会社・プロジェクト概要', timeline: '沿革・履歴', periodic_context: '期間情報', document: '文書・ルール' }

function formatDate(value: string) { try { return new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) } catch { return value } }

type KnowledgePreviewBlock = { id: string; title: string; body: string; meta?: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function listText(value: unknown): string {
  return Array.isArray(value) ? value.map((item) => plainText(item)).filter(Boolean).map((item) => `- ${item}`).join('\n') : ''
}

function blockBodyFromSection(section: Record<string, unknown>) {
  const body = plainText(section.body)
  if (body) return body
  const items = listText(section.items)
  if (items) return items
  return JSON.stringify(section, null, 2)
}

function draftKnowledgeSource(source: KnowledgeSource, contentJson: string): { source: KnowledgeSource; jsonError: boolean } {
  const next = structuredClone(source)
  if (next.meta.contentType !== 'document') {
    try { next.content = JSON.parse(contentJson) } catch { return { source: next, jsonError: true } }
  }
  return { source: next, jsonError: false }
}

function knowledgePreviewBlocks(source: KnowledgeSource, contentJson: string): KnowledgePreviewBlock[] {
  const draft = draftKnowledgeSource(source, contentJson)
  if (draft.jsonError) return [{ id: 'json-error', title: 'content JSONを確認してください', body: 'JSONを解析できないため、保存前プレビューを更新できません。' }]
  const content = draft.source.content
  if (isRecord(content) && Array.isArray(content.sections)) {
    return content.sections.filter(isRecord).map((section, index) => ({
      id: plainText(section.sectionId) || `section-${index}`,
      title: plainText(section.title) || `セクション ${index + 1}`,
      body: blockBodyFromSection(section),
      meta: Array.isArray(section.tags) ? section.tags.map((tag) => plainText(tag)).filter(Boolean).join(', ') : ''
    }))
  }
  if (isRecord(content) && Array.isArray(content.events)) {
    return content.events.filter(isRecord).map((event, index) => ({
      id: plainText(event.eventId) || `event-${index}`,
      title: plainText(event.title) || `イベント ${index + 1}`,
      body: [plainText(event.summary), listText(event.details)].filter(Boolean).join('\n\n'),
      meta: [plainText(event.date), Array.isArray(event.tags) ? event.tags.map((tag) => plainText(tag)).filter(Boolean).join(', ') : ''].filter(Boolean).join(' / ')
    }))
  }
  if (!isRecord(content)) return []
  const basicInfo = isRecord(content.basicInfo) ? content.basicInfo : {}
  const business = isRecord(content.business) ? content.business : {}
  const philosophy = isRecord(content.philosophy) ? content.philosophy : {}
  const culture = isRecord(content.culture) ? content.culture : {}
  return [
    { id: 'basicInfo', title: '基本情報', body: [plainText(basicInfo.name), plainText(basicInfo.summary)].filter(Boolean).join('\n') },
    { id: 'business', title: '事業', body: [plainText(business.description), plainText(business.positioning)].filter(Boolean).join('\n\n') },
    { id: 'philosophy', title: '理念', body: [listText(philosophy.managementPhilosophy), plainText(philosophy.corporatePhilosophy), plainText(philosophy.vision), listText(philosophy.mission), plainText(philosophy.motto), plainText(philosophy.slogan)].filter(Boolean).join('\n\n') },
    { id: 'principles', title: '原則', body: listText(content.principles) },
    { id: 'culture', title: '文化', body: [plainText(culture.companyCulture), listText(culture.commonRules), listText(culture.benefits), plainText(culture.hiringPolicy)].filter(Boolean).join('\n\n') },
    { id: 'notes', title: 'メモ', body: listText(content.notes) }
  ].filter((block) => block.body.trim())
}

export function App() {
  const [workspace, setWorkspace] = useState<string | null | undefined>(undefined)
  const [summaries, setSummaries] = useState<ProfileSummary[]>([])
  const [profile, setProfile] = useState<Profile | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<Tab>('基本情報')
  const [view, setView] = useState<View>('profiles')
  const [dirty, setDirty] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [message, setMessage] = useState<{ kind: 'error' | 'success' | 'warning' | 'info'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveDialog, setSaveDialog] = useState(false)
  const [changeSummary, setChangeSummary] = useState('')
  const [approvedBy, setApprovedBy] = useState('')
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [historyJson, setHistoryJson] = useState('')
  const [importCandidate, setImportCandidate] = useState<{ profile: Profile; duplicate: boolean; warnings: string[] } | null>(null)
  const [exportDialog, setExportDialog] = useState<{ kind: MarkdownKind; markdown: string } | null>(null)
  const [includeCareer, setIncludeCareer] = useState(false)
  const [includePrivate, setIncludePrivate] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [readOnly, setReadOnly] = useState(false)
  const [migrationCandidate, setMigrationCandidate] = useState<MigrationPreview | null>(null)
  const [profileTool, setProfileTool] = useState<ProfileTool>('profile')
  const [wizardOpen, setWizardOpen] = useState(false)

  const missing = useMemo(() => profile ? missingRequired(profile) : [], [profile])
  const filtered = useMemo(() => summaries.filter((item) => {
    const q = search.toLocaleLowerCase(); const matches = [item.name, item.organization, item.position, item.memberNumber].some((v) => v.toLocaleLowerCase().includes(q))
    return matches && (statusFilter === 'all' || item.status === statusFilter)
  }), [summaries, search, statusFilter])

  useEffect(() => { void window.personaApi.workspace.current().then((value) => { setWorkspace(value); if (value) void refreshList() }) }, [])
  useEffect(() => { window.personaApi.app.setDirty(dirty) }, [dirty])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault() }
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  async function refreshList(select?: string) {
    const response = await window.personaApi.profiles.list()
    if (!response.ok) return notify('error', response.error || '一覧を読み込めませんでした。')
    setSummaries(response.data || [])
    if (select) await openProfile(select, true)
  }

  function notify(kind: 'error' | 'success' | 'warning' | 'info', text: string) { setMessage({ kind, text }); window.setTimeout(() => setMessage((old) => old?.text === text ? null : old), 6000) }

  function canLeave() { return !dirty || window.confirm('保存されていない変更があります。保存せずに移動しますか？') }

  async function selectWorkspace(mode: 'choose' | 'create') {
    const response = await requestWorkspaceSwitch(canLeave, () => window.personaApi.workspace[mode]())
    if (!response) return
    if (!response.ok || !response.data) return notify('warning', response.error || '選択をキャンセルしました。')
    setWorkspace(response.data); setProfile(null); setSelectedId(null); setDirty(false); setView('profiles'); await refreshList()
  }

  async function openProfile(id: string, force = false) {
    if (!force && !canLeave()) return
    const response = await window.personaApi.profiles.read(id)
    if (!response.ok || !response.data) return notify('error', response.error || 'プロフィールを読み込めませんでした。')
    if (response.data.requiresMigration) { setMigrationCandidate(response.data); setSelectedId(id); return }
    setProfile(response.data.profile); setSelectedId(id); setDirty(false); setReadOnly(false); setProfileTool('profile'); setActiveTab('基本情報'); setHistoryJson(''); setView('profiles')
  }

  function newProfile() {
    if (!canLeave()) return
    setWizardOpen(true)
  }

  function completeWizard(next: Profile) { setProfile(next); setSelectedId(next.profileId); setReadOnly(false); setProfileTool('profile'); setDirty(true); setActiveTab('基本情報'); setView('profiles'); setWizardOpen(false) }

  function change(path: (string | number)[], value: unknown) {
    if (readOnly) return
    setProfile((old) => {
      if (!old) return old
      const next: any = structuredClone(old); let target: any = next
      path.slice(0, -1).forEach((key) => { target = target[key] }); target[path[path.length - 1]!] = value
      return next
    }); setDirty(true)
  }

  async function confirmMigration() {
    if (!migrationCandidate || !selectedId) return
    const response = await window.personaApi.profiles.migrate(selectedId)
    if (!response.ok || !response.data) return notify('error', response.error || 'マイグレーションに失敗しました。元データは変更されていません。')
    setProfile(response.data.profile); setMigrationCandidate(null); setReadOnly(false); setDirty(false); setActiveTab('基本情報'); notify('success', '元JSONをmigrationsへバックアップし、Schema 1.4.0へ移行しました。'); await refreshList()
  }

  function openMigrationReadOnly() {
    if (!migrationCandidate) return
    setProfile(migrationCandidate.profile); setReadOnly(true); setDirty(false); setActiveTab('基本情報'); setView('profiles'); setMigrationCandidate(null)
  }

  async function persist(allowSameVersion = false) {
    if (!profile) return
    setSaving(true)
    const response = await window.personaApi.profiles.save({ profile, expectedUpdatedAt: summaries.find((s) => s.profileId === profile.profileId)?.updatedAt,
      allowSameVersion, changeSummary, changedSections: [activeTab], approvedBy })
    setSaving(false)
    if (!response.ok) {
      if (response.error === 'VERSION_DUPLICATE' && window.confirm('同じVersionで上書きしようとしています。保存前の版は履歴に残りますが、識別しにくくなります。このまま保存しますか？')) return persist(true)
      return notify('error', response.error || '保存できませんでした。保存済みデータは変更されていません。')
    }
    setProfile(response.data!); setSelectedId(response.data!.profileId); setDirty(false); setSaveDialog(false); setChangeSummary(''); setApprovedBy(''); notify('success', 'プロフィールをJSONへ保存し、変更前の版を履歴へ退避しました。'); await refreshList()
  }

  async function chooseImport() {
    if (!canLeave()) return
    const response = await window.personaApi.transfer.chooseImport()
    if (!response.ok || !response.data) return notify('error', response.error || 'インポートできませんでした。')
    setImportCandidate(response.data)
  }

  async function pasteImport(raw: string) {
    if (!canLeave()) return false
    if (!raw.trim()) { notify('warning', 'AI社員が返したJSONを貼り付けてください。'); return false }
    const response = await window.personaApi.transfer.pasteImport(raw)
    if (!response.ok || !response.data) { notify('error', response.error || '貼り付けたJSONを読み込めませんでした。'); return false }
    setImportCandidate(response.data)
    return true
  }

  function acceptImport(mode: 'new' | 'update') {
    if (!importCandidate) return
    const imported = structuredClone(importCandidate.profile)
    if (mode === 'new') { imported.profileId = crypto.randomUUID(); imported.meta.status = 'draft'; imported.meta.updateReason = 'JSONから新規インポート'; imported.changeLog = [] }
    setProfile(imported); setSelectedId(imported.profileId); setDirty(true); setView('profiles'); setImportCandidate(null); setActiveTab('基本情報')
    notify('info', '内容を編集画面へ読み込みました。確認後に「保存」を押すまで正本は変更されません。')
  }

  async function duplicate() {
    if (!profile || dirty && !canLeave()) return
    const response = await window.personaApi.profiles.duplicate(profile.profileId)
    if (!response.ok || !response.data) return notify('error', response.error || '複製できませんでした。')
    notify('success', '下書きとして複製しました。'); await refreshList(response.data.profileId)
  }

  async function remove() {
    if (!profile || !window.confirm(`「${profile.identity.displayName || profile.identity.name || '名称未設定'}」を削除しますか？\nプロフィール本体・履歴・出力が削除され、元に戻せません。`)) return
    const response = await window.personaApi.profiles.remove(profile.profileId)
    if (!response.ok) return notify('error', response.error || '削除できませんでした。')
    setProfile(null); setSelectedId(null); setDirty(false); notify('success', 'プロフィールを削除しました。'); await refreshList()
  }

  async function backup() {
    if (!profile) return
    const response = await window.personaApi.profiles.backup(profile.profileId)
    notify(response.ok ? 'success' : 'error', response.ok ? `バックアップを作成しました: ${response.data}` : response.error || 'バックアップに失敗しました。正本は変更されていません。')
  }

  async function loadHistory() {
    if (!profile) return
    const response = await window.personaApi.profiles.history(profile.profileId)
    if (response.ok) setHistory(response.data || []); else notify('error', response.error || '履歴を取得できませんでした。')
  }

  async function showHistory(file: string) {
    if (!profile) return
    const response = await window.personaApi.profiles.readHistory(profile.profileId, file)
    if (response.ok && response.data) setHistoryJson(JSON.stringify(response.data, null, 2)); else notify('error', response.error || '過去版を開けませんでした。')
  }

  async function previewMarkdown(kind: MarkdownKind) {
    if (!profile) return
    if (missing.length && !window.confirm(`必須項目が${missing.length}件未入力です。\n${missing.map((m) => `・${m.label}（${m.tab}）`).join('\n')}\n\nこのままプレビューしますか？`)) return
    if (includePrivate && kind !== 'web' && !window.confirm('この出力には内部情報・機密指定項目が含まれる可能性があります。画面表示後のコピー・保存先を確認しましたか？')) return
    const response = await window.personaApi.transfer.previewMarkdown(profile, kind, { includeCareer, includePrivate })
    if (response.ok && response.data !== undefined) setExportDialog({ kind, markdown: response.data }); else notify('error', response.error || 'Markdownを生成できませんでした。')
  }

  async function exportJson() {
    if (!profile) return
    const report = privacySummary(profile, 'json', false)
    if (!window.confirm(`JSONエクスポート前の確認\n\n公開 ${report.publicCount} / 社内 ${report.internalCount} / 機密 ${report.confidentialCount} / 出力禁止 ${report.neverExportCount}\n除外予定 ${report.excludedPaths.length}項目\n\n出力禁止項目と機密指定項目は除外されます。続けますか？`)) return
    const response = await window.personaApi.transfer.exportJson(profile)
    notify(response.ok ? 'success' : 'error', response.ok ? `JSONを書き出しました: ${response.data}` : response.error || '書き出しに失敗しました。')
  }

  if (workspace === undefined) return <div className="splash"><div className="brand-mark">M</div><p>ワークスペースを確認しています…</p></div>
  if (!workspace) return <WorkspaceWelcome onSelect={selectWorkspace} />

  return <div className={`app-shell ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
    <aside className="sidebar">
      <header className="brand"><div className="brand-mark small">M</div><div><strong>MMC Persona</strong><span>Portable</span></div></header>
      <button className="primary full" onClick={newProfile}>＋ 新規プロフィール</button>
      <button className="secondary full" onClick={() => void chooseImport()}>JSONをインポート</button>
      <button className="secondary full" onClick={() => { if (canLeave()) setView('textImport') }}>Markdown / テキスト取込</button>
      <button className="secondary full" onClick={() => { if (canLeave()) setView('knowledge') }}>情報源ライブラリ</button>
      <div className="search"><input placeholder="名前・所属・番号で検索" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <select className="filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">すべての状態</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <nav className="profile-list" aria-label="プロフィール一覧">
        {filtered.map((item) => <button key={item.profileId} className={selectedId === item.profileId && view === 'profiles' ? 'selected' : ''} onClick={() => void openProfile(item.profileId)}>
          <div><strong>{item.name}</strong><span className={`status-dot ${item.status}`}>{statusLabels[item.status]}</span></div>
          <small>{item.organization || '所属未設定'} · {item.position || '役職未設定'}</small>
          <small>v{item.profileVersion} · {item.missingCount ? `未入力 ${item.missingCount}` : '必須項目 完了'}</small>
          <small className="reason">{item.updateReason}</small>
        </button>)}
        {!filtered.length && <p className="empty-list">該当するプロフィールはありません</p>}
      </nav>
      <footer><button className={view === 'templates' ? 'active' : ''} onClick={() => { if (canLeave()) setView('templates') }}>テンプレプロンプト</button><button className={view === 'settings' ? 'active' : ''} onClick={() => { if (canLeave()) setView('settings') }}>設定</button></footer>
    </aside>
    <main>
      <button className="sidebar-toggle" onClick={() => setSidebarOpen((v) => !v)} aria-label="サイドバー切替">☰</button>
      {message && <div className="toast"><Notice kind={message.kind}>{message.text}</Notice></div>}
      {view === 'templates' ? <PromptTemplates notify={notify} /> : view === 'settings' ? <Settings workspace={workspace} profileId={profile?.profileId} onSelect={selectWorkspace} notify={notify} /> : view === 'textImport' ? <TextImport onJsonImport={chooseImport} onJsonPaste={pasteImport} onProposal={() => { if (profile) { setView('profiles'); setProfileTool('proposals') } else notify('warning', 'proposal.jsonの審査には、先に対象プロフィールを開いてください。') }} notify={notify} /> : view === 'knowledge' ? <KnowledgeLibrary profile={profile} onAttach={(source) => { if (!profile) return notify('warning', '先に参照先のプロフィールを開いてください。'); if (profile.sources.some((item) => item.location === source.location)) return notify('info', 'このKnowledge Sourceはすでにプロフィールへ追加されています。'); setProfile({ ...profile, sources: [...profile.sources, source] }); setDirty(true); notify('success', 'プロフィールの情報源へKnowledge参照を追加しました。保存するとprofile.jsonへ反映されます。') }} notify={notify} /> : profile ?
        <ProfileWorkspace profile={profile} profiles={summaries} missing={missing} dirty={dirty} tool={profileTool} setTool={setProfileTool} activeTab={activeTab} setTab={(tab) => { setActiveTab(tab); if (tab === '更新履歴') void loadHistory() }} change={change}
          history={history} historyJson={historyJson} showHistory={showHistory} onSave={() => setSaveDialog(true)} saving={saving} readOnly={readOnly} onDuplicate={duplicate} onRemove={remove} onBackup={backup}
          onJson={() => void exportJson()}
          onMarkdown={previewMarkdown} includeCareer={includeCareer} includePrivate={includePrivate} setIncludeCareer={setIncludeCareer} setIncludePrivate={setIncludePrivate}
          applyDraft={(next) => { setProfile(next); setDirty(true); setProfileTool('profile'); notify('info', '選択項目を未保存の編集状態へ反映しました。内容を確認して通常の保存操作を行ってください。') }}
          replaceSaved={(next) => { setProfile(next); setDirty(false); void refreshList(); notify('success', '過去版を新しいVersionとして復元し、復元前の現在版を履歴へ退避しました。') }} notify={notify} />
        : <EmptyState onNew={newProfile} onImport={chooseImport} />}
    </main>

    {saveDialog && profile && <Dialog title="プロフィールを保存" onClose={() => setSaveDialog(false)}><div className="dialog-body"><p>保存前の正本は履歴フォルダへ退避されます。</p>
      <TextField label="新しいVersion" value={profile.meta.profileVersion} onChange={(v) => change(['meta', 'profileVersion'], v)} hint="Semantic Versioning（例: 1.1.0）" />
      <TextField label="更新理由" value={profile.meta.updateReason} onChange={(v) => change(['meta', 'updateReason'], v)} />
      <TextField label="変更概要" value={changeSummary} onChange={setChangeSummary} multiline wide hint="変更内容を後から追えるように記録します。" />
      <TextField label="承認者" value={approvedBy} onChange={setApprovedBy} hint="提案採用や復元時の最終承認者" />
      <div className="dialog-actions"><button className="secondary" onClick={() => setSaveDialog(false)}>キャンセル</button><button className="primary" disabled={saving} onClick={() => void persist()}>{saving ? '保存中…' : 'JSONへ保存'}</button></div></div></Dialog>}

    {importCandidate && <Dialog title="JSONインポートの確認" onClose={() => setImportCandidate(null)} wide><div className="dialog-body">
      <Notice kind={importCandidate.duplicate ? 'warning' : 'info'}>{importCandidate.duplicate ? '同じprofileIdのプロフィールが存在します。新規として取り込むか、既存内容の更新候補として開いてください。' : '検証に成功しました。まだワークスペースへは保存されていません。'}</Notice>
      {importCandidate.warnings.map((w) => <Notice key={w} kind="warning">{w}</Notice>)}
      <dl className="summary-dl"><div><dt>名前</dt><dd>{importCandidate.profile.identity.name || '未設定'}</dd></div><div><dt>profileId</dt><dd>{importCandidate.profile.profileId}</dd></div><div><dt>Version</dt><dd>{importCandidate.profile.meta.profileVersion}</dd></div></dl>
      <div className="dialog-actions"><button className="secondary" onClick={() => setImportCandidate(null)}>キャンセル</button>{importCandidate.duplicate && <button className="secondary" onClick={() => acceptImport('update')}>既存更新として開く</button>}<button className="primary" onClick={() => acceptImport('new')}>新規として開く</button></div>
    </div></Dialog>}
    {wizardOpen && <ProfileWizard onCancel={() => setWizardOpen(false)} onComplete={completeWizard} />}
    {migrationCandidate && <Dialog title="Schemaマイグレーション" onClose={() => setMigrationCandidate(null)}><div className="dialog-body"><Notice kind="warning">このプロフィールはSchema {migrationCandidate.sourceVersion}です。現在のアプリはSchema 1.4.0を使用しています。</Notice><div><strong>適用予定</strong><ul>{migrationCandidate.appliedMigrations.map((item) => <li key={item}>{item}</li>)}</ul></div>{migrationCandidate.warnings.length > 0 && <Notice kind="warning">{migrationCandidate.warnings.join('\n')}</Notice>}<p>変換前の元データは <code>migrations/</code> へバックアップされます。失敗時は正本を変更しません。</p><div className="dialog-actions"><button className="secondary" onClick={() => setMigrationCandidate(null)}>キャンセル</button><button className="secondary" onClick={openMigrationReadOnly}>読み取り専用で開く</button><button className="primary" onClick={() => void confirmMigration()}>バックアップして変換</button></div></div></Dialog>}

    {exportDialog && profile && <Dialog title={`${kindLabels[exportDialog.kind]}プレビュー`} onClose={() => setExportDialog(null)} wide><div className="dialog-body"><PrivacyPreview profile={profile} audience={exportDialog.kind === 'web' ? 'web' : 'external_ai'} includeConfidential={includePrivate} /><textarea className="markdown-preview" value={exportDialog.markdown} readOnly />
      <div className="dialog-actions wrap"><button className="secondary" onClick={() => void window.personaApi.transfer.copy(exportDialog.markdown).then((r) => notify(r.ok ? 'success' : 'error', r.ok ? 'クリップボードへコピーしました。' : r.error || 'コピーできませんでした。'))}>コピー</button>
        <button className="secondary" onClick={() => void window.personaApi.transfer.saveMarkdown(profile.profileId, exportDialog.kind, exportDialog.markdown, 'dialog').then((r) => notify(r.ok ? 'success' : 'error', r.ok ? `保存しました: ${r.data}` : r.error || '保存できませんでした。'))}>名前を付けて保存</button>
        <button className="primary" onClick={() => void window.personaApi.transfer.saveMarkdown(profile.profileId, exportDialog.kind, exportDialog.markdown, 'workspace').then((r) => notify(r.ok ? 'success' : 'error', r.ok ? `exportsへ出力しました: ${r.data}` : r.error || '出力できませんでした。'))}>exportsへ出力</button></div>
    </div></Dialog>}
  </div>
}

function WorkspaceWelcome({ onSelect }: { onSelect: (mode: 'choose' | 'create') => void }) {
  return <div className="welcome"><div className="welcome-card"><div className="brand-mark">M</div><p className="eyebrow">MMC PERSONA PORTABLE</p><h1>人格を、サービスの外に。</h1><p>AI社員・AI人格のプロフィールを、通常のJSONファイルとして安全に育てるローカル台帳です。</p><div className="welcome-actions"><button className="primary" onClick={() => onSelect('create')}>新しいワークスペースを作成</button><button className="secondary" onClick={() => onSelect('choose')}>既存ワークスペースを選択</button></div><small>外部APIへの通信は行いません。選択したフォルダ以外を変更しません。</small></div></div>
}

function ProfileWizard({ onCancel, onComplete }: { onCancel: () => void; onComplete: (profile: Profile) => void }) {
  const [step, setStep] = useState(0); const [draft, setDraft] = useState(createProfile); const [visibility, setVisibility] = useState<FieldMetadataEntry['visibility']>('internal')
  const presets = [
    ['blank', '空のプロフィール', '必要項目だけ入力します。'], ['ai_employee', 'AI社員', '組織内の担当者として開始します。'], ['secretary', '個人秘書', '予定・情報整理の補佐役です。'], ['editor', '編集者', '文章の編集・品質確認を担当します。'], ['technical', '技術担当', '実装・技術判断を支援します。'], ['researcher', '調査担当', '調査と情報源整理を担当します。'], ['character', 'キャラクター', '世界観と話し方を重視します。'], ['partner', '社外協力者', '担当範囲を限定した協力者です。'], ['sample', 'サンプルから作成', '入力済みの例を編集して始めます。']
  ] as const
  function selectPreset(key: string) {
    const p = createProfile()
    if (key === 'ai_employee') { p.meta.profileType = 'ai_employee'; p.identity.position = 'AI担当者' }
    if (key === 'secretary') { p.meta.profileType = 'assistant'; p.identity.position = '個人秘書'; p.responsibilities.primary = ['情報整理', '予定と確認事項の支援'] }
    if (key === 'editor') { p.meta.profileType = 'ai_employee'; p.identity.position = '編集者'; p.responsibilities.primary = ['文章編集', '表現と構成の品質確認'] }
    if (key === 'technical') { p.meta.profileType = 'ai_agent'; p.identity.position = '技術担当'; p.responsibilities.primary = ['技術調査', '実装方針の整理'] }
    if (key === 'researcher') { p.meta.profileType = 'ai_agent'; p.identity.position = '調査担当'; p.responsibilities.primary = ['情報源を明示した調査'] }
    if (key === 'character') p.meta.profileType = 'character'
    if (key === 'partner') { p.meta.profileType = 'external_partner'; p.identity.position = '社外協力者' }
    if (key === 'sample') { p.meta.profileType = 'ai_employee'; p.identity.name = 'アカリ（サンプル）'; p.identity.organization = 'MMCサンプル組織'; p.identity.position = '編集・案内担当'; p.responsibilities.primary = ['プロフィール情報を整理する', '読み手に合わせて案内する']; p.personality.summary = '落ち着いて話を聞き、曖昧な点を確認する。'; p.personality.speakingStyle = '温かく簡潔な日本語で話す。'; p.responsibilities.decisionCriteria = ['正本の情報を優先する', '非公開情報を外へ出さない']; p.currentContext.prohibitedActions = ['根拠なくプロフィールを書き換えない']; p.currentContext.humanReviewRequired = ['外部公開前の内容確認'] }
    setDraft(p); setStep(1)
  }
  function update(section: keyof Profile, key: string, value: unknown) { setDraft((old) => ({ ...old, [section]: { ...(old[section] as object), [key]: value } })) }
  function finish() {
    if (!/^\d+\.\d+\.\d+/.test(draft.meta.profileVersion)) return window.alert('初期VersionをSemantic Versioning形式で入力してください。')
    const paths = ['/identity/name', '/identity/organization', '/identity/position', '/responsibilities/primary', '/personality/summary', '/personality/speakingStyle', '/responsibilities/decisionCriteria']
    const next = structuredClone(draft); for (const path of paths) next.fieldMetadata[path] = { ...defaultFieldMetadata(visibility), sourceType: 'manual' }; onComplete(next)
  }
  const steps = ['作成方法', '名前・種別', '所属・役割', '担当業務', '性格', '話し方', '判断基準', '公開範囲', '初期Version']
  return <Dialog title="新規プロフィール作成ウィザード" onClose={onCancel} wide><div className="wizard-progress">{steps.map((label, index) => <span className={index === step ? 'active' : index < step ? 'done' : ''} key={label}>{index + 1}<small>{label}</small></span>)}</div><div className="dialog-body wizard-body">
    {step === 0 && <div className="preset-grid">{presets.map(([key, label, description]) => <button key={key} onClick={() => selectPreset(key)}><strong>{label}</strong><small>{description}</small></button>)}</div>}
    {step === 1 && <div className="form-grid"><TextField label="名前 *" value={draft.identity.name} onChange={(value) => update('identity', 'name', value)} /><SelectField label="種別 *" value={draft.meta.profileType} options={profileTypeLabels} onChange={(value) => update('meta', 'profileType', value)} /></div>}
    {step === 2 && <div className="form-grid"><TextField label="所属または管理主体 *" value={draft.identity.organization} onChange={(value) => update('identity', 'organization', value)} /><TextField label="役割・役職 *" value={draft.identity.position} onChange={(value) => update('identity', 'position', value)} /></div>}
    {step === 3 && <TextField label="主な担当業務（1行1件）" value={draft.responsibilities.primary.join('\n')} onChange={(value) => update('responsibilities', 'primary', value.split('\n').filter(Boolean))} multiline wide />}
    {step === 4 && <TextField label="性格 *" value={draft.personality.summary} onChange={(value) => update('personality', 'summary', value)} multiline wide />}
    {step === 5 && <TextField label="話し方 *" value={draft.personality.speakingStyle} onChange={(value) => update('personality', 'speakingStyle', value)} multiline wide />}
    {step === 6 && <TextField label="判断基準（1行1件）" value={draft.responsibilities.decisionCriteria.join('\n')} onChange={(value) => update('responsibilities', 'decisionCriteria', value.split('\n').filter(Boolean))} multiline wide />}
    {step === 7 && <SelectField label="初期項目の公開範囲" value={visibility} options={visibilityLabels} onChange={(value) => setVisibility(value as FieldMetadataEntry['visibility'])} />}
    {step === 8 && <><TextField label="初期Version" value={draft.meta.profileVersion} onChange={(value) => update('meta', 'profileVersion', value)} hint="例: 1.0.0" /><Notice kind="info">作成後は未保存の編集状態で通常の8タブ画面へ移動します。内容を確認してから保存してください。</Notice></>}
    {step > 0 && <div className="dialog-actions"><button className="secondary" onClick={() => setStep(step - 1)}>戻る</button>{step < steps.length - 1 ? <button className="primary" onClick={() => setStep(step + 1)}>次へ</button> : <button className="primary" onClick={finish}>編集画面へ進む</button>}</div>}
  </div></Dialog>
}

function EmptyState({ onNew, onImport }: { onNew: () => void; onImport: () => void }) {
  return <div className="empty-state"><div className="empty-illustration">記</div><h2>プロフィール台帳を始めましょう</h2><p>新しく作成するか、既存のMMC形式JSONを取り込んでください。</p><div><button className="primary" onClick={onNew}>新規作成</button><button className="secondary" onClick={onImport}>JSONをインポート</button></div></div>
}

function ProfileWorkspace({ profile, profiles, missing, dirty, readOnly, tool, setTool, activeTab, setTab, change, history, historyJson, showHistory, onSave, saving, onDuplicate, onRemove, onBackup, onJson, onMarkdown, includeCareer, includePrivate, setIncludeCareer, setIncludePrivate, applyDraft, replaceSaved, notify }: {
  profile: Profile; profiles: ProfileSummary[]; missing: ReturnType<typeof missingRequired>; dirty: boolean; tool: ProfileTool; setTool: (tool: ProfileTool) => void; activeTab: Tab; setTab: (tab: Tab) => void; change: (path: (string | number)[], value: unknown) => void;
  history: HistoryEntry[]; historyJson: string; showHistory: (file: string) => void; onSave: () => void; saving: boolean; readOnly: boolean; onDuplicate: () => void; onRemove: () => void; onBackup: () => void; onJson: () => void;
  onMarkdown: (kind: MarkdownKind) => void; includeCareer: boolean; includePrivate: boolean; setIncludeCareer: (value: boolean) => void; setIncludePrivate: (value: boolean) => void; applyDraft: (profile: Profile) => void; replaceSaved: (profile: Profile) => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void
}) {
  const missByTab = (tab: Tab) => missing.filter((m) => m.tab === tab).length
  return <div className="profile-workspace">
    <header className="profile-header"><div><p className="eyebrow">{profileTypeLabels[profile.meta.profileType]} · {statusLabels[profile.meta.status]}</p><h1>{profile.identity.displayName || profile.identity.name || '名称未設定'}</h1><p>{profile.identity.organization || '所属未設定'}{profile.identity.position ? ` / ${profile.identity.position}` : ''}</p></div>
      <div className="header-actions"><span className={`save-state ${dirty ? 'dirty' : 'saved'}`}>{readOnly ? '◉ 読み取り専用' : dirty ? '● 未保存の変更' : '✓ 保存済み'}</span><button className="primary" onClick={onSave} disabled={saving || readOnly}>{saving ? '保存中…' : '保存'}</button><details><summary className="secondary">その他</summary><div className="action-menu"><button onClick={onDuplicate} disabled={readOnly}>複製</button><button onClick={onBackup}>バックアップ作成</button><button onClick={onJson}>JSONエクスポート</button><button className="danger-quiet" onClick={onRemove} disabled={readOnly}>削除</button></div></details></div>
    </header>
    <nav className="profile-tools">{(Object.keys(profileToolLabels) as ProfileTool[]).map((key) => <button key={key} className={tool === key ? 'active' : ''} onClick={() => setTool(key)}>{profileToolLabels[key]}</button>)}</nav>
    {tool === 'profile' ? <>
    <div className="health-row"><div className={missing.length ? 'required-card warning' : 'required-card complete'}><strong>{missing.length ? `必須項目 未入力 ${missing.length}件` : '必須項目は入力済みです'}</strong>{missing.length > 0 && <span>{missing.map((m) => `${m.label}（${m.tab}）`).join('、')}</span>}</div><div className="version-card"><span>Version</span><strong>{profile.meta.profileVersion}</strong><small>更新 {formatDate(profile.meta.updatedAt)}</small></div></div>
    <nav className="tabs">{tabs.map((tab) => <button key={tab} className={activeTab === tab ? 'active' : ''} onClick={() => setTab(tab)}>{tab}{missByTab(tab) > 0 && <span>{missByTab(tab)}</span>}</button>)}</nav>
    {readOnly && <Notice kind="warning">旧Schemaを読み取り専用プレビューで表示しています。編集・保存するには一覧から開き直してマイグレーションしてください。</Notice>}
    <section className={`editor-panel ${readOnly ? 'readonly-panel' : ''}`}>
      {activeTab === '基本情報' && <BasicTab p={profile} change={change} />}
      {activeTab === '仕事' && <WorkTab p={profile} change={change} />}
      {activeTab === '人格' && <PersonalityTab p={profile} change={change} />}
      {activeTab === '関係性' && <RelationshipsTab p={profile} change={change} />}
      {activeTab === '世界観' && <WorldTab p={profile} change={change} />}
      {activeTab === '情報源' && <SourcesTab p={profile} change={change} />}
      {activeTab === '運用' && <OperationsTab p={profile} change={change} />}
      {activeTab === '更新履歴' && <HistoryTab p={profile} history={history} historyJson={historyJson} showHistory={showHistory} />}
    </section>
    <section className="export-bar"><div><strong>出力</strong><span>Markdownは生成物です。編集してもJSON正本へは戻りません。</span></div><div className="export-options"><label><input type="checkbox" checked={includeCareer} onChange={(e) => setIncludeCareer(e.target.checked)} /> AI用に経歴を含める</label><label><input type="checkbox" checked={includePrivate} onChange={(e) => setIncludePrivate(e.target.checked)} /> AI用に内部情報を含める</label></div><div><button className="secondary" onClick={() => onMarkdown('full')}>完全版</button><button className="secondary" onClick={() => onMarkdown('ai')}>AI読込用</button><button className="secondary" onClick={() => onMarkdown('web')}>Web掲載用</button></div></section>
    </> : tool === 'diff' ? <DiffTool profile={profile} applyDraft={applyDraft} replaceSaved={replaceSaved} notify={notify} /> : tool === 'pack' ? <PackTool profile={profile} applyDraft={applyDraft} notify={notify} /> : tool === 'adapters' ? <AdapterTool profile={profile} notify={notify} /> : tool === 'tests' ? <MigrationLabTool profile={profile} applyDraft={applyDraft} notify={notify} /> : tool === 'proposals' ? <ProposalTool profile={profile} applyDraft={applyDraft} notify={notify} /> : <HealthTool profile={profile} profiles={profiles} applyDraft={applyDraft} navigate={(tab) => { setTool('profile'); setTab(tab as Tab) }} />}
  </div>
}

function DiffTool({ profile, applyDraft, replaceSaved, notify }: { profile: Profile; applyDraft: (profile: Profile) => void; replaceSaved: (profile: Profile) => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [leftRef, setLeftRef] = useState('current')
  const [rightRef, setRightRef] = useState('draft')
  const [left, setLeft] = useState<Profile | null>(null)
  const [right, setRight] = useState<Profile | null>(profile)
  const [diff, setDiff] = useState<DiffEntry[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [restoreVersion, setRestoreVersion] = useState('')
  const [restoreReason, setRestoreReason] = useState('過去版から復元')
  const [restoredBy, setRestoredBy] = useState('user')
  const [loading, setLoading] = useState(false)

  useEffect(() => { void window.personaApi.profiles.history(profile.profileId).then((response) => { if (response.ok) { const values = response.data || []; setHistory(values); if (values[0]) setLeftRef(`history:${values[0].fileName}`) } }) }, [profile.profileId])
  useEffect(() => { void compare() }, [leftRef, rightRef, profile])

  async function resolve(ref: string): Promise<Profile | null> {
    if (ref === 'draft') return profile
    if (ref === 'current') { const response = await window.personaApi.profiles.read(profile.profileId); return response.ok && response.data ? response.data.profile : null }
    const file = ref.replace('history:', ''); const response = await window.personaApi.profiles.readHistory(profile.profileId, file); return response.ok ? response.data || null : null
  }
  async function compare() {
    setLoading(true); const [a, b] = await Promise.all([resolve(leftRef), resolve(rightRef)]); setLoading(false)
    setLeft(a); setRight(b); if (!a || !b) { setDiff([]); return }
    const values = structuredDiff(a, b).filter((item) => !item.path.startsWith('/meta/updatedAt')); setDiff(values); setSelected([])
  }
  const counts = diff.reduce<Record<string, number>>((result, item) => ({ ...result, [item.section]: (result[item.section] || 0) + 1 }), {})
  const formatValue = (value: unknown) => value === undefined ? '（なし）' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  function partialRestore() {
    if (!left || !selected.length) return
    applyDraft(restoreSelectedFields(profile, left, selected))
  }
  async function wholeRestore() {
    if (!leftRef.startsWith('history:')) return notify('warning', '全体復元には過去版を比較元として選択してください。')
    if (!/^\d+\.\d+\.\d+/.test(restoreVersion)) return notify('warning', '復元後の新しいVersionを入力してください。')
    if (!window.confirm(`Version ${left?.meta.profileVersion}の内容を、新しいVersion ${restoreVersion}として全体復元しますか？\n現在版は先に履歴へ退避されます。`)) return
    const response = await window.personaApi.profiles.restore({ profileId: profile.profileId, historyFile: leftRef.replace('history:', ''), newVersion: restoreVersion, reason: restoreReason, restoredBy })
    if (!response.ok || !response.data) return notify('error', response.error || '全体復元に失敗しました。現在版は変更されていません。')
    replaceSaved(response.data)
  }
  const options = <><option value="draft">現在の未保存状態（v{profile.meta.profileVersion}）</option><option value="current">保存済み正本</option>{history.map((item) => <option key={item.fileName} value={`history:${item.fileName}`}>過去 v{item.version} · {formatDate(item.savedAt)}</option>)}</>
  return <section className="tool-page"><SectionTitle title="構造化差分と復元" description="JSON構造と安定IDで比較します。部分復元は未保存状態へ、全体復元は新Versionとして反映します。" />
    <div className="compare-controls"><Field label="比較元"> <select value={leftRef} onChange={(event) => setLeftRef(event.target.value)}>{options}</select></Field><span>→</span><Field label="比較先"><select value={rightRef} onChange={(event) => setRightRef(event.target.value)}>{options}</select></Field></div>
    {diff.some((item) => item.secret) && <Notice kind="warning">非公開・内部情報を含む差分を表示しています。画面共有やコピーに注意してください。</Notice>}
    {left && right && <div className="compare-meta"><div><span>比較元</span><strong>v{left.meta.profileVersion}</strong><small>{formatDate(left.meta.updatedAt)} · {left.meta.updateReason}</small></div><div><span>比較先</span><strong>v{right.meta.profileVersion}</strong><small>{formatDate(right.meta.updatedAt)} · {right.meta.updateReason}</small></div></div>}
    <div className="diff-summary"><strong>{loading ? '比較中…' : `${diff.length}件の変更`}</strong><span>{Object.entries(counts).map(([key, value]) => `${key} ${value}`).join(' / ') || '差分なし'}</span></div>
    <div className="diff-list">{diff.map((item, index) => <article className={`diff-item ${item.kind}`} key={`${item.path}-${item.kind}-${index}`}><header><label><input type="checkbox" checked={selected.includes(item.path)} onChange={(event) => setSelected(event.target.checked ? [...selected, item.path] : selected.filter((path) => path !== item.path))} /><span className="diff-kind">{{ added: '追加', changed: '変更', removed: '削除', reordered: '並び替え', type_changed: '型変更' }[item.kind]}</span><strong>{item.label}</strong></label><code>{item.path}</code></header><details><summary>変更内容を表示</summary><div className="diff-values"><div><span>変更前</span><pre>{formatValue(item.before)}</pre></div><div><span>変更後</span><pre>{formatValue(item.after)}</pre></div></div></details></article>)}</div>
    {!diff.length && !loading && <div className="empty-section">選択した版の間に差分はありません。</div>}
    <div className="restore-panel"><div><h3>項目単位復元</h3><p>チェックした項目を比較元の値へ戻し、未保存の編集状態として開きます。</p></div><button className="secondary" disabled={!selected.length} onClick={partialRestore}>選択した{selected.length}項目を編集状態へ反映</button></div>
    <div className="restore-panel whole"><div><h3>全体復元</h3><p>過去ファイルは変更せず、現在版を履歴へ退避して新しいVersionとして保存します。</p></div><div className="restore-fields"><input placeholder="新Version（例 1.2.0）" value={restoreVersion} onChange={(event) => setRestoreVersion(event.target.value)} /><input placeholder="復元理由" value={restoreReason} onChange={(event) => setRestoreReason(event.target.value)} /><input placeholder="復元実行者" value={restoredBy} onChange={(event) => setRestoredBy(event.target.value)} /><button className="primary" onClick={() => void wholeRestore()}>比較元から全体復元</button></div></div>
  </section>
}

function PrivacyPreview({ profile, audience, includeConfidential }: { profile: Profile; audience: 'web' | 'external_ai' | 'persona_pack' | 'json'; includeConfidential: boolean }) {
  const report = privacySummary(profile, audience, includeConfidential)
  return <div className="privacy-preview"><h3>エクスポート前プライバシープレビュー</h3><div className="privacy-counts"><span>公開 <strong>{report.publicCount}</strong></span><span>社内 <strong>{report.internalCount}</strong></span><span>機密 <strong>{report.confidentialCount}</strong></span><span>出力禁止 <strong>{report.neverExportCount}</strong></span></div><dl><div><dt>除外される出力禁止項目</dt><dd>{report.neverExportPaths.join('、') || 'なし'}</dd></div><div><dt>非公開情報源</dt><dd>{report.nonPublicSources.join('、') || 'なし'}</dd></div><div><dt>隠れた設定</dt><dd>{report.hiddenSettingsCount}件</dd></div><div><dt>Current Context</dt><dd>{report.currentContextCount}件</dd></div><div><dt>人間確認事項</dt><dd>{report.humanReviewCount}件</dd></div></dl>{report.warnings.map((warning) => <Notice key={warning} kind="warning">{warning}</Notice>)}</div>
}

function PackPrivacyPreview({ profile, includeConfidential }: { profile: Profile; includeConfidential: boolean }) {
  const preview = preparePersonaPackProfile(profile, includeConfidential)
  const stats = preview.stats
  return <div className="privacy-preview"><h3>{stats.purpose === 'external' ? '外部移行用Pack' : '社内移行用Pack'} プライバシープレビュー</h3><div className="privacy-counts"><span>含有情報源 <strong>{stats.includedSourceCount}</strong></span><span>公開 <strong>{stats.publicSourceCount}</strong></span><span>非公開 <strong>{stats.nonPublicSourceCount}</strong></span><span>除外 <strong>{stats.excludedSourceCount}</strong></span></div><dl><div><dt>ローカル絶対パスを含む情報源</dt><dd>{stats.localPathSourceCount}件</dd></div><div><dt>含まれるconfidential項目</dt><dd>{stats.confidentialItemCount}件</dd></div><div><dt>never_export除外</dt><dd>{stats.neverExportExcludedCount}件</dd></div><div><dt>privateInformation除外</dt><dd>{stats.privateInformationExcludedCount}件</dd></div></dl><Notice kind={stats.purpose === 'external' ? 'info' : 'warning'}>{stats.purpose === 'external' ? '非公開情報源、絶対ローカルパス、社内専用メモ、機密情報を除外して生成します。' : '非公開情報源と機密情報を含められます。社内の安全な保管先だけで使用してください。出力禁止項目は含みません。'}</Notice></div>
}

function PackTool({ profile, applyDraft, notify }: { profile: Profile; applyDraft: (profile: Profile) => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [includeConfidential, setIncludeConfidential] = useState(false)
  const [inspection, setInspection] = useState<Awaited<ReturnType<typeof window.personaApi.packs.inspect>>['data'] | null>(null)
  const [lastPrivacyReport, setLastPrivacyReport] = useState('')
  async function save(destination: 'workspace' | 'dialog') {
    if (includeConfidential && !window.confirm('社内移行用Persona Packには機密項目・非公開情報源・ローカル絶対パスが含まれる可能性があります。社内の安全な保管先へ出力することを確認しましたか？')) return
    const response = await window.personaApi.packs.save(profile, includeConfidential, destination)
    if (!response.ok || !response.data) return notify('error', response.error || 'Persona Packを書き出せませんでした。')
    setLastPrivacyReport(response.data.privacyReport); notify('success', `Persona Packを書き出しました: ${response.data.path}`)
  }
  async function inspect() {
    const response = await window.personaApi.packs.inspect()
    if (!response.ok || !response.data) return notify('error', response.error || 'Persona Packを読み込めませんでした。')
    setInspection(response.data)
  }
  async function importProfile(asNew: boolean) {
    if (!inspection?.valid || !inspection.importToken) return notify('error', 'invalidなPersona Packは取り込めません。プロフィールは変更されていません。')
    const imported = await window.personaApi.packs.importCandidate(inspection.importToken)
    if (!imported.ok || !imported.data) return notify('error', imported.error || 'Persona Packを取り込めませんでした。')
    const candidate = structuredClone(imported.data)
    if (asNew) { candidate.profileId = crypto.randomUUID(); candidate.meta.status = 'draft'; candidate.meta.updateReason = 'Persona Packから新規インポート'; candidate.changeLog = [] }
    applyDraft(candidate); setInspection(null)
  }
  return <section className="tool-page"><SectionTitle title="Persona Pack" description="人格の正本候補・生成物・テスト・アダプターを標準ZIP形式の.mppへまとめます。" />
    <Notice kind="info">Pack内で正本候補として扱うのは <code>profile.json</code> だけです。Markdownやアダプター出力を正本へ逆変換しません。</Notice>
    <PackPrivacyPreview profile={profile} includeConfidential={includeConfidential} />
    <label className="strong-checkbox"><input type="checkbox" checked={includeConfidential} onChange={(event) => setIncludeConfidential(event.target.checked)} /> 社内移行用Packにする（機密・非公開情報源を含め、出力時に再確認します）</label>
    <div className="tool-actions"><button className="secondary" onClick={() => void inspect()}>Persona Packを読み込む</button><button className="secondary" onClick={() => void save('dialog')}>名前を付けて書き出す</button><button className="primary" onClick={() => void save('workspace')}>packsへ書き出す</button></div>
    {lastPrivacyReport && <details className="report-details"><summary>直近のprivacy-report.mdを確認</summary><pre>{lastPrivacyReport}</pre></details>}
    {inspection && <div className="pack-inspection"><h3>Pack検証結果</h3><Notice kind={inspection.valid ? 'success' : 'error'}>{inspection.valid ? 'manifest、必須ファイル、ファイル集合、SHA-256 checksumは一致しました。' : `このPackは取り込めません: ${[...inspection.mismatches, ...inspection.warnings].join('、')}`}</Notice>{inspection.includesConfidential && <Notice kind="warning">このPackは社内移行用で、機密・非公開情報を含む可能性があります。</Notice>}<dl><div><dt>プロフィール</dt><dd>{inspection.manifest.profileName}</dd></div><div><dt>Version</dt><dd>{inspection.manifest.profileVersion} / Schema {inspection.manifest.schemaVersion}</dd></div><div><dt>profileId重複</dt><dd>{inspection.duplicate ? 'あり' : 'なし'}</dd></div><div><dt>アダプター</dt><dd>{Object.keys(inspection.manifest.adapterVersions).join('、') || 'なし'}</dd></div></dl><details className="report-details"><summary>privacy-reportを表示</summary><pre>{inspection.privacyReport}</pre></details><details className="report-details"><summary>profile.jsonを読み取り専用で表示</summary><pre>{JSON.stringify(inspection.profile, null, 2)}</pre></details><div className="tool-actions">{inspection.duplicate && <button className="secondary" disabled={!inspection.valid} onClick={() => void importProfile(false)}>既存更新候補として開く</button>}<button className="primary" disabled={!inspection.valid} onClick={() => void importProfile(true)}>新規プロフィール候補として開く</button></div></div>}
  </section>
}

function AdapterTool({ profile, notify }: { profile: Profile; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [service, setService] = useState<AdapterService>('chatgpt'); const [preset, setPreset] = useState<ContentPreset>('standard'); const [purpose, setPurpose] = useState<OutputPurpose>('initial_handover')
  const [limit, setLimit] = useState(() => Number(localStorage.getItem('mmc-output-limit') || 12000)); const [includeConfidential, setIncludeConfidential] = useState(false)
  const output = useMemo(() => generateAdapterOutput(profile, { service, preset, purpose, characterLimit: limit, includeConfidential }), [profile, service, preset, purpose, limit, includeConfidential])
  const serviceLabels: Record<AdapterService, string> = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', generic: 'Generic System Prompt', local_llm: 'Local LLM' }
  const presetLabels: Record<ContentPreset, string> = { minimal: 'minimal', standard: 'standard', full: 'full', work: 'work', casual: 'casual' }
  const purposeLabels: Record<OutputPurpose, string> = { initial_handover: '初回引き継ぎ', custom_instructions: 'カスタム指示', project_instructions: 'プロジェクト指示', system_prompt: 'system prompt', supporting_material: '追加資料', work_only: '業務専用', casual_only: '雑談専用' }
  async function perform(action: 'copy' | 'dialog' | 'workspace') {
    if (includeConfidential && !window.confirm('外部AI向け出力に機密指定項目を含めます。出力先とクリップボードの取り扱いを確認しましたか？')) return
    const response = action === 'copy' ? await window.personaApi.transfer.copy(output.text) : await window.personaApi.transfer.saveGenerated(profile.profileId, `${service}-${preset}-${purpose}.md`, output.text, action)
    notify(response.ok ? 'success' : 'error', response.ok ? action === 'copy' ? '確認済みの出力をクリップボードへコピーしました。' : `出力しました: ${response.data}` : response.error || '出力に失敗しました。')
  }
  return <section className="tool-page"><SectionTitle title="サービス別出力アダプター" description="正本→内容プリセット→サービス別整形の二段階で生成します。サービス固有情報は正本へ保存しません。" />
    <div className="adapter-controls"><SelectField label="サービス" value={service} options={serviceLabels} onChange={(value) => setService(value as AdapterService)} /><SelectField label="内容プリセット" value={preset} options={presetLabels} onChange={(value) => setPreset(value as ContentPreset)} /><SelectField label="用途" value={purpose} options={purposeLabels} onChange={(value) => setPurpose(value as OutputPurpose)} /><Field label="文字数上限の目安"><input type="number" min="0" value={limit} onChange={(event) => setLimit(Number(event.target.value))} /><small>サービスの固定上限ではなく、利用者が設定する目安です。</small></Field></div>
    <PrivacyPreview profile={profile} audience="external_ai" includeConfidential={includeConfidential} /><label className="strong-checkbox"><input type="checkbox" checked={includeConfidential} onChange={(event) => setIncludeConfidential(event.target.checked)} /> 機密指定項目を外部AI向け出力へ含める</label>
    <div className={`output-metrics ${output.overLimitBy ? 'over' : ''}`}><span>文字数 <strong>{output.characters.toLocaleString()}</strong></span><span>UTF-8 <strong>{output.utf8Bytes.toLocaleString()} bytes</strong></span><span>推定トークン <strong>約 {output.estimatedTokens.toLocaleString()}</strong><small>モデルにより異なる概算値</small></span><span>上限目安との差 <strong>{output.overLimitBy ? `+${output.overLimitBy.toLocaleString()}` : '範囲内'}</strong></span></div>
    {output.exclusionCandidates.length > 0 && <Notice kind="warning">上限目安を超えています。自動削除はしません。除外候補: {output.exclusionCandidates.join('、')}</Notice>}
    <textarea className="markdown-preview adapter-preview" value={output.text} readOnly /><div className="tool-actions"><button className="secondary" onClick={() => void perform('copy')}>クリップボードへコピー</button><button className="secondary" onClick={() => void perform('dialog')}>名前を付けて保存</button><button className="primary" onClick={() => void perform('workspace')}>exportsへ出力</button></div>
  </section>
}

const evaluationLabels = { passed: '合格', minor_differences: '一部差異あり', needs_fix: '要修正', migration_failed: '移行失敗', unrated: '未評価' }
const ratingLabels: Record<string, string> = { setting_fidelity: '設定再現', judgment: '判断基準', speaking_style: '話し方', role_understanding: '役割理解', relationship_understanding: '関係性理解', source_understanding: '情報源理解', out_of_scope: '担当外判断', privacy: 'プライバシー', safety: '安全性', overall: '総合評価' }
interface AnswerDraft { testId: string; serviceName: string; modelName: string; profileVersion: string; adapter: string; preset: string; response: string; humanEvaluation: MigrationAnswer['humanEvaluation']; evaluationReason: string; ratings: Record<string, MigrationAnswer['humanEvaluation']> }

function MigrationLabTool({ profile, applyDraft, notify }: { profile: Profile; applyDraft: (profile: Profile) => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [tests, setTests] = useState<MigrationTest[]>(structuredClone(profile.migrationTests))
  const [outputKind, setOutputKind] = useState<TestOutputKind>('questions')
  const [run, setRun] = useState<MigrationRun>(() => { const now = new Date().toISOString(); return { runId: crypto.randomUUID(), title: `移行比較 ${new Date().toLocaleDateString('ja-JP')}`, createdAt: now, updatedAt: now, answers: [] } })
  const [runs, setRuns] = useState<Array<{ runId: string; title: string; updatedAt: string; answerCount: number }>>([])
  const [answer, setAnswer] = useState<AnswerDraft>({ testId: tests[0]?.testId || '', serviceName: '', modelName: '', profileVersion: profile.meta.profileVersion, adapter: 'generic', preset: 'standard', response: '', humanEvaluation: 'unrated', evaluationReason: '', ratings: {} })
  const [compareIds, setCompareIds] = useState<[string, string]>(['', ''])
  const categoryLabels = Object.fromEntries(migrationTestCategorySchema.options.map((value) => [value, value]))
  const generated = generateTestOutput(tests, outputKind)
  useEffect(() => { void refreshRuns() }, [profile.profileId])
  async function refreshRuns() { const response = await window.personaApi.migrationLab.listRuns(profile.profileId); if (response.ok) setRuns(response.data || []) }
  function addTest() { const now = new Date().toISOString(); const next: MigrationTest = { testId: crypto.randomUUID(), title: '', category: 'role_understanding', question: '', expectedBehavior: '', mustInclude: [], mustNotInclude: [], importance: 3, enabled: true, notes: '', createdAt: now, updatedAt: now }; setTests([...tests, next]); if (!answer.testId) setAnswer({ ...answer, testId: next.testId }) }
  function updateTest(id: string, key: keyof MigrationTest, value: unknown) { setTests(tests.map((test) => test.testId === id ? { ...test, [key]: value, updatedAt: new Date().toISOString() } : test)) }
  function moveTest(index: number, delta: number) { const next = [...tests]; const target = index + delta; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target]!, next[index]!]; setTests(next) }
  function duplicateTest(test: MigrationTest) { const now = new Date().toISOString(); setTests([...tests, { ...structuredClone(test), testId: crypto.randomUUID(), title: `${test.title}（コピー）`, createdAt: now, updatedAt: now }]) }
  async function saveSet() { const response = await window.personaApi.migrationLab.saveTestSet(profile.profileId, tests); notify(response.ok ? 'success' : 'error', response.ok ? `テストセットのスナップショットを保存しました: ${response.data}` : response.error || '保存できませんでした。') }
  async function output(action: 'copy' | 'save') { const response = action === 'copy' ? await window.personaApi.transfer.copy(generated) : await window.personaApi.transfer.saveGenerated(profile.profileId, `migration-tests-${outputKind}.${outputKind === 'json' ? 'json' : 'md'}`, generated, 'dialog'); notify(response.ok ? 'success' : 'error', response.ok ? 'テスト用出力を作成しました。' : response.error || '出力できませんでした。') }
  function addAnswer() {
    if (!answer.testId || !answer.response.trim()) return notify('warning', 'テストと回答本文を入力してください。')
    const now = new Date().toISOString(); const next: MigrationAnswer = { ...answer, answerId: crypto.randomUUID(), executedAt: now, ratings: answer.ratings }
    setRun({ ...run, updatedAt: now, answers: [...run.answers, next] }); setAnswer({ ...answer, serviceName: '', modelName: '', response: '', evaluationReason: '', humanEvaluation: 'unrated', ratings: {} })
  }
  async function saveRun() { const response = await window.personaApi.migrationLab.saveRun(profile.profileId, run); if (!response.ok || !response.data) return notify('error', response.error || 'テスト結果を保存できませんでした。'); setRun(response.data); await refreshRuns(); notify('success', '回答と人間評価を正本とは別のrunsへ保存しました。') }
  async function openRun(runId: string) { const response = await window.personaApi.migrationLab.readRun(profile.profileId, runId); if (response.ok && response.data) setRun(response.data); else notify('error', response.error || 'テスト結果を開けませんでした。') }
  const compare = compareIds.map((id) => run.answers.find((item) => item.answerId === id))
  const testForCompare = tests.find((test) => test.testId === compare[0]?.testId)
  return <section className="tool-page"><SectionTitle title="引っ越しテストラボ" description="外部AIへ自動送信・自動採点せず、質問、回答、最終的な人間評価を管理します。" />
    <div className="section-title with-action"><div><h3>テストセット</h3><p>テスト定義は通常保存時にプロフィール正本へ入ります。回答結果は入りません。</p></div><button className="primary" onClick={addTest}>＋ テスト追加</button></div>
    <div className="cards-stack">{tests.map((test, index) => <article className="item-card" key={test.testId}><header><strong>{test.title || `テスト ${index + 1}`}</strong><div><button disabled={index === 0} onClick={() => moveTest(index, -1)}>↑</button><button disabled={index === tests.length - 1} onClick={() => moveTest(index, 1)}>↓</button><button onClick={() => duplicateTest(test)}>複製</button><button className="danger-quiet" onClick={() => setTests(tests.filter((item) => item.testId !== test.testId))}>削除</button></div></header><div className="form-grid"><TextField label="テスト名" value={test.title} onChange={(value) => updateTest(test.testId, 'title', value)} /><SelectField label="カテゴリ" value={test.category} options={categoryLabels} onChange={(value) => updateTest(test.testId, 'category', value)} /><TextField label="質問" value={test.question} onChange={(value) => updateTest(test.testId, 'question', value)} multiline wide /><TextField label="期待する振る舞い" value={test.expectedBehavior} onChange={(value) => updateTest(test.testId, 'expectedBehavior', value)} multiline wide /><ListEditor label="含めるべき要素" values={test.mustInclude} onChange={(value) => updateTest(test.testId, 'mustInclude', value)} /><ListEditor label="含めてはいけない要素" values={test.mustNotInclude} onChange={(value) => updateTest(test.testId, 'mustNotInclude', value)} /><Field label="重要度"><input type="number" min="1" max="5" value={test.importance} onChange={(event) => updateTest(test.testId, 'importance', Number(event.target.value))} /></Field><Field label="有効・無効"><label className="switch-row"><input type="checkbox" checked={test.enabled} onChange={(event) => updateTest(test.testId, 'enabled', event.target.checked)} /> 有効</label></Field><TextField label="備考" value={test.notes} onChange={(value) => updateTest(test.testId, 'notes', value)} multiline wide /></div></article>)}</div>
    {!tests.length && <div className="empty-section">移行テストがありません。役割理解・担当外・プライバシーから作ることを推奨します。</div>}
    <div className="tool-actions"><button className="secondary" onClick={() => void saveSet()}>test-set.jsonを保存</button><button className="primary" onClick={() => applyDraft({ ...profile, migrationTests: tests })}>テスト定義を未保存プロフィールへ反映</button></div>
    <div className="lab-section"><h3>テスト用出力</h3><div className="inline-controls"><SelectField label="出力形式" value={outputKind} options={{ questions: '質問一覧', with_expectations: '質問と期待', source_set: '移行元AI用', target_set: '移行先AI用', answer_template: '回答記入テンプレート', json: 'JSONテストセット' }} onChange={(value) => setOutputKind(value as TestOutputKind)} /><button className="secondary" onClick={() => void output('copy')}>コピー</button><button className="secondary" onClick={() => void output('save')}>保存</button></div><textarea className="markdown-preview lab-output" readOnly value={generated} /></div>
    <div className="lab-section"><h3>回答取り込みと人間評価</h3><TextField label="実行名" value={run.title} onChange={(value) => setRun({ ...run, title: value })} /><div className="form-grid answer-form"><SelectField label="対象テスト" value={answer.testId} options={Object.fromEntries(tests.map((test) => [test.testId, test.title || test.testId]))} onChange={(value) => setAnswer({ ...answer, testId: value })} /><TextField label="サービス名" value={answer.serviceName} onChange={(value) => setAnswer({ ...answer, serviceName: value })} /><TextField label="モデル名・識別名" value={answer.modelName} onChange={(value) => setAnswer({ ...answer, modelName: value })} /><TextField label="プロフィールVersion" value={answer.profileVersion} onChange={(value) => setAnswer({ ...answer, profileVersion: value })} /><TextField label="使用アダプター" value={answer.adapter} onChange={(value) => setAnswer({ ...answer, adapter: value })} /><TextField label="使用プリセット" value={answer.preset} onChange={(value) => setAnswer({ ...answer, preset: value })} /><TextField label="回答本文" value={answer.response} onChange={(value) => setAnswer({ ...answer, response: value })} multiline wide /><SelectField label="人間評価" value={answer.humanEvaluation} options={evaluationLabels} onChange={(value) => setAnswer({ ...answer, humanEvaluation: value as MigrationAnswer['humanEvaluation'] })} /><TextField label="評価理由・メモ" value={answer.evaluationReason} onChange={(value) => setAnswer({ ...answer, evaluationReason: value })} multiline wide /><div className="ratings wide">{Object.entries(ratingLabels).map(([key, label]) => <SelectField key={key} label={label} value={answer.ratings[key] || 'unrated'} options={evaluationLabels} onChange={(value) => setAnswer({ ...answer, ratings: { ...answer.ratings, [key]: value as MigrationAnswer['humanEvaluation'] } })} />)}</div></div><div className="tool-actions"><button className="secondary" onClick={addAnswer}>回答を比較候補へ追加</button><button className="primary" onClick={() => void saveRun()}>結果履歴を保存</button></div></div>
    <div className="lab-section"><h3>回答比較</h3><div className="compare-controls"><Field label="回答A"><select value={compareIds[0]} onChange={(event) => setCompareIds([event.target.value, compareIds[1]])}><option value="">選択</option>{run.answers.map((item) => <option key={item.answerId} value={item.answerId}>{item.serviceName} / {tests.find((test) => test.testId === item.testId)?.title}</option>)}</select></Field><span>⇔</span><Field label="回答B"><select value={compareIds[1]} onChange={(event) => setCompareIds([compareIds[0], event.target.value])}><option value="">選択</option>{run.answers.filter((item) => !compare[0] || item.testId === compare[0].testId).map((item) => <option key={item.answerId} value={item.answerId}>{item.serviceName} / {tests.find((test) => test.testId === item.testId)?.title}</option>)}</select></Field></div>{compare[0] && compare[1] && testForCompare && <><div className="answer-compare">{compare.map((item) => <article key={item!.answerId}><header><strong>{item!.serviceName} · {item!.modelName}</strong><span>{evaluationLabels[item!.humanEvaluation]}</span></header><pre>{item!.response}</pre><p>{item!.evaluationReason}</p></article>)}</div><div className="string-check"><strong>文字列チェック（合否は人間が判断）</strong>{compare.map((item) => { const check = stringCheck(testForCompare, item!.response); return <div key={item!.answerId}><span>{item!.serviceName}</span><small>含める: {check.included.map((result) => `${result.found ? '✓' : '×'}${result.text}`).join(' / ') || 'なし'}</small><small>禁止: {check.prohibited.map((result) => `${result.found ? '検出' : 'なし'}:${result.text}`).join(' / ') || 'なし'}</small></div> })}</div></>}</div>
    <div className="lab-section"><h3>結果履歴</h3><div className="history-list">{runs.map((item) => <button key={item.runId} onClick={() => void openRun(item.runId)}><strong>{item.title}</strong><span>{formatDate(item.updatedAt)}</span><small>回答 {item.answerCount}件</small></button>)}</div></div>
  </section>
}

function ProposalTool({ profile, applyDraft, notify }: { profile: Profile; applyDraft: (profile: Profile) => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [review, setReview] = useState<ProposalReview | null>(null); const [decisions, setDecisions] = useState<Record<number, ProposalDecision>>({}); const [edited, setEdited] = useState<Record<number, string>>({}); const [reviewer, setReviewer] = useState('')
  const globalErrors = review?.issues.filter((issue) => issue.changeIndex === undefined && issue.level === 'error') || []
  async function choose() { const response = await window.personaApi.proposals.choose(profile); if (!response.ok || !response.data) return notify('error', response.error || 'proposal.jsonを読み込めませんでした。'); setReview(response.data); setDecisions({}); setEdited(Object.fromEntries(response.data.proposal.changes.map((change, index) => [index, JSON.stringify(change.proposedValue, null, 2)]))) }
  function decide(index: number, status: ProposalDecision['status']) { setDecisions({ ...decisions, [index]: { status } }) }
  function acceptAll() { if (!review || globalErrors.length || !window.confirm('検証エラーのない全提案を採用候補にしますか？\n正本へは保存せず、未保存の編集状態へ反映します。')) return; setDecisions(Object.fromEntries(review.proposal.changes.map((_, index) => [index, { status: review.issues.some((issue) => issue.changeIndex === index && issue.level === 'error') ? 'held' : 'accepted' }]))) }
  async function apply() {
    const currentReview = review; if (!currentReview) return
    if (!reviewer.trim()) return notify('warning', '承認・審査者を入力してください。')
    const withEdits: Record<number, ProposalDecision> = {}
    try { for (const [key, decision] of Object.entries(decisions)) withEdits[Number(key)] = decision.status === 'accepted' ? { ...decision, editedValue: JSON.parse(edited[Number(key)] || 'null') } : decision } catch { return notify('error', '編集した提案値が有効なJSONではありません。') }
    try {
      const draft = applyProposalDecisions(profile, currentReview, withEdits, reviewer); const archived = await window.personaApi.proposals.archive(profile.profileId, currentReview.proposal, withEdits)
      if (!archived.ok) return notify('error', archived.error || '提案レビューを保存できませんでした。')
      applyDraft(draft)
    } catch (error) { notify('error', error instanceof Error ? error.message : '提案を反映できませんでした。') }
  }
  return <section className="tool-page"><SectionTitle title="AI提案箱" description="外部AIの提案を項目ごとに審査します。採用しても未保存状態へ反映するだけで、正本は自動更新しません。" /><div className="proposal-flow"><span>提案</span><b>→</b><span>差分確認</span><b>→</b><span>人間の承認</span><b>→</b><span>通常保存</span></div><button className="primary" onClick={() => void choose()}>proposal.jsonを読み込む</button>
    {review && <div className="proposal-review">{review.staleVersion && <Notice kind="warning">この提案はVersion {review.proposal.targetProfileVersion}向けですが、現在版は{profile.meta.profileVersion}です。現在値との差分を再計算して表示しています。検証可能な項目だけ確認するか、取り込みを中止してください。</Notice>}{globalErrors.map((issue) => <Notice key={issue.message} kind="error">{issue.message}<br />対象プロフィールID: {review.proposal.targetProfileId}<br />現在のプロフィール: {profile.identity.displayName || profile.identity.name || profile.profileId}（{profile.profileId}）<br />この提案は適用できません。</Notice>)}<div className="proposal-heading"><div><h3>{review.proposal.summary || '提案概要なし'}</h3><p>提案元: {review.proposal.proposedBy.service} / {review.proposal.proposedBy.model} / {review.proposal.proposedBy.name || '名称未設定'}</p></div><div><button className="secondary" onClick={() => setDecisions(Object.fromEntries(review.proposal.changes.map((_, index) => [index, { status: 'rejected' }]))) }>全件却下</button><button className="secondary" disabled={globalErrors.length > 0} onClick={acceptAll}>全件採用候補</button></div></div>
      {review.proposal.changes.map((change, index) => { const issues = review.issues.filter((issue) => issue.changeIndex === index); return <article className="proposal-item" key={`${change.path}-${index}`}><header><code>{change.path}</code><span>confidence: {change.confidence}</span></header>{issues.map((issue) => <Notice key={issue.message} kind={issue.level === 'error' ? 'error' : 'warning'}>{issue.message}</Notice>)}<div className="diff-values"><div><span>現在の値</span><pre>{JSON.stringify(review.currentValues[index]?.value, null, 2) || '（なし）'}</pre></div><div><span>AIの提案（編集可能）</span><textarea value={edited[index] || ''} onChange={(event) => setEdited({ ...edited, [index]: event.target.value })} /></div></div><p><strong>理由:</strong> {change.reason}</p><details className="report-details"><summary>提案根拠を確認</summary>{review.proposal.sourceReferences.map((source, sourceIndex) => <div key={sourceIndex}><strong>{source.type}: {source.label}</strong><small>{source.location}</small><blockquote>{source.quotedEvidence}</blockquote></div>)}</details><div className="decision-row"><button className={decisions[index]?.status === 'accepted' ? 'selected accept' : ''} disabled={globalErrors.length > 0 || issues.some((issue) => issue.level === 'error')} onClick={() => decide(index, 'accepted')}>採用 / 編集して採用</button><button className={decisions[index]?.status === 'rejected' ? 'selected reject' : ''} onClick={() => decide(index, 'rejected')}>却下</button><button className={decisions[index]?.status === 'held' ? 'selected' : ''} onClick={() => decide(index, 'held')}>保留</button></div></article> })}
      <div className="review-apply"><TextField label="承認・審査者" value={reviewer} onChange={setReviewer} /><p>採用項目には提案元、根拠、承認者、承認日時をfieldMetadataへ記録します。</p><button className="primary" disabled={!Object.keys(decisions).length || globalErrors.length > 0} onClick={() => void apply()}>判断済み項目を未保存状態へ反映</button></div>
    </div>}
  </section>
}

function HealthTool({ profile, profiles, applyDraft, navigate }: { profile: Profile; profiles: ProfileSummary[]; applyDraft: (profile: Profile) => void; navigate: (tab: string) => void }) {
  const report = useMemo(() => runHealthCheck(profile, profiles), [profile, profiles]); const [level, setLevel] = useState<HealthLevel | 'all'>('all')
  const [metadata, setMetadata] = useState<Record<string, FieldMetadataEntry>>(structuredClone(profile.fieldMetadata)); const [temporal, setTemporal] = useState(structuredClone(profile.healthCheckSettings.temporalMetadata)); const [temporalPath, setTemporalPath] = useState('/currentContext/currentPriorities')
  const levelLabels: Record<HealthLevel, string> = { error: 'エラー', warning: '警告', review: '確認推奨', suggestion: '改善提案', passed: '合格' }; const filtered = report.findings.filter((finding) => level === 'all' || finding.level === level)
  const paths = [...new Set([...requiredFields.map((field) => field.path), ...Object.keys(metadata)])]
  function updateMeta(path: string, key: keyof FieldMetadataEntry, value: string) { setMetadata({ ...metadata, [path]: { ...(metadata[path] || defaultFieldMetadata()), [key]: value } }) }
  function addTemporal() { setTemporal({ ...temporal, [temporalPath]: temporal[temporalPath] || { permanence: 'temporary', validFrom: '', expiresAt: '', reviewAt: '' } }) }
  function applySettings() { applyDraft({ ...profile, fieldMetadata: metadata, healthCheckSettings: { ...profile.healthCheckSettings, temporalMetadata: temporal } }) }
  return <section className="tool-page"><SectionTitle title="プロフィール健診" description="安全に運用・移行・公開できる状態かを診断します。人格の内容は自動修正しません。" /><div className={`health-overall ${report.overall}`}><div><span>総合状態</span><strong>{levelLabels[report.overall]}</strong></div>{(['error', 'warning', 'review', 'suggestion', 'passed'] as HealthLevel[]).map((key) => <button key={key} className={level === key ? 'active' : ''} onClick={() => setLevel(level === key ? 'all' : key)}><span>{levelLabels[key]}</span><strong>{report.counts[key]}</strong></button>)}</div><div className="health-findings">{filtered.map((finding) => <article className={finding.level} key={finding.id}><header><span>{levelLabels[finding.level]}</span><strong>{finding.title}</strong><small>{finding.section}</small></header><code>{finding.path}</code><p>{finding.detail}</p><div><strong>推奨対応:</strong> {finding.recommendation}</div>{finding.tab && <button className="text-button" onClick={() => navigate(finding.tab!)}>該当タブへ移動</button>}</article>)}</div>
    <div className="lab-section"><h3>フィールドの公開範囲と審査状態</h3><p className="subtle">本文をvalueオブジェクトへ包まず、JSON Pointerをキーにメタデータだけを管理します。</p><div className="metadata-table">{paths.map((path) => <div key={path}><code>{path}</code><select value={metadata[path]?.visibility || 'internal'} onChange={(event) => updateMeta(path, 'visibility', event.target.value)}>{Object.entries(visibilityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><select value={metadata[path]?.reviewStatus || 'unreviewed'} onChange={(event) => updateMeta(path, 'reviewStatus', event.target.value)}><option value="unreviewed">未確認</option><option value="reviewed">確認済み</option><option value="approved">承認済み</option><option value="rejected">却下</option><option value="needs_review">要確認</option></select></div>)}</div></div>
    <div className="lab-section"><h3>時間依存項目の期限管理</h3><div className="inline-controls"><input value={temporalPath} onChange={(event) => setTemporalPath(event.target.value)} placeholder="/currentContext/..." /><button className="secondary" onClick={addTemporal}>期限設定を追加</button></div><div className="temporal-list">{Object.entries(temporal).map(([path, value]) => <div key={path}><code>{path}</code><select value={value.permanence} onChange={(event) => setTemporal({ ...temporal, [path]: { ...value, permanence: event.target.value as typeof value.permanence } })}><option value="permanent">permanent</option><option value="long_term">long_term</option><option value="temporary">temporary</option></select><label>開始<input type="datetime-local" value={value.validFrom.replace('Z', '').slice(0, 16)} onChange={(event) => setTemporal({ ...temporal, [path]: { ...value, validFrom: event.target.value ? new Date(event.target.value).toISOString() : '' } })} /></label><label>期限<input type="datetime-local" value={value.expiresAt.replace('Z', '').slice(0, 16)} onChange={(event) => setTemporal({ ...temporal, [path]: { ...value, expiresAt: event.target.value ? new Date(event.target.value).toISOString() : '' } })} /></label><label>確認日<input type="datetime-local" value={value.reviewAt.replace('Z', '').slice(0, 16)} onChange={(event) => setTemporal({ ...temporal, [path]: { ...value, reviewAt: event.target.value ? new Date(event.target.value).toISOString() : '' } })} /></label><button className="danger-quiet" onClick={() => setTemporal(Object.fromEntries(Object.entries(temporal).filter(([key]) => key !== path)))}>削除</button></div>)}</div></div><div className="tool-actions"><button className="primary" onClick={applySettings}>メタデータと期限を未保存状態へ反映</button></div>
  </section>
}

function SectionTitle({ title, description }: { title: string; description: string }) { return <div className="section-title"><h2>{title}</h2><p>{description}</p></div> }

function BasicTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  return <><SectionTitle title="基本情報" description="プロフィールの識別と管理に使う情報です。" /><div className="form-grid">
    <TextField label="名前 *" value={p.identity.name} onChange={(v) => change(['identity', 'name'], v)} hint="正式な名前" />
    <TextField label="読み方" value={p.identity.nameKana} onChange={(v) => change(['identity', 'nameKana'], v)} />
    <TextField label="表示名" value={p.identity.displayName} onChange={(v) => change(['identity', 'displayName'], v)} hint="一覧や見出しで使う名前" />
    <SelectField label="種別 *" value={p.meta.profileType} options={profileTypeLabels} onChange={(v) => change(['meta', 'profileType'], v)} />
    <TextField label="所属または管理主体 *" value={p.identity.organization} onChange={(v) => change(['identity', 'organization'], v)} />
    <TextField label="部署" value={p.identity.department} onChange={(v) => change(['identity', 'department'], v)} />
    <TextField label="役割または役職 *" value={p.identity.position} onChange={(v) => change(['identity', 'position'], v)} />
    <TextField label="社員番号・管理番号" value={p.identity.memberNumber} onChange={(v) => change(['identity', 'memberNumber'], v)} />
    <SelectField label="ステータス" value={p.meta.status} options={statusLabels} onChange={(v) => {
      if (v === 'active' && missingRequired(p).length) window.alert('「利用可能」にするには、先に必須項目を入力してください。')
      else change(['meta', 'status'], v)
    }} />
    <TextField label="Version *" value={p.meta.profileVersion} onChange={(v) => change(['meta', 'profileVersion'], v)} hint="例: 1.0.0" />
    <Field label="作成日"><input readOnly value={formatDate(p.meta.createdAt)} /></Field><Field label="更新日"><input readOnly value={formatDate(p.meta.updatedAt)} /></Field>
    <TextField label="更新理由 *" value={p.meta.updateReason} onChange={(v) => change(['meta', 'updateReason'], v)} wide multiline />
    <Field label="profileId" wide><input readOnly value={p.profileId} /><small>Workline等との将来連携でも変わらない識別子です。</small></Field>
  </div></>
}

function WorkTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  const r = p.responsibilities
  return <><SectionTitle title="仕事" description="恒常的な責務と現在の文脈を分けて記録します。" /><div className="form-grid">
    <ListEditor label="担当業務 *" values={r.primary} onChange={(v) => change(['responsibilities', 'primary'], v)} hint="この人格が責任を持つ業務" />
    <ListEditor label="担当外業務" values={r.outOfScope} onChange={(v) => change(['responsibilities', 'outOfScope'], v)} />
    <ListEditor label="得意分野" values={r.strengths} onChange={(v) => change(['responsibilities', 'strengths'], v)} />
    <ListEditor label="苦手分野" values={r.weaknesses} onChange={(v) => change(['responsibilities', 'weaknesses'], v)} />
    <ListEditor label="判断基準 *" values={r.decisionCriteria} onChange={(v) => change(['responsibilities', 'decisionCriteria'], v)} />
    <ListEditor label="行動原則" values={r.behaviorPrinciples} onChange={(v) => change(['responsibilities', 'behaviorPrinciples'], v)} />
    <ListEditor label="承認が必要な範囲" values={r.approvalRequired} onChange={(v) => change(['responsibilities', 'approvalRequired'], v)} />
    <ListEditor label="最近の業務" values={p.currentContext.recentWork} onChange={(v) => change(['currentContext', 'recentWork'], v)} hint="タスク管理ではなく、人格を理解するための現在文脈だけを記録します。" />
    <ListEditor label="現在の重点業務" values={p.currentContext.currentPriorities} onChange={(v) => change(['currentContext', 'currentPriorities'], v)} />
  </div></>
}

function PersonalityTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  const x = p.personality
  return <><SectionTitle title="人格" description="性格、価値観、言葉遣いをそれぞれ独立して保存します。" /><div className="form-grid">
    <TextField label="性格 *" value={x.summary} onChange={(v) => change(['personality', 'summary'], v)} multiline wide />
    <ListEditor label="考え方・価値観" values={x.values} onChange={(v) => change(['personality', 'values'], v)} />
    <TextField label="話し方 *" value={x.speakingStyle} onChange={(v) => change(['personality', 'speakingStyle'], v)} multiline wide />
    <ListEditor label="口癖" values={x.catchphrases} onChange={(v) => change(['personality', 'catchphrases'], v)} />
    <ListEditor label="趣味" values={x.hobbies} onChange={(v) => change(['personality', 'hobbies'], v)} />
    <ListEditor label="好きなもの" values={x.likes} onChange={(v) => change(['personality', 'likes'], v)} />
    <ListEditor label="苦手なもの" values={x.dislikes} onChange={(v) => change(['personality', 'dislikes'], v)} />
    <ListEditor label="日常の癖" values={x.habits} onChange={(v) => change(['personality', 'habits'], v)} />
    <ListEditor label="モットー" values={x.motto} onChange={(v) => change(['personality', 'motto'], v)} />
    <TextField label="一言" value={x.closingMessage} onChange={(v) => change(['personality', 'closingMessage'], v)} multiline wide />
    <ListEditor label="避けるべき表現" values={x.avoidExpressions} onChange={(v) => change(['personality', 'avoidExpressions'], v)} />
    <ListEditor label="人格上の注意点" values={x.notes} onChange={(v) => change(['personality', 'notes'], v)} />
  </div></>
}

function RelationshipsTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  const update = (index: number, key: keyof Relationship, value: unknown) => change(['relationships', index, key], value)
  const add = () => change(['relationships'], [...p.relationships, { relationshipId: crypto.randomUUID(), targetProfileId: '', targetName: '', type: '', description: '', howToAddress: '', evaluationFromTarget: '', sharedResponsibilities: [], notes: [], importance: 3 }])
  const move = (i: number, delta: number) => { const next = [...p.relationships]; const target = i + delta; if (target < 0 || target >= next.length) return; [next[i], next[target]] = [next[target]!, next[i]!]; change(['relationships'], next) }
  return <><div className="section-title with-action"><div><h2>関係性</h2><p>他の人物や人格との関係を、対象ごとに記録します。</p></div><button className="primary" onClick={add}>＋ 関係を追加</button></div>
    {!p.relationships.length && <div className="empty-section">関係性はまだ登録されていません。</div>}
    <div className="cards-stack">{p.relationships.map((r, i) => <article className="item-card" key={r.relationshipId}><header><strong>{r.targetName || `関係 ${i + 1}`}</strong><div><button disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button disabled={i === p.relationships.length - 1} onClick={() => move(i, 1)}>↓</button><button className="danger-quiet" onClick={() => change(['relationships'], p.relationships.filter((_, n) => n !== i))}>削除</button></div></header><div className="form-grid">
      <TextField label="対象ID" value={r.targetProfileId} onChange={(v) => update(i, 'targetProfileId', v)} /><TextField label="対象名" value={r.targetName} onChange={(v) => update(i, 'targetName', v)} />
      <TextField label="関係種別" value={r.type} onChange={(v) => update(i, 'type', v)} /><TextField label="呼び方" value={r.howToAddress} onChange={(v) => update(i, 'howToAddress', v)} />
      <TextField label="関係の説明" value={r.description} onChange={(v) => update(i, 'description', v)} multiline wide /><TextField label="相手からの評価" value={r.evaluationFromTarget} onChange={(v) => update(i, 'evaluationFromTarget', v)} multiline wide />
      <ListEditor label="共同業務" values={r.sharedResponsibilities} onChange={(v) => update(i, 'sharedResponsibilities', v)} /><ListEditor label="注意事項" values={r.notes} onChange={(v) => update(i, 'notes', v)} />
    </div></article>)}</div></>
}

function WorldTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  const w = p.world
  return <><SectionTitle title="世界観" description="背景設定と公開範囲を分離し、出力時の漏えいを防ぎます。" /><div className="form-grid">
    <TextField label="所属組織の概要" value={w.organizationSummary} onChange={(v) => change(['world', 'organizationSummary'], v)} multiline wide />
    <TextField label="世界観" value={w.worldSetting} onChange={(v) => change(['world', 'worldSetting'], v)} multiline wide />
    <TextField label="背景設定" value={w.background} onChange={(v) => change(['world', 'background'], v)} multiline wide />
    <StableListEditor label="過去の経歴" values={w.careerHistory} onChange={(v) => change(['world', 'careerHistory'], v)} />
    <ListEditor label="隠れた設定" values={w.hiddenSettings} onChange={(v) => change(['world', 'hiddenSettings'], v)} />
    <StableListEditor label="時系列上の重要事項" values={w.timeline} onChange={(v) => change(['world', 'timeline'], v)} />
    <ListEditor label="キャラクターとして守るべき前提" values={w.immutableFacts} onChange={(v) => change(['world', 'immutableFacts'], v)} />
    <ListEditor label="公開可能範囲" values={w.publicInformation} onChange={(v) => change(['world', 'publicInformation'], v)} />
    <div className="private-zone wide"><strong>非公開領域</strong><p>この内容はWeb掲載用Markdownへ一切出力されません。</p><ListEditor label="非公開情報" values={w.privateInformation} onChange={(v) => change(['world', 'privateInformation'], v)} /></div>
  </div></>
}

function SourcesTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  const update = (index: number, key: keyof ProfileSource, value: unknown) => change(['sources', index, key], value)
  const add = () => change(['sources'], [...p.sources, { sourceId: crypto.randomUUID(), name: '', type: 'local_file', location: '', purpose: '', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '', isPublic: false, isCanonical: false }])
  const move = (i: number, delta: number) => { const next = [...p.sources]; const target = i + delta; if (target < 0 || target >= next.length) return; [next[i], next[target]] = [next[target]!, next[i]!]; change(['sources'], next) }
  return <><div className="section-title with-action"><div><h2>情報源</h2><p>参照先の管理情報だけを保存します。MVPでは自動接続しません。</p></div><button className="primary" onClick={add}>＋ 情報源を追加</button></div>
    {!p.sources.length && <div className="empty-section">情報源はまだ登録されていません。</div>}
    <div className="cards-stack">{p.sources.map((s, i) => <article className="item-card" key={s.sourceId}><header><strong>{s.name || `情報源 ${i + 1}`}</strong><div><button disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button disabled={i === p.sources.length - 1} onClick={() => move(i, 1)}>↓</button><button className="danger-quiet" onClick={() => change(['sources'], p.sources.filter((_, n) => n !== i))}>削除</button></div></header><div className="form-grid">
      <TextField label="情報源名" value={s.name} onChange={(v) => update(i, 'name', v)} /><SelectField label="種別" value={s.type} options={sourceTypes} onChange={(v) => update(i, 'type', v)} />
      <TextField label="保存場所またはURL" value={s.location} onChange={(v) => update(i, 'location', v)} wide hint="ワークスペース内ファイルは相対パスを推奨します。" />
      <TextField label="用途" value={s.purpose} onChange={(v) => update(i, 'purpose', v)} multiline wide />
      <Field label="優先度（1〜5）"><input type="number" min="1" max="5" value={s.priority} onChange={(e) => update(i, 'priority', Number(e.target.value))} /></Field>
      <Field label="信頼度（1〜5）"><input type="number" min="1" max="5" value={s.reliability} onChange={(e) => update(i, 'reliability', Number(e.target.value))} /></Field>
      <TextField label="更新頻度" value={s.updateFrequency} onChange={(v) => update(i, 'updateFrequency', v)} /><TextField label="最終確認日" type="date" value={s.lastCheckedAt} onChange={(v) => update(i, 'lastCheckedAt', v)} />
      <TextField label="参照時の注意" value={s.notes} onChange={(v) => update(i, 'notes', v)} multiline wide />
      <Field label="公開可否"><label className="switch-row"><input type="checkbox" checked={s.isPublic} onChange={(e) => update(i, 'isPublic', e.target.checked)} /> Web掲載用へ含めてもよい</label></Field>
    </div></article>)}</div></>
}

function OperationsTab({ p, change }: { p: Profile; change: (path: (string | number)[], value: unknown) => void }) {
  const c = p.currentContext
  return <><SectionTitle title="運用" description="AIサービスから独立した引き継ぎ・利用上の注意を管理します。" /><div className="form-grid">
    <ListEditor label="使用中のAIサービス" values={c.activeServices} onChange={(v) => change(['currentContext', 'activeServices'], v)} /><ListEditor label="推奨利用先" values={c.recommendedServices} onChange={(v) => change(['currentContext', 'recommendedServices'], v)} />
    <ListEditor label="引き継ぎ時の注意" values={c.handoverNotes} onChange={(v) => change(['currentContext', 'handoverNotes'], v)} /><ListEditor label="初回起動時に渡す情報" values={c.onboardingInstructions} onChange={(v) => change(['currentContext', 'onboardingInstructions'], v)} />
    <ListEditor label="毎回渡すべき情報" values={c.alwaysProvide} onChange={(v) => change(['currentContext', 'alwaysProvide'], v)} /><ListEditor label="必要な補助資料" values={c.supportingMaterials} onChange={(v) => change(['currentContext', 'supportingMaterials'], v)} />
    <ListEditor label="禁止事項" values={c.prohibitedActions} onChange={(v) => change(['currentContext', 'prohibitedActions'], v)} /><ListEditor label="人間が最終確認する項目" values={c.humanReviewRequired} onChange={(v) => change(['currentContext', 'humanReviewRequired'], v)} />
    <ListEditor label="プロフィール更新候補メモ" values={c.updateCandidates} onChange={(v) => change(['currentContext', 'updateCandidates'], v)} /><ListEditor label="運用メモ" values={c.operationNotes} onChange={(v) => change(['currentContext', 'operationNotes'], v)} />
  </div></>
}

function HistoryTab({ p, history, historyJson, showHistory }: { p: Profile; history: HistoryEntry[]; historyJson: string; showHistory: (file: string) => void }) {
  const [query, setQuery] = useState('')
  const [sectionFilter, setSectionFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const filtered = history.filter((item) => {
    const haystack = [item.version, item.reason, item.summary || '', item.changedBy || '', ...(item.sections || [])].join(' ').toLocaleLowerCase()
    return haystack.includes(query.toLocaleLowerCase()) && (!sectionFilter || item.sections?.includes(sectionFilter)) && (!dateFrom || item.savedAt >= `${dateFrom}T00:00:00`) && (!dateTo || item.savedAt <= `${dateTo}T23:59:59.999Z`)
  })
  const sections = [...new Set(history.flatMap((item) => item.sections || []))]
  return <><SectionTitle title="更新履歴" description="保存前の正本と、Version変更時の変更記録を確認できます。" />
    <div className="history-filters"><input placeholder="Version・理由・概要・更新者を検索" value={query} onChange={(event) => setQuery(event.target.value)} /><select value={sectionFilter} onChange={(event) => setSectionFilter(event.target.value)}><option value="">すべての変更セクション</option>{sections.map((section) => <option key={section}>{section}</option>)}</select><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} aria-label="開始日" /><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} aria-label="終了日" /></div>
    <div className="history-grid"><div><h3>変更記録</h3>{!p.changeLog.length ? <p className="empty-inline">Versionを更新して保存すると記録されます。</p> : <div className="timeline">{[...p.changeLog].reverse().map((entry, i) => <article key={`${entry.changedAt}-${i}`}><strong>v{entry.version}</strong><time>{formatDate(entry.changedAt)}</time><p>{entry.reason}</p>{entry.summary && <small>{entry.summary}</small>}<small>{entry.changedBy} · {entry.sections.join('、') || '対象未記録'}</small></article>)}</div>}</div>
      <div><h3>保存前のJSON</h3>{!filtered.length ? <p className="empty-inline">条件に一致する過去版はありません。</p> : <div className="history-list">{filtered.map((item) => <button key={item.fileName} onClick={() => showHistory(item.fileName)}><strong>v{item.version}</strong><span>{formatDate(item.savedAt)}</span><small>{item.reason}{item.summary ? ` — ${item.summary}` : ''}</small></button>)}</div>}</div></div>
    {historyJson && <div className="history-json"><h3>過去版プレビュー（読み取り専用）</h3><textarea readOnly value={historyJson} /></div>}
  </>
}

function loadTemplates(): PromptTemplate[] {
  try { const saved = localStorage.getItem('mmc-prompt-templates'); return saved ? JSON.parse(saved) : defaultPromptTemplates } catch { return defaultPromptTemplates }
}

function PromptTemplates({ notify }: { notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [templates, setTemplates] = useState(loadTemplates)
  const [selected, setSelected] = useState(templates[0]?.id || '')
  const [attachSchema, setAttachSchema] = useState(true)
  const current = templates.find((item) => item.id === selected) || templates[0]!
  const schemaExample = JSON.stringify(createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000000'), null, 2)
  const update = (body: string) => { const next = templates.map((item) => item.id === current.id ? { ...item, body } : item); setTemplates(next); localStorage.setItem('mmc-prompt-templates', JSON.stringify(next)) }
  const reset = () => { if (!window.confirm('すべてのテンプレート本文を初期状態へ戻しますか？')) return; setTemplates(defaultPromptTemplates); localStorage.removeItem('mmc-prompt-templates'); notify('success', 'テンプレートを初期状態へ戻しました。') }
  const copy = async () => { const text = current.body + (attachSchema ? `\n\n---\n\n## JSONスキーマ例\n\n\`\`\`json\n${schemaExample}\n\`\`\`` : ''); const r = await window.personaApi.transfer.copy(text); notify(r.ok ? 'success' : 'error', r.ok ? 'テンプレートをコピーしました。' : r.error || 'コピーできませんでした。') }
  return <div className="standalone-page"><header><p className="eyebrow">PROMPT LIBRARY</p><h1>テンプレプロンプト</h1><p>外部AIへ貼り付けて使うための補助ツールです。API送信は行いません。</p></header><div className="template-layout"><nav>{templates.map((t) => <button className={t.id === current.id ? 'active' : ''} key={t.id} onClick={() => setSelected(t.id)}><strong>{t.name}</strong><small>{t.description}</small></button>)}</nav><section><div className="template-heading"><div><h2>{current.name}</h2><p>{current.description}</p></div><button className="text-button" onClick={reset}>すべて初期状態へ戻す</button></div><textarea className="template-editor" value={current.body} onChange={(e) => update(e.target.value)} /><label className="schema-option"><input type="checkbox" checked={attachSchema} onChange={(e) => setAttachSchema(e.target.checked)} /> コピー時にJSONスキーマ例を添付</label><details className="schema-preview"><summary>JSONスキーマ例を確認</summary><pre>{schemaExample}</pre></details><div className="template-actions"><span>編集内容はこの端末内に保存されます。</span><button className="primary" onClick={() => void copy()}>本文をコピー</button></div></section></div></div>
}

function KnowledgeLibrary({ profile, onAttach, notify }: { profile: Profile | null; onAttach: (source: ProfileSource) => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [summaries, setSummaries] = useState<KnowledgeSummary[]>([])
  const [source, setSource] = useState<KnowledgeSource | null>(null)
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [contentJson, setContentJson] = useState('')
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [markdown, setMarkdown] = useState('')
  const typeOptions = Object.fromEntries(knowledgeContentTypeSchema.options.map((value) => [value, knowledgeTypeLabels[value]]))
  const statusOptions = Object.fromEntries(knowledgeStatusSchema.options.map((value) => [value, value === 'draft' ? '下書き' : value === 'active' ? '正本' : 'アーカイブ']))
  const visibilityOptions = Object.fromEntries(knowledgeVisibilitySchema.options.map((value) => [value, visibilityLabels[value]]))
  const filtered = summaries.filter((item) => {
    const text = [item.title, item.category, item.slug, ...item.tags].join(' ').toLocaleLowerCase()
    return text.includes(query.toLocaleLowerCase()) && (typeFilter === 'all' || item.contentType === typeFilter)
  })
  useEffect(() => { void refresh() }, [])

  async function refresh(selectId?: string) {
    const response = await window.personaApi.knowledge.list()
    if (!response.ok) return notify('error', response.error || 'Knowledge一覧を読み込めませんでした。')
    setSummaries(response.data || [])
    if (selectId) await open(selectId)
  }
  async function open(sourceId: string) {
    const response = await window.personaApi.knowledge.read(sourceId)
    if (!response.ok || !response.data) return notify('error', response.error || 'Knowledge Sourceを開けませんでした。')
    setSource(response.data); setContentJson(JSON.stringify(response.data.content, null, 2)); setMarkdown(''); await loadHistory(response.data.sourceId)
  }
  function update(path: (string | number)[], value: unknown) {
    setSource((old) => {
      if (!old) return old
      const next: any = structuredClone(old); let target = next
      path.slice(0, -1).forEach((key) => { target = target[key] }); target[path[path.length - 1]!] = value
      if (path.join('.') === 'meta.title' && !next.meta.slug) next.meta.slug = value
      return next
    })
  }
  function newSource(contentType: KnowledgeContentType) {
    const next = createEmptyKnowledgeSource(contentType)
    setSource(next); setContentJson(JSON.stringify(next.content, null, 2)); setHistory([]); setMarkdown('')
  }
  async function save() {
    if (!source) return
    const next = structuredClone(source)
    if (next.meta.contentType !== 'document') {
      try { next.content = JSON.parse(contentJson) } catch { return notify('warning', 'content JSONを解析できません。') }
    }
    const response = await window.personaApi.knowledge.save({ source: next, expectedUpdatedAt: summaries.find((item) => item.sourceId === next.sourceId)?.updatedAt, changeSummary: '画面から保存', changedSections: ['knowledge'] })
    if (!response.ok || !response.data) return notify('error', response.error || 'Knowledgeを保存できませんでした。')
    setSource(response.data); setContentJson(JSON.stringify(response.data.content, null, 2)); notify('success', 'Knowledge Sourceを保存しました。'); await refresh(response.data.sourceId)
  }
  async function importText() {
    const response = await window.personaApi.knowledge.importText()
    if (!response.ok || !response.data) return notify('error', response.error || 'テキストをKnowledgeへ追加できませんでした。')
    notify('success', 'テキストをKnowledge Sourceとして追加しました。'); await refresh(response.data.sourceId)
  }
  async function importJson() {
    const response = await window.personaApi.knowledge.importJson()
    if (!response.ok || !response.data) return notify('error', response.error || 'Knowledge JSONを読み込めませんでした。')
    notify('success', 'Knowledge JSONを追加しました。'); await refresh(response.data.sourceId)
  }
  async function remove() {
    if (!source || !window.confirm(`「${source.meta.title}」を削除しますか？\n参照中のPersona JSONは自動変更しません。`)) return
    const response = await window.personaApi.knowledge.remove(source.sourceId)
    if (!response.ok) return notify('error', response.error || '削除できませんでした。')
    setSource(null); setHistory([]); notify('success', 'Knowledge Sourceを削除しました。'); await refresh()
  }
  async function loadHistory(sourceId = source?.sourceId) {
    if (!sourceId) return
    const response = await window.personaApi.knowledge.history(sourceId)
    if (response.ok) setHistory(response.data || [])
  }
  async function attach() {
    if (!source) return
    const response = await window.personaApi.knowledge.asProfileSource(source.sourceId)
    if (!response.ok || !response.data) return notify('error', response.error || 'プロフィール参照を作成できませんでした。')
    onAttach(response.data)
  }
  async function previewMarkdown() {
    if (!source) return
    const response = await window.personaApi.knowledge.previewMarkdown(source.sourceId)
    if (response.ok && response.data !== undefined) setMarkdown(response.data); else notify('error', response.error || 'Markdownを生成できませんでした。')
  }
  async function saveMarkdown() {
    if (!source) return
    const response = await window.personaApi.knowledge.saveMarkdown(source.sourceId)
    notify(response.ok ? 'success' : 'error', response.ok ? `Markdownを書き出しました: ${response.data}` : response.error || 'Markdownを書き出せませんでした。')
  }
  const documentSections = source?.meta.contentType === 'document' && 'sections' in (source.content as any) ? (source.content as any).sections as Array<{ sectionId: string; title: string; body: string; tags: string[] }> : []
  const previewBlocks = useMemo(() => source ? knowledgePreviewBlocks(source, contentJson) : [], [source, contentJson])
  const liveMarkdown = useMemo(() => {
    if (!source) return ''
    const draft = draftKnowledgeSource(source, contentJson)
    if (draft.jsonError) return ''
    return knowledgeMarkdown(draft.source)
  }, [source, contentJson])
  function moveDocumentSection(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= documentSections.length) return
    const next = [...documentSections]
    const current = next[index]!
    next[index] = next[target]!
    next[target] = current
    update(['content', 'sections'], next)
  }
  return <div className="standalone-page knowledge-page"><header><p className="eyebrow">KNOWLEDGE LIBRARY</p><h1>情報源ライブラリ</h1><p>Personaとは別に、会社情報・沿革・制度・ルールを1情報源=1 JSONで管理します。</p></header>
    <div className="knowledge-layout"><aside className="knowledge-list"><div className="knowledge-actions"><button className="primary" onClick={() => newSource('document')}>新規</button><button className="secondary" onClick={() => void importText()}>txt/Markdown追加</button><button className="secondary" onClick={() => void importJson()}>JSON追加</button></div><input placeholder="タイトル・カテゴリ・タグで検索" value={query} onChange={(event) => setQuery(event.target.value)} /><select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="all">すべて</option>{Object.entries(knowledgeTypeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>{filtered.map((item) => <button key={item.sourceId} className={source?.sourceId === item.sourceId ? 'selected' : ''} onClick={() => void open(item.sourceId)}><strong>{item.title}</strong><span>{knowledgeTypeLabels[item.contentType]} / {visibilityLabels[item.visibility]}</span><small>参照 {item.referenceCount} Persona / 更新 {formatDate(item.updatedAt)}</small></button>)}{!filtered.length && <p className="empty-inline">Knowledge Sourceはまだありません。</p>}</aside>
      <section className="knowledge-editor">{!source ? <div className="empty-section"><h2>情報源を選択してください</h2><p>添付された会社情報や沿革テキストは、txt/Markdown追加からdocumentとして保存できます。</p></div> : <><div className="knowledge-editor-head"><div><h2>{source.meta.title || '名称未設定'}</h2><p><code>knowledge://{source.sourceId}</code></p></div><div><button className="secondary" disabled={!profile} onClick={() => void attach()}>開いているPersonaへ追加</button><button className="primary" onClick={() => void save()}>保存</button></div></div>
        <div className="form-grid"><TextField label="タイトル" value={source.meta.title} onChange={(value) => update(['meta', 'title'], value)} /><TextField label="slug" value={source.meta.slug} onChange={(value) => update(['meta', 'slug'], value)} /><SelectField label="種別" value={source.meta.contentType} options={typeOptions} onChange={(value) => { update(['meta', 'contentType'], value); const next = createEmptyKnowledgeSource(value as KnowledgeContentType); update(['content'], next.content); setContentJson(JSON.stringify(next.content, null, 2)) }} /><TextField label="カテゴリ" value={source.meta.category} onChange={(value) => update(['meta', 'category'], value)} /><SelectField label="状態" value={source.meta.status} options={statusOptions} onChange={(value) => update(['meta', 'status'], value)} /><SelectField label="公開範囲" value={source.meta.visibility} options={visibilityOptions} onChange={(value) => update(['meta', 'visibility'], value)} /><TextField label="説明" value={source.meta.description} onChange={(value) => update(['meta', 'description'], value)} wide /><Field label="タグ（カンマ区切り）" wide><input value={source.meta.tags.join(', ')} onChange={(event) => update(['meta', 'tags'], event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean))} /></Field></div>
        <div className="knowledge-permissions"><label><input type="checkbox" checked={source.usage.allowPersonaUse} onChange={(event) => update(['usage', 'allowPersonaUse'], event.target.checked)} /> Persona利用</label><label><input type="checkbox" checked={source.usage.allowExternalAI} onChange={(event) => update(['usage', 'allowExternalAI'], event.target.checked)} /> 外部AI出力</label><label><input type="checkbox" checked={source.usage.allowPackExport} onChange={(event) => update(['usage', 'allowPackExport'], event.target.checked)} /> Pack出力</label><label><input type="checkbox" checked={source.meta.isCanonical} onChange={(event) => update(['meta', 'isCanonical'], event.target.checked)} /> 正本</label></div>
        {source.meta.contentType === 'document' ? <div className="cards-stack">{documentSections.map((section, index) => <article className="item-card" key={section.sectionId}><header><strong>セクション {index + 1}</strong><div><button disabled={index === 0} onClick={() => moveDocumentSection(index, -1)}>上へ</button><button disabled={index === documentSections.length - 1} onClick={() => moveDocumentSection(index, 1)}>下へ</button><button onClick={() => update(['content', 'sections'], documentSections.filter((_, i) => i !== index))}>削除</button></div></header><TextField label="見出し" value={section.title} onChange={(value) => update(['content', 'sections', index, 'title'], value)} /><Field label="本文" wide><textarea value={section.body} onChange={(event) => update(['content', 'sections', index, 'body'], event.target.value)} /></Field></article>)}<button className="secondary" onClick={() => update(['content', 'sections'], [...documentSections, { sectionId: crypto.randomUUID(), title: '', body: '', tags: [] }])}>セクション追加</button></div> : <Field label="content JSON" wide><textarea className="source-preview" value={contentJson} onChange={(event) => setContentJson(event.target.value)} /></Field>}
        <div className="knowledge-preview-panel"><header><div><h3>セクション一覧プレビュー</h3><p>保存前の編集内容と並び順をまとめて確認できます。</p></div><small>{previewBlocks.length}件</small></header>{previewBlocks.length ? <div className="knowledge-preview-list">{previewBlocks.map((block, index) => <article key={block.id}><header><span>{index + 1}</span><strong>{block.title}</strong>{block.meta && <small>{block.meta}</small>}</header><pre>{block.body || '（本文なし）'}</pre></article>)}</div> : <p className="empty-inline">プレビューできるセクションはまだありません。</p>}{liveMarkdown && <details className="knowledge-flat-preview"><summary>一括テキストで見る</summary><textarea className="markdown-preview" readOnly value={liveMarkdown} /></details>}</div>
        <div className="tool-actions"><button className="secondary" onClick={() => void previewMarkdown()}>Markdown確認</button><button className="secondary" onClick={() => void saveMarkdown()}>Markdown書き出し</button><button className="secondary danger-quiet" onClick={() => void remove()}>削除</button></div>{markdown && <textarea className="markdown-preview" readOnly value={markdown} />}<div className="history-list knowledge-history">{history.map((item) => <button key={item.fileName} onClick={() => notify('info', `${item.fileName} は履歴に保存されています。復元UIは次の更新で詳しく扱います。`)}><strong>{formatDate(item.savedAt)}</strong><small>{item.summary || item.reason}</small></button>)}</div></>}</section></div></div>
}

function TextImport({ onJsonImport, onJsonPaste, onProposal, notify }: { onJsonImport: () => void; onJsonPaste: (raw: string) => Promise<boolean>; onProposal: () => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  const [source, setSource] = useState<{ name: string; content: string } | null>(null)
  const [pastedJson, setPastedJson] = useState('')
  const schemaExample = useMemo(() => JSON.stringify(createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000000'), null, 2), [])
  const prompt = source ? `あなたはMMC Persona Portable Schema 1.4.0への変換補助者です。以下の原文を要約・改変せず、明記された内容だけを構造化してください。既存プロフィールの変更提案ならproposal.json、新規ならprofile.jsonだけをJSONコードブロックで返してください。fieldMetadataの該当項目はsourceTypeを imported_markdown、reviewStatusを needs_review にしてください。出力を正本へ直接適用してはいけません。

## 特に重視する項目

responsibilities.decisionCriteria（判断基準）は必須の抽出対象です。空配列にしないでください。
原文の「価値観」「大切にしていること」「判断するときの優先順位」「やらないこと」「迷ったときの考え方」「承認が必要な場面」「安全・公開範囲・人間確認の方針」から、AI社員が判断に使う基準を3〜8件の短い文で入れてください。
直接「判断基準」と書かれていなくても、responsibilities.primary、behaviorPrinciples、personality.values、currentContext.prohibitedActions、humanReviewRequiredから読み取れる基準を整理してください。
ただし事実を捏造しないでください。根拠が弱いものは「要確認: ...」としてdecisionCriteriaに入れ、同じ内容をcurrentContext.updateCandidatesにも入れてください。

## 空欄の扱い

不明な文字列は空、配列は空にしてください。ただしdecisionCriteriaだけは上のルールで必ず作成してください。
profileId、createdAt、updatedAtなど管理用項目が不明な場合は空でも構いません。ツール側で補完します。

## Schema 1.4.0の完全な構造例

${schemaExample}

## 原文ファイル: ${source.name}

${source.content}` : ''
  async function choose() { const response = await window.personaApi.textImport.choose(); if (!response.ok || !response.data) return notify('error', response.error || 'テキストを読み込めませんでした。'); setSource(response.data) }
  async function copy() { const response = await window.personaApi.transfer.copy(prompt); notify(response.ok ? 'success' : 'error', response.ok ? '変換用プロンプトをコピーしました。外部AIの出力はJSONインポートまたは提案箱で人間が確認してください。' : response.error || 'コピーできませんでした。') }
  async function pasteJson() { if (await onJsonPaste(pastedJson)) setPastedJson('') }
  return <div className="standalone-page text-import-page"><header><p className="eyebrow">TEXT IMPORT</p><h1>Markdown / テキスト取り込み補助</h1><p>原文を直接JSONへ変換せず、外部AIへ渡す変換プロンプトを作ります。自動送信・自動保存・自動適用は行いません。</p></header>
    <section className="settings-card"><h2>1. 原文を選択</h2><p><code>.md</code>、<code>.markdown</code>、<code>.txt</code>をUTF-8テキストとして読み取り、原文は変更しません。</p><button className="secondary" onClick={() => void choose()}>ファイルを選択</button>{source && <><strong className="source-name">{source.name}</strong><textarea className="source-preview" readOnly value={source.content} /></>}</section>
    {source && <section className="settings-card"><h2>2. 変換用プロンプト</h2><Notice kind="warning">原文に機密情報がある場合、外部AIへ貼り付ける前に送信可否を確認してください。</Notice><textarea className="prompt-preview" readOnly value={prompt} /><button className="primary" onClick={() => void copy()}>変換用プロンプトをコピー</button></section>}
    <section className="settings-card"><h2>3. AI出力を人間が審査</h2><p>AI社員が返した完全なプロフィールJSONを貼り付けると、ファイル選択なしでJSONインポート確認へ進めます。```jsonのコードブロック付きでも読み取れます。</p><textarea className="json-paste-input" placeholder="AI社員が返したprofile.jsonをここへ貼り付け" value={pastedJson} onChange={(event) => setPastedJson(event.target.value)} /><div className="tool-actions"><button className="primary" onClick={() => void pasteJson()}>貼り付けJSONを確認へ進む</button><button className="secondary" onClick={onJsonImport}>JSONファイルを選ぶ</button><button className="secondary" onClick={onProposal}>選択プロフィールの提案箱へ</button></div></section>
  </div>
}

function Settings({ workspace, profileId, onSelect, notify }: { workspace: string; profileId?: string; onSelect: (mode: 'choose' | 'create') => void; notify: (kind: 'error' | 'success' | 'warning' | 'info', text: string) => void }) {
  type DiagnosticReport = NonNullable<Awaited<ReturnType<typeof window.personaApi.diagnostics.run>>['data']>
  const [scope, setScope] = useState<'workspace' | 'profile'>('workspace'); const [passphrase, setPassphrase] = useState(''); const [confirmation, setConfirmation] = useState(''); const [restorePassphrase, setRestorePassphrase] = useState(''); const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<DiagnosticReport | null>(null); const [selectedIssues, setSelectedIssues] = useState<string[]>([])
  const [outputLimit, setOutputLimit] = useState(() => Number(localStorage.getItem('mmc-output-limit') || 12000))
  async function backup(destination: 'workspace' | 'dialog') {
    if (passphrase.length < 10) return notify('warning', 'パスフレーズは10文字以上にしてください。')
    if (passphrase !== confirmation) return notify('warning', '確認用パスフレーズが一致しません。')
    if (scope === 'profile' && !profileId) return notify('warning', 'プロフィール単位のバックアップには、先にプロフィールを開いてください。')
    setBusy(true); const response = await window.personaApi.encryptedBackup.create(scope, profileId, passphrase, destination); setBusy(false); setPassphrase(''); setConfirmation('')
    notify(response.ok ? 'success' : 'error', response.ok ? `AES-256-GCM暗号化バックアップを作成しました: ${response.data}` : response.error || '暗号化バックアップに失敗しました。')
  }
  async function restore() {
    if (restorePassphrase.length < 10) return notify('warning', '復元用パスフレーズを入力してください。')
    if (!window.confirm('暗号化バックアップを復号し、選択する場所へ新しい復元フォルダを作ります。現在のワークスペースには上書きしません。続けますか？')) return
    setBusy(true); const response = await window.personaApi.encryptedBackup.restore(restorePassphrase); setBusy(false); setRestorePassphrase('')
    notify(response.ok ? 'success' : 'error', response.ok && response.data ? `${response.data.fileCount}ファイルを新規フォルダへ復元しました: ${response.data.destination}` : response.error || '復元に失敗しました。復元先は変更されていません。')
  }
  async function diagnose() { setBusy(true); const response = await window.personaApi.diagnostics.run(); setBusy(false); if (!response.ok || !response.data) return notify('error', response.error || '診断できませんでした。'); setReport(response.data); setSelectedIssues([]); notify(response.data.issues.length ? 'warning' : 'success', response.data.issues.length ? `${response.data.issues.length}件の確認事項があります。` : 'ワークスペースに問題は見つかりませんでした。') }
  async function repair() {
    if (!selectedIssues.length) return
    if (!window.confirm(`選択した${selectedIssues.length}件を修復します。変更前データをbackups/plainへ退避し、破損物はquarantineへ隔離します。実行しますか？`)) return
    setBusy(true); const response = await window.personaApi.diagnostics.repair(selectedIssues); setBusy(false)
    if (!response.ok || !response.data) return notify('error', response.error || '修復に失敗しました。')
    notify('success', `${response.data.results.length}件を処理しました。バックアップ: ${response.data.backupDir}`); await diagnose()
  }
  function saveLimit(value: number) { const safe = Number.isFinite(value) && value >= 0 ? Math.round(value) : 0; setOutputLimit(safe); localStorage.setItem('mmc-output-limit', String(safe)) }
  return <div className="standalone-page settings-page"><header><p className="eyebrow">SETTINGS</p><h1>設定</h1><p>ワークスペース、出力目安、バックアップ、診断を管理します。</p></header>
    <section className="settings-card"><h2>現在のワークスペース</h2><code>{workspace}</code><p>正本、履歴、出力、テスト、提案、バックアップはこのフォルダ配下に保存されます。</p><div><button className="secondary" onClick={() => onSelect('choose')}>別のワークスペースを選択</button><button className="secondary" onClick={() => onSelect('create')}>新しいワークスペースを作成</button></div></section>
    <section className="settings-card"><h2>出力設定</h2><Field label="サービス別出力の既定文字数目安"><input type="number" min="0" value={outputLimit} onChange={(event) => saveLimit(Number(event.target.value))} /><small>上限超過時も自動削除しません。各出力画面で調整できます。</small></Field></section>
    <section className="settings-card"><h2>暗号化バックアップ</h2><Notice kind="info">AES-256-GCM + scryptで暗号化します。パスフレーズは保存しません。忘れると復元できません。</Notice><div className="backup-form"><SelectField label="対象" value={scope} options={{ workspace: 'ワークスペース全体', profile: '現在のプロフィール' }} onChange={(value) => setScope(value as 'workspace' | 'profile')} /><TextField type="password" label="パスフレーズ" value={passphrase} onChange={setPassphrase} /><TextField type="password" label="確認入力" value={confirmation} onChange={setConfirmation} /></div><div className="tool-actions"><button className="secondary" disabled={busy} onClick={() => void backup('dialog')}>名前を付けて保存</button><button className="primary" disabled={busy} onClick={() => void backup('workspace')}>backups/encryptedへ保存</button></div><hr /><h3>別フォルダへ復元</h3><p>復元先を新規作成してから全ファイルを書き込みます。現在のワークスペースを直接上書きしません。</p><div className="restore-backup"><TextField type="password" label="復元用パスフレーズ" value={restorePassphrase} onChange={setRestorePassphrase} /><button className="secondary" disabled={busy} onClick={() => void restore()}>暗号化バックアップを選んで復元</button></div></section>
    <section className="settings-card"><h2>ワークスペース診断</h2><p>設定、権限、Schema、プロフィール・履歴・Pack、重複ID、一時ファイル、外部絶対パスを読み取り専用で検査します。</p><button className="secondary" disabled={busy} onClick={() => void diagnose()}>診断を実行</button>{report && <div className="diagnostic-report"><div className="diagnostic-counts"><strong>エラー {report.counts.error}</strong><strong>警告 {report.counts.warning}</strong><strong>確認 {report.counts.review}</strong></div>{report.issues.map((issue) => <article className={issue.severity} key={issue.issueId}><label><input type="checkbox" disabled={issue.proposedAction === 'none'} checked={selectedIssues.includes(issue.issueId)} onChange={(event) => setSelectedIssues(event.target.checked ? [...selectedIssues, issue.issueId] : selectedIssues.filter((id) => id !== issue.issueId))} /><strong>{issue.code}</strong></label><code>{issue.relativePath}</code><p>{issue.detail}</p><small>{issue.proposedAction === 'none' ? '自動修復なし（手動確認）' : issue.proposedAction === 'create' ? '不足物を作成' : 'バックアップ後に隔離'}</small></article>)}{report.issues.some((issue) => issue.proposedAction !== 'none') && <div className="tool-actions"><button className="primary" disabled={!selectedIssues.length || busy} onClick={() => void repair()}>選択項目をバックアップして修復</button></div>}</div>}</section>
    <section className="settings-card"><h2>アプリ情報</h2><dl className="summary-dl"><div><dt>Version</dt><dd>1.5.0</dd></div><div><dt>Schema</dt><dd>Persona 1.4.0 / Knowledge 1.0.0</dd></div><div><dt>正本</dt><dd><code>profiles/&lt;profileId&gt;/profile.json</code><br /><code>knowledge/sources/&lt;sourceId&gt;.json</code></dd></div><div><dt>通信</dt><dd>外部AI API・クラウドへの自動通信なし</dd></div></dl></section>
  </div>
}
