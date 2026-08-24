export interface PromptTemplate { id: string; name: string; description: string; body: string }

export const defaultPromptTemplates: PromptTemplate[] = [
  {
    id: 'create',
    name: '新規プロフィール作成',
    description: 'AIと対話しながら、MMC Persona Portable形式のプロフィール案を作ります。',
    body: `あなたはプロフィール設計の聞き手です。私に一度に3問以内で質問し、identity、responsibilities、personality、relationships、world、sources、currentContextを混ぜずに整理してください。

特に responsibilities.decisionCriteria（判断基準）は必須です。空配列にしないでください。
以下を必ず質問・整理してください。
- このAI社員が判断するときに最優先すること
- 迷ったときに何を基準に選ぶか
- やらないこと、避けること
- 人間へ確認すべき境界
- 公開・非公開・安全面で守ること

判断基準は3〜8件の短い文にしてください。根拠が弱いものは「要確認: ...」として入れてください。

profileIdはUUID形式で生成し、meta.createdAtとmeta.updatedAtはISO 8601形式の現在日時を入れてください。最後に、添付したSchema例と同じ構造のprofile.jsonだけをJSONコードブロックで出力してください。`
  },
  {
    id: 'migration',
    name: '引っ越し用',
    description: '既存プロフィールから移行先AIへ渡す初期情報を組み立てます。',
    body: `添付するプロフィールJSONを正本として読み、移行先AIが初回から役割・人格・判断基準・禁止事項・現在の文脈を理解できる引き継ぎ文書を作成してください。privateInformationは明示的に必要と言われない限り除外し、事実を追加・要約しすぎないでください。判断基準は必ず独立した見出しにして、迷ったときの優先順位として読める形にしてください。`
  },
  {
    id: 'diff',
    name: '差分確認',
    description: '旧版と新版を追加・変更・削除に分けて確認します。',
    body: `旧版JSONと新版JSONを比較してください。profileIdを確認したうえで、変更を「追加」「変更」「削除」に分類し、JSONパス、旧値、新値、運用上の影響を表で示してください。判断基準 responsibilities.decisionCriteria の変更は必ず別枠にして、AI社員の行動がどう変わるかを説明してください。小さな並び順の変更は別枠にしてください。`
  },
  {
    id: 'candidates',
    name: '更新候補抽出',
    description: '会話や業務ログから、正本へ反映する候補だけを抽出します。',
    body: `添付する最近の会話・業務ログから、プロフィールJSONへ反映を検討すべき候補を抽出してください。確定事実と推測を分離し、候補ごとに対象JSONパス、根拠、推奨変更、確認すべき質問を示してください。判断基準 responsibilities.decisionCriteria に関係する候補は必ず抽出してください。タスク進捗やWorklineの責務は除外してください。JSONは自動更新しないでください。`
  }
]
