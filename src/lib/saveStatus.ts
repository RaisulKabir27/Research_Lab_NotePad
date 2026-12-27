import { isQuotaError } from './db'
import { createStore } from './store'

export interface SaveState {
  status: 'saved' | 'saving' | 'problem'
  message: string
}

export const saveState = createStore<SaveState>({ status: 'saved', message: '' })
let pending = 0
const idle = new Set<() => void>()

/** Run a write and show its progress in the save indicator. Rethrows, so callers can react. */
export async function save<T>(work: () => Promise<T>): Promise<T> {
  pending++
  saveState.set({ status: 'saving' })
  try {
    const result = await work()
    if (pending === 1) saveState.set({ status: 'saved', message: '' })
    return result
  } catch (e) {
    saveState.set({
      status: 'problem',
      message: isQuotaError(e)
        ? 'The iPad has no room left for ResearchLab. Make a backup now, then delete papers you no longer need.'
        : 'Your last change could not be saved. Make a backup now, then reopen the app.',
    })
    if (import.meta.env.DEV) console.error(e)
    throw e
  } finally {
    pending--
    if (pending === 0) {
      for (const fn of idle) fn()
      idle.clear()
    }
  }
}

export const whenSaved = () =>
  pending === 0 ? Promise.resolve() : new Promise<void>((resolve) => idle.add(resolve))
