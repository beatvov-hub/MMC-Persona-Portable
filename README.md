# MMC Persona Portable v1.5.0

MMC Persona Portableは、AI社員・AI人格・AIエージェントのプロフィールを、特定サービスから切り離して長期管理するローカルデスクトップアプリです。Electron、React、TypeScript、Viteで構築されています。

プロフィールの正本は常に`profile.json`です。Markdown、サービス別出力、Persona Pack内の生成物、移行テスト回答、AIからの提案、健診結果は正本ではなく、編集しても自動反映されません。AI API、クラウド同期、Worklineのタスク管理機能は内蔵しません。

## 対応環境と開発

- macOS（Apple Silicon / Intelを想定）
- Windows 10/11 x64を想定
- Node.js 20以上、npm

```bash
npm install
npm run dev

npm run lint
npm run typecheck
npm run test
npm run generate:schemas
npm run build

npm run dist:mac
npm run dist:win
```

`dist:mac`はDMGとZIP、`dist:win`はNSISインストーラーを`release/`へ生成します。署名・公証・ストア公開は別途必要です。Windows版はWindows x64環境で最終起動確認してください。

### Electron起動互換性と白画面対策

Electronのsandboxを有効にしたpreloadはCommonJS形式で読み込ませます。`electron.vite.config.ts`ではpreloadのRollup出力を`cjs`へ固定し、`out/preload/index.js`を生成します。Main Process側も同じ`.js`を参照します。

ES Module形式の`index.mjs`をsandbox preloadとして指定すると、Electronが`Cannot use import statement outside a module`でpreloadを読み込めず、`window.personaApi`が未定義になって画面が白くなる場合があります。配布前はプロセスが起動していることだけでなく、次の状態を確認してください。

- preloadの読み込みエラーがない
- `window.personaApi`が`object`として公開されている
- `#root`にReactの画面が描画されている
- 初期画面に「人格を、サービスの外に。」が表示される

macOS配布物は`npm run dist:mac`でDMGとZIPを生成します。以前の白画面になるアプリをインストール済みの場合は、アプリを完全終了し、最新の配布物へ置き換えてください。

## v1.5.0 Knowledge Library

v1.5.0では、Personaとは別に、会社情報・沿革・制度・ラウンジ情報・プロジェクト設定・ルールなどを管理するKnowledge Libraryを追加しました。

Personaは「このAIは誰か」を表し、Knowledge Libraryは「このAIやプロジェクトが参照する知識・会社情報・世界設定・ルール」を表します。既存の`profile.json`へ長文の会社情報を直接埋め込まず、Knowledge Sourceとして独立管理します。

- Knowledgeの正本は`knowledge/sources/<sourceId>.json`です。
- 1つの情報源を1つのJSONとして保存します。
- `sourceId`はUUIDです。空の場合は取り込み時に自動生成します。不正な非空IDは拒否します。
- `createdAt` / `updatedAt`はISO 8601日時です。空の場合は取り込み時に補完します。
- Knowledge SchemaはPersona Schemaとは独立して`1.0.0`として管理します。
- txt / Markdownは、まず`document`型のKnowledge Sourceとして原文を保持します。AIによる本文推測・自動構造化は行いません。
- Knowledge SourceはMarkdownへ書き出せますが、Markdownは派生物です。正本へ自動反映しません。
- `document`型のセクションは画面上で上下に入れ替えられます。重要なセクションを後から上へ移動できます。
- 編集中の内容は「セクション一覧プレビュー」で保存前にまとめて確認できます。一括テキスト表示も同じ画面で確認できます。
- 開いているPersonaの情報源へ、`knowledge://<sourceId>`形式の内部参照を追加できます。
- Knowledge Source削除時も、参照中のPersona JSONは自動で書き換えません。必要に応じて健診や手動確認でbroken referenceを扱います。

初期MVPでは、`company_profile`、`timeline`、`periodic_context`、`document`のcontentTypeを扱います。画面では`document`型をフォーム編集でき、他の型はcontent JSONとして確認・編集できます。

## v1.4.1 Security & Integrity Fix

v1.4.1は、誤操作や不正な入力があってもプロフィール正本とワークスペースを守るための安全性・整合性更新です。プロフィールSchemaは1.4.0のままなので、既存ワークスペースをそのまま読み込めます。

- 未保存編集があるワークスペース切替では、続行確認が完了するまで選択処理を開始しません。キャンセル時は現在のワークスペースと設定を維持します。
- AI Proposalは適用直前に対象プロフィール、対象Version、Schema、変更パス、操作、型を再検証します。別プロフィール宛てや全体エラーのある提案は適用できません。古いVersion向けは従来どおり警告して差分確認できます。
- JSON Pointerは自身が持つプロパティだけを辿り、危険なセグメント、不正な配列index、不正エスケープを拒否します。Privacy除外、Proposal、部分復元で同じ安全処理を使います。
- Persona Packと暗号化バックアップはZIPを展開する前に、圧縮サイズ、ファイル数、展開後サイズ、圧縮率、パス長、階層、重複、シンボリックリンク相当を検査します。Zip Slip、絶対パス、Windowsドライブパスを拒否します。
- アーカイブ上限は、圧縮入力64 MiB、1,000エントリ、1ファイル展開後32 MiB、展開後合計128 MiB、圧縮率200倍、パス240 bytes、階層16です。上限超過時は正本や復元先を変更せず中止します。
- Persona Packは`manifest.json`、`profile.json`、`README.md`、`privacy-report.md`、`sources.json`、`tests.json`、`core-profile.md`、`current-context.md`、`history-summary.json`、`schema/profile.schema.json`を必須とします。サービス別`adapters/`は任意生成物ですが、含める場合はmanifestとchecksumへの登録が必須です。
- 実ファイル、`includedFiles`、checksumキーとSHA-256値が完全一致したPackだけを取り込めます。invalid Packは読み取り専用プレビューまでで、取り込みボタンとMain Process側の取り込み許可を無効にします。`manifest.json`だけは自己checksumを避ける明示的な例外です。
- 全体復元は過去版の本文を戻しつつ、現在版のchangeLogを維持します。復元前Version、復元元Version・履歴ファイル、実行者、対象を新しい復元記録へ残し、復元前正本もhistoryへ退避します。
- 外部移行用Packは標準で機密・出力禁止項目、非公開情報源、絶対ローカルパス、社内専用メモ、privateInformationを除外します。社内移行用Packは明示確認後に機密・非公開情報源を含められますが、`never_export`は常に除外します。Privacy Reportは実際に梱包したプロフィールと`sources.json`から件数を生成し、秘密本文は記載しません。

## v1.1〜v1.4の主な機能

### Schema移行、差分、復元

- Schema 1.0系を読み取ると、適用予定と警告を表示します。
- 読み取り専用で開くか、元JSONを`migrations/`へ保存してSchema 1.4.0へ変換できます。
- 下書き、保存済み正本、任意の履歴版を構造化比較できます。
- relationships、sources、changeLog、careerHistory、timeline、tests等は安定IDで追跡します。
- 選択項目の部分復元は未保存状態へ反映します。全体復元は現在版を履歴へ退避し、新しいVersionとして保存します。

### 持ち運びとサービス別出力

- Persona Pack（`.mpp`）は標準ZIP形式です。`profile.json`、Markdown、テスト、情報源、履歴要約、公式Schema、サービス別アダプター、manifest、privacy reportを含みます。
- manifestは各ファイルのSHA-256 checksumを保持します。読み込み時に構造、Schema、checksumを検証します。
- ChatGPT、Claude、Gemini、Generic System Prompt、Local LLM向けに、minimal / standard / full / work / casualの内容プリセットを組み合わせられます。
- 文字数、UTF-8 bytes、推定トークンを表示します。上限超過時も内容を自動削除せず、除外候補だけを提示します。
- Web、外部AI、Persona Pack、JSONの出力前に公開範囲を確認できます。`never_export`は常に除外し、`confidential`を含める操作は強く確認します。

### 引っ越しテスト、提案箱、健診

- 移行テストをプロフィール内に保存し、質問票、JSON、Markdown、CSV等を生成できます。
- 外部サービスの回答を別ファイルとして記録し、10観点の人間評価、必須語・禁止語チェック、回答比較を行えます。
- AIが作成した`proposal.json`は、対象ID、Version、型、JSON Pointer、根拠を検証し、項目ごとに採用・保留・却下します。全採用にも確認が必要で、採用後も通常の保存までは正本を変更しません。
- 健診は必須項目、公開範囲、根拠、レビュー状態、古い情報源、一時情報、重複、矛盾候補等を確認します。結果は診断情報であり、自動修正しません。

### 作成、取り込み、保全

- 9段階の新規作成ウィザードと、用途別プリセット・サンプルを用意しています。完了後は未保存の通常編集画面へ進みます。
- JSONインポートはZod検証後に編集候補として開きます。同じ`profileId`がある場合は新規IDまたは既存更新候補を選びます。
- Markdown / テキスト取り込み補助は、原文を変更せず外部AI用の変換プロンプトを作ります。AI社員が返した完全なプロフィールJSONは同じ画面へそのまま貼り付け、JSONインポート確認へ進めます。コードブロック付きの` ```json `出力も読み取れます。既存プロフィールへの変更はproposal.jsonとして提案箱で人間が審査します。
- 変換用プロンプトでは`responsibilities.decisionCriteria`（判断基準）を必須抽出対象にしています。原文に明示がない場合も、価値観、行動原則、禁止事項、人間確認の境界から3〜8件の判断基準を整理し、根拠が弱いものは`要確認:`として残します。
- 貼り付けJSONが`schemaVersion: "1.4.0"`の場合、`profileId`、日時、fieldMetadata、migrationTests、proposalHistory、healthCheckSettings、migrationHistory等の管理用項目は不足時に補完します。本文項目の型違いなど補完できないものは、旧Schema移行エラーではなく1.4.0の検証エラーとして表示します。
- AI出力で`relationships`や`sources`が文章配列になった場合は、取り込み時に標準オブジェクトへ変換します。`fieldMetadata`の`identity.name`のようなドット区切りキーも`/identity/name`形式へ補正します。
- AES-256-GCM + scryptの暗号化バックアップを、プロフィール単位またはワークスペース全体で作成できます。パスフレーズは保存しません。
- 暗号化バックアップは完全に復号・展開検証してから、新しい復元フォルダへ書き込みます。現在のワークスペースは上書きしません。
- ワークスペース診断は設定、権限、Schema、JSON、履歴、Pack checksum、重複ID、一時ファイル、絶対パス等を検査します。修復対象は選択式で、変更前に`backups/plain/`へ退避し、破損物を`quarantine/`へ隔離します。

## ワークスペース

```text
workspace/
├─ profiles/
│  └─ <profileId>/
│     ├─ profile.json              # Personaの正本
│     ├─ history/                  # 保存前の版
│     ├─ exports/                  # Markdown・サービス別生成物
│     ├─ packs/                    # Persona Pack
│     ├─ migration-tests/
│     │  ├─ test-set.json          # テストセットのスナップショット
│     │  └─ runs/                  # 移行テスト回答・評価
│     └─ proposals/
│        ├─ pending/               # 読み込んだ提案
│        ├─ reviewed/              # 採用を含む審査記録
│        └─ rejected/              # 全却下した審査記録
├─ knowledge/
│  ├─ sources/
│  │  └─ <sourceId>.json           # Knowledge Sourceの正本
│  ├─ history/                     # 保存前のKnowledge JSON
│  └─ exports/                     # Knowledge Markdown等の派生物
├─ templates/
│  ├─ markdown/
│  ├─ prompts/
│  └─ adapters/
├─ backups/
│  ├─ plain/                       # 手動・修復前バックアップ
│  └─ encrypted/                   # AES-256-GCM暗号化バックアップ
├─ migrations/                     # Schema変換前の元JSON
├─ quarantine/                     # 診断で隔離した破損物
└─ settings.json
```

アプリ固有領域には最後に選択したワークスペース位置だけを保存します。ワークスペース内の参照は相対パスを推奨します。JSONとMarkdownはUTF-8・LFで保存し、パスはNode.jsの`path` APIと持ち運び可能な区切りで扱います。

## Schema

### Persona Schema 1.4.0

本文を`value`オブジェクトで包まず、`fieldMetadata`がJSON Pointerごとの付随情報を管理します。

- `sourceType`: manual、ai_proposal、imported_json、imported_markdown、conversation_log、local_file、external_file、migrated、unknown
- `visibility`: public、internal、confidential、never_export
- `reviewStatus`: unreviewed、reviewed、approved、rejected、needs_review
- `migrationTests`: 移行後の再現性を人間が検査するテスト
- `proposalHistory`: 提案の採否・承認者・対象項目
- `healthCheckSettings`: 健診条件とtemporary情報の期限
- `migrationHistory`: Schema変換履歴

公式JSON Schemaは`schemas/`にあります。`npm run generate:schemas`でZod定義から再生成してください。

- `schemas/profile.schema.json`
- `schemas/proposal.schema.json`
- `schemas/persona-pack-manifest.schema.json`
- `schemas/migration-test.schema.json`
- `schemas/knowledge.schema.json`

入力済みの例は`samples/sample-profile.json`です。

### Knowledge Schema 1.0.0

Knowledge SourceはPersonaとは別の正本です。共通構造は以下を持ちます。

- `schemaVersion`: `1.0.0`
- `sourceId`: UUID
- `meta`: title、slug、contentType、category、status、visibility、createdAt、updatedAt等
- `usage`: Persona利用、ラウンジ利用、外部AI出力、Pack出力などの許可
- `content`: contentTypeごとの本文
- `changeLog`: 保存履歴

初期対応contentTypeは以下です。

- `company_profile`: 会社・プロジェクト概要
- `timeline`: 沿革・履歴
- `periodic_context`: 月次情報・現在情報
- `document`: 文書・ルール・原文保持

## 安全設計

- `nodeIntegration: false`、`contextIsolation: true`、sandbox有効
- RendererはNode.js APIを直接使用せず、preloadの限定APIとIPCだけを使用
- sandbox preloadはCommonJSとしてビルドし、ES Moduleとの読み込み方式不一致を防止
- RendererへContent Security Policyを設定し、script・接続・objectの読み込み元を制限
- ファイル識別子とワークスペース内パスを検証し、ディレクトリ脱出を拒否
- JSON・提案・manifestをZodで検証し、入力文字列をHTMLとして描画しない
- 正本保存は同一ディレクトリの一時ファイルから置換し、外部更新競合を検出
- AI提案は「提案 → 差分確認 → 人間の承認 → 通常保存」の順序を固定
- 外部AI API、クラウド、自動公開、外部コマンドを使用しない

ワークスペースには非公開情報が含まれます。端末暗号化、OSアカウント保護、安全な保管先を併用してください。パスフレーズを忘れた暗号化バックアップは復元できません。

## 品質確認

実装後に以下を実行し、すべて成功することを確認しています。

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run dist:mac
npm run dist:win
```

自動テストは21ファイル・105件です。加えて、配布前はビルド済みアプリを隔離したuser-dataで起動し、preload API、Reactルート、初期画面本文を実行時に確認してください。

白画面が発生した場合は、まず古いアプリが起動したままになっていないか確認し、完全終了後に最新のDMGまたはZIPから置き換えてください。開発時は`npm run build`後の`out/preload/index.js`がCommonJS形式になっていることを確認します。

## MacからWindowsへの移行

1. ワークスペース全体をUSB等でWindowsへコピーします。
2. Windows版アプリでそのフォルダを選択します。
3. 設定からワークスペース診断を実行します。
4. プロフィールとKnowledgeのSchema、Version、履歴、情報源の絶対パス警告を確認します。
5. 必要な生成物をWindows側で再出力し、引っ越しテストで再現性を人間が評価します。

`profileId`と安定IDは変更しません。OS固有の絶対パスだけは、移行先に合わせて手動で更新してください。

## 対象外

AI API連携、自動会話ログ解析、クラウド同期、アカウント・権限管理、同時編集、RAG、自動公開、自動アップデート、Worklineタスク管理、モバイル/Web版は対象外です。AIの回答品質やサービス固有の文字数上限は保証せず、人間が最終確認します。

## 主な構成

- `src/shared/`: Zod Schema、型、移行、差分、Knowledge、プライバシー、アダプター、提案、健診
- `src/main/`: ワークスペース、Persona/Knowledgeの原子的保存、履歴、Pack、暗号化、診断、限定IPC
- `src/preload/`: Rendererへ公開する最小API
- `src/renderer/`: 日本語UI、ウィザード、編集、審査、診断
- `scripts/generateSchemas.ts`: 公式Schemaとサンプル生成
- `src/**/*.test.ts`: Schema、保存、移行、差分、Knowledge、出力、暗号化、診断、互換性テスト
