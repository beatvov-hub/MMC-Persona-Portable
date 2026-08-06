import type { ReactNode } from 'react'
import type { StableTextItem } from '../shared/profile'

export function Field({ label, hint, children, wide = false }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={`field ${wide ? 'wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function TextField({ label, value, onChange, hint, multiline = false, type = 'text', wide = false }: {
  label: string; value: string; onChange: (value: string) => void; hint?: string; multiline?: boolean; type?: string; wide?: boolean
}) {
  return <Field label={label} hint={hint} wide={wide}>{multiline
    ? <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={5} />
    : <input type={type} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>
}

export function SelectField({ label, value, options, onChange }: { label: string; value: string; options: Record<string, string>; onChange: (value: string) => void }) {
  return <Field label={label}><select value={value} onChange={(e) => onChange(e.target.value)}>{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></Field>
}

export function ListEditor({ label, values, onChange, hint }: { label: string; values: string[]; onChange: (values: string[]) => void; hint?: string }) {
  const update = (index: number, value: string) => onChange(values.map((item, i) => i === index ? value : item))
  const move = (index: number, offset: number) => {
    const next = [...values]; const target = index + offset
    if (target < 0 || target >= values.length) return
    ;[next[index], next[target]] = [next[target]!, next[index]!]; onChange(next)
  }
  return <div className="list-field wide"><div className="list-heading"><span>{label}</span><button className="text-button" type="button" onClick={() => onChange([...values, ''])}>＋ 追加</button></div>
    {hint && <small>{hint}</small>}
    {!values.length && <div className="empty-inline">まだ登録されていません</div>}
    {values.map((value, index) => <div className="list-row" key={index}>
      <textarea rows={2} value={value} aria-label={`${label} ${index + 1}`} onChange={(e) => update(index, e.target.value)} />
      <div className="list-actions"><button type="button" aria-label="上へ" disabled={index === 0} onClick={() => move(index, -1)}>↑</button><button type="button" aria-label="下へ" disabled={index === values.length - 1} onClick={() => move(index, 1)}>↓</button><button className="danger-quiet" type="button" onClick={() => onChange(values.filter((_, i) => i !== index))}>削除</button></div>
    </div>)}</div>
}

export function StableListEditor({ label, values, onChange, hint }: { label: string; values: StableTextItem[]; onChange: (values: StableTextItem[]) => void; hint?: string }) {
  const update = (id: string, text: string) => onChange(values.map((item) => item.itemId === id ? { ...item, text } : item))
  const move = (index: number, offset: number) => { const next = [...values]; const target = index + offset; if (target < 0 || target >= values.length) return; [next[index], next[target]] = [next[target]!, next[index]!]; onChange(next) }
  return <div className="list-field wide"><div className="list-heading"><span>{label}</span><button className="text-button" type="button" onClick={() => onChange([...values, { itemId: crypto.randomUUID(), text: '' }])}>＋ 追加</button></div>{hint && <small>{hint}</small>}
    {!values.length && <div className="empty-inline">まだ登録されていません</div>}
    {values.map((item, index) => <div className="list-row" key={item.itemId}><textarea rows={2} value={item.text} aria-label={`${label} ${index + 1}`} onChange={(event) => update(item.itemId, event.target.value)} /><div className="list-actions"><button type="button" disabled={index === 0} onClick={() => move(index, -1)}>↑</button><button type="button" disabled={index === values.length - 1} onClick={() => move(index, 1)}>↓</button><button className="danger-quiet" type="button" onClick={() => onChange(values.filter((value) => value.itemId !== item.itemId))}>削除</button></div></div>)}
  </div>
}

export function Dialog({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}><section className={`dialog ${wide ? 'dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="閉じる">×</button></header>{children}</section></div>
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warning'; children: ReactNode }) {
  return <div className={`notice ${kind}`}>{children}</div>
}
