export async function requestWorkspaceSwitch<T>(
  canLeave: () => boolean,
  chooseWorkspace: () => Promise<T>
): Promise<T | null> {
  if (!canLeave()) return null
  return chooseWorkspace()
}
