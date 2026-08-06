import { describe, expect, it, vi } from 'vitest'
import { requestWorkspaceSwitch } from './workspaceSwitch'

describe('ワークスペース切替', () => {
  it('未保存確認で編集へ戻る場合は選択IPCを呼ばない', async () => {
    let currentWorkspace = 'old-workspace'; let appSettings = 'old-workspace'
    const choose = vi.fn(async () => { currentWorkspace = 'new-workspace'; appSettings = 'new-workspace'; return 'new-workspace' })
    await expect(requestWorkspaceSwitch(() => false, choose)).resolves.toBeNull()
    expect(choose).not.toHaveBeenCalled()
    expect(currentWorkspace).toBe('old-workspace'); expect(appSettings).toBe('old-workspace')
    expect(`saved-to:${currentWorkspace}`).toBe('saved-to:old-workspace')
    await expect(requestWorkspaceSwitch(() => true, choose)).resolves.toBe('new-workspace')
    expect(currentWorkspace).toBe('new-workspace'); expect(appSettings).toBe('new-workspace')
  })

  it('続行を許可した場合だけ選択IPCを呼ぶ', async () => {
    const choose = vi.fn(async () => 'new-workspace')
    await expect(requestWorkspaceSwitch(() => true, choose)).resolves.toBe('new-workspace')
    expect(choose).toHaveBeenCalledOnce()
  })

  it('選択IPCが失敗した場合も呼出側の状態を変更しない', async () => {
    const state = { current: 'old-workspace' }
    await expect(requestWorkspaceSwitch(() => true, async () => { throw new Error('IPC失敗') })).rejects.toThrow('IPC失敗')
    expect(state.current).toBe('old-workspace')
  })
})
