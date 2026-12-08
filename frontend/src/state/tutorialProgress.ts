import { useCameoStore } from './useCameoStore'

const completed = new Set<string>()

function storageKey(scope: string, hint: string) {
  return `cameo-walkthrough:${scope}:${hint}`
}

export function shouldShowHint(scope: string, hint: string) {
  const key = storageKey(scope, hint)
  if (completed.has(key)) return false
  try {
    return localStorage.getItem(key) !== 'done'
  } catch {
    return true
  }
}

export function completeHint(scope: string, hint: string) {
  const key = storageKey(scope, hint)
  completed.add(key)
  try {
    localStorage.setItem(key, 'done')
  } catch {
    // Retain progress for this visit when browser storage is unavailable.
  }
}

export function resetHint(scope: string, hint: string) {
  const key = storageKey(scope, hint)
  completed.delete(key)
  try {
    localStorage.removeItem(key)
  } catch {
    // The in-memory state was already cleared.
  }
}

export const demoTutorialScope = 'demo:undefined:undefined'

export function useMemberTutorialScope() {
  return useCameoStore(state => state.session?.kind === 'live'
    ? `member:${state.session.memberId}` : demoTutorialScope)
}
