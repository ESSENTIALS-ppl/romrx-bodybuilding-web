export interface QueueResponse<T = unknown> {
  data: T | null
  error: unknown
  status?: number
}

export interface SetPayload {
  p_exercise_id: null
  p_exercise_name: string
  p_set_index: number
  p_weight_kg: number
  p_reps: number
  p_rpe: number | null
  p_rir: number | null
  p_is_warmup: boolean
  p_notes: string | null
  p_technique_id: string | null
  p_set_type: 'straight' | 'superset' | 'dropset' | 'myorep'
}

export interface QueuedSet {
  id: string
  userId: string
  workoutId: string
  createWorkout: boolean
  workoutName: string
  scope: string
  exercise: { id: string; name: string; code: string; subcategory: string | null }
  payload: SetPayload
  queuedAt: string
  attempted: boolean
  confirmed?: SetConfirmation
}

export interface SetConfirmation {
  set_id: string
  pr?: boolean
  estimated_1rm_kg?: number | null
}

export interface QueueTransport {
  currentUserId(): Promise<string | null>
  ensureWorkout(item: QueuedSet): Promise<QueueResponse>
  findSet(item: QueuedSet, marker: string): Promise<QueueResponse<{ id: string }>>
  logSet(item: QueuedSet, marker: string): Promise<QueueResponse<SetConfirmation>>
  finalizeSet(item: QueuedSet, setId: string): Promise<QueueResponse>
}

export interface QueueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface FlushResult {
  confirmed: Record<string, SetConfirmation>
  pending: number
  error: unknown
  networkError: boolean
}

export const OFFLINE_QUEUE_EVENT = 'romrx:bb-offline-sets'
const PREFIX = 'romrx.bb.offlineSets.v1.'

export function isNetworkError(error: unknown, status?: number): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (status === 0 || status === 408 || status === 429 || (status !== undefined && status >= 500)) return true
  if (!error) return false
  const e = error as { message?: string; name?: string; code?: string }
  const text = [e.name, e.message, typeof error === 'string' ? error : ''].filter(Boolean).join(' ')
  return /failed to fetch|fetch failed|networkerror|network error|network request failed|load failed|internet connection|offline|timed out|timeout|aborterror|err_network|err_internet/i.test(text)
}

export function newLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 3) | 8).toString(16)
  })
}

export function createOfflineSetQueue(
  transport: QueueTransport,
  getStorage: () => QueueStorage = () => window.localStorage,
  isOnline: () => boolean = () => typeof navigator === 'undefined' || navigator.onLine !== false,
) {
  const key = (userId: string) => PREFIX + userId
  const createdWorkouts = new Set<string>()
  const listeners = new Set<(userId: string, result?: FlushResult) => void>()
  let chain: Promise<unknown> = Promise.resolve()

  function notify(userId: string, result?: FlushResult) {
    for (const l of listeners) l(userId, result)
  }

  function list(userId: string): QueuedSet[] {
    const raw = getStorage().getItem(key(userId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('Could not read saved offline sets.')
    return (parsed as QueuedSet[]).filter(item => item && item.userId === userId)
  }

  function store(userId: string, items: QueuedSet[]) {
    if (items.length === 0) getStorage().removeItem(key(userId))
    else getStorage().setItem(key(userId), JSON.stringify(items))
  }

  function enqueue(item: QueuedSet) {
    const items = list(item.userId)
    if (!items.some(i => i.id === item.id)) items.push(item)
    store(item.userId, items)
    notify(item.userId)
  }

  function remove(userId: string, id: string) {
    store(userId, list(userId).filter(i => i.id !== id))
  }

  function markAttempted(item: QueuedSet) {
    const items = list(item.userId)
    store(item.userId, items.map(i => i.id === item.id ? { ...i, attempted: true } : i))
  }

  function exclusive<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      if (typeof navigator !== 'undefined' && navigator.locks) {
        return await navigator.locks.request(PREFIX + userId, fn)
      }
      return await fn()
    }
    const next = chain.then(run, run)
    chain = next.catch(() => undefined)
    return next
  }

  class SyncError extends Error {
    original: unknown
    network: boolean
    constructor(original: unknown, network: boolean) {
      super('Workout set sync failed')
      this.original = original
      this.network = network
    }
  }

  function check<T>(r: QueueResponse<T>): T | null {
    if (r.error) throw new SyncError(r.error, isNetworkError(r.error, r.status))
    return r.data
  }

  async function send(item: QueuedSet): Promise<SetConfirmation> {
    const marker = 'romrx-sync:' + item.id
    if (item.createWorkout && !createdWorkouts.has(item.workoutId)) {
      check(await transport.ensureWorkout(item))
      createdWorkouts.add(item.workoutId)
    }

    if (item.confirmed?.set_id) {
      try { await transport.finalizeSet(item, item.confirmed.set_id) } catch { /* already confirmed */ }
      return item.confirmed
    }

    // A previous request may have reached the server before the connection dropped.
    if (item.attempted) {
      const existing = check(await transport.findSet(item, marker))
      if (existing?.id) {
        await transport.finalizeSet(item, existing.id).catch(() => undefined)
        return { set_id: existing.id }
      }
    }

    markAttempted(item)
    const result = check(await transport.logSet(item, marker))
    if (!result || !result.set_id) throw new SyncError(new Error('Server did not confirm this set.'), false)
    // Record confirmation locally before clearing the server-side sync marker.
    store(item.userId, list(item.userId).map(i => i.id === item.id ? { ...i, confirmed: result } : i))
    // The set is confirmed. Preserve the time it was performed and remove the sync marker.
    try {
      await transport.finalizeSet(item, result.set_id)
    } catch {
      // The confirmed set must not be sent again just because metadata cleanup failed.
    }
    return result
  }

  async function runFlush(userId: string): Promise<FlushResult> {
    const result: FlushResult = { confirmed: {}, pending: 0, error: null, networkError: false }
    try {
      if (list(userId).length > 0 && isOnline()) {
        const current = await transport.currentUserId()
        if (current === userId) {
          const attemptedThisRun = new Set<string>()
          while (isOnline()) {
            const item = list(userId).find(i => !attemptedThisRun.has(i.id))
            if (!item) break
            attemptedThisRun.add(item.id)
            if (await transport.currentUserId() !== userId) break
            const confirmation = await send(item)
            remove(userId, item.id)
            result.confirmed[item.id] = confirmation
          }
        }
      }
    } catch (e) {
      if (e instanceof SyncError) {
        result.error = e.original
        result.networkError = e.network
      } else {
        result.error = e
        result.networkError = isNetworkError(e)
      }
    }
    result.pending = list(userId).length
    notify(userId, result)
    return result
  }

  function flush(userId: string): Promise<FlushResult> {
    return exclusive(userId, () => runFlush(userId))
  }

  async function save(item: QueuedSet): Promise<{
    status: 'saved' | 'queued' | 'failed'
    confirmation?: SetConfirmation
    error?: unknown
  }> {
    return exclusive(item.userId, async () => {
      enqueue(item)
      if (!isOnline()) return { status: 'queued' as const }
      const result = await runFlush(item.userId)
      const confirmation = result.confirmed[item.id]
      if (confirmation) return { status: 'saved' as const, confirmation }
      const remaining = list(item.userId).find(i => i.id === item.id)
      if (remaining && result.error && !result.networkError) {
        // A definite rejection of this new set: let the user correct and retry it.
        // Keep it if an earlier queued set blocked the queue.
        const first = list(item.userId)[0]
        if (first?.id === item.id) {
          remove(item.userId, item.id)
          notify(item.userId)
          return { status: 'failed' as const, error: result.error }
        }
      }
      return { status: 'queued' as const, error: result.error }
    })
  }

  function subscribe(listener: (userId: string, result?: FlushResult) => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function startAutoSync(userId: string): () => void {
    const sync = () => {
      if (isOnline()) void flush(userId).catch(() => undefined)
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === key(userId)) notify(userId)
    }
    window.addEventListener('online', sync)
    window.addEventListener('storage', onStorage)
    sync()
    const timer = window.setInterval(() => {
      try {
        if (list(userId).length > 0) sync()
      } catch { /* leave stored data untouched */ }
    }, 30000)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('storage', onStorage)
      window.clearInterval(timer)
    }
  }

  return { list, enqueue, flush, save, subscribe, startAutoSync }
}
