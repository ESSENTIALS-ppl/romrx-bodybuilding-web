// Supabase persistence helpers for Wave 2 +Bodybuilding tables:
//   - public.bb_exercise_notes (pinned per-exercise cue / machine-setting notes)
//   - public.bb_custom_exercises (user-created Ready isolation exercises)
//   - public.bb_session_feedback (post-session pump & soreness check-in for MEV/MAV/MRV tuning)
//   - workout_sets CSV history fetch
// All helpers include graceful localStorage fallback when offline or unauthenticated.

import { supabase } from './supabase'
import {
  type CustomExerciseRow,
  type SessionFeedbackRow,
  type TrainingHistoryCsvRow,
} from './bbTop10'

const NOTES_LS_PREFIX = 'romrx.bb.exerciseNotes.v1.'
const CUSTOM_LS_PREFIX = 'romrx.bb.customExercises.v1.'
const FEEDBACK_LS_PREFIX = 'romrx.bb.sessionFeedback.v1.'

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeLS(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // storage is optional
  }
}

// ---------------------------------------------------------------------------
//  Pinned Per-Exercise Notes (public.bb_exercise_notes)
// ---------------------------------------------------------------------------

export async function loadAllPinnedExerciseNotes(userId: string): Promise<Record<string, string>> {
  const local = readLS<Record<string, string>>(NOTES_LS_PREFIX + userId, {})
  try {
    const { data, error } = await supabase
      .from('bb_exercise_notes')
      .select('exercise_key, note')
      .eq('user_id', userId)
    if (error || !data) return local
    const merged: Record<string, string> = { ...local }
    for (const row of data as Array<{ exercise_key: string; note: string }>) {
      merged[row.exercise_key] = row.note
    }
    writeLS(NOTES_LS_PREFIX + userId, merged)
    return merged
  } catch {
    return local
  }
}

export async function savePinnedExerciseNote(
  userId: string,
  exerciseKey: string,
  note: string,
): Promise<{ synced: boolean }> {
  const clean = note.trim()
  const local = readLS<Record<string, string>>(NOTES_LS_PREFIX + userId, {})
  local[exerciseKey] = clean
  writeLS(NOTES_LS_PREFIX + userId, local)
  try {
    const { error } = await supabase
      .from('bb_exercise_notes')
      .upsert(
        { user_id: userId, exercise_key: exerciseKey, note: clean },
        { onConflict: 'user_id,exercise_key' },
      )
    return { synced: !error }
  } catch {
    return { synced: false }
  }
}

// ---------------------------------------------------------------------------
//  Custom User-Created Exercises (public.bb_custom_exercises)
// ---------------------------------------------------------------------------

export async function listCustomExercises(userId: string): Promise<CustomExerciseRow[]> {
  const local = readLS<CustomExerciseRow[]>(CUSTOM_LS_PREFIX + userId, [])
  try {
    const { data, error } = await supabase
      .from('bb_custom_exercises')
      .select('id, user_id, name, muscle_group, equipment, notes, created_at, updated_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (error || !data) return local
    const rows = data as CustomExerciseRow[]
    writeLS(CUSTOM_LS_PREFIX + userId, rows)
    return rows
  } catch {
    return local
  }
}

export async function createCustomExercise(
  userId: string,
  input: { name: string; muscle_group: string; equipment: string; notes?: string | null },
): Promise<{ row: CustomExerciseRow; synced: boolean }> {
  const payload = {
    user_id: userId,
    name: input.name.trim(),
    muscle_group: input.muscle_group,
    equipment: input.equipment,
    notes: input.notes?.trim() || null,
  }
  try {
    const { data, error } = await supabase
      .from('bb_custom_exercises')
      .insert(payload)
      .select('id, user_id, name, muscle_group, equipment, notes, created_at, updated_at')
      .single()
    if (!error && data) {
      const created = data as CustomExerciseRow
      const local = readLS<CustomExerciseRow[]>(CUSTOM_LS_PREFIX + userId, [])
      writeLS(CUSTOM_LS_PREFIX + userId, [created, ...local.filter(r => r.id !== created.id)])
      return { row: created, synced: true }
    }
  } catch {
    // fall through to local save
  }
  const fallbackRow: CustomExerciseRow = {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    ...payload,
    created_at: new Date().toISOString(),
  }
  const local = readLS<CustomExerciseRow[]>(CUSTOM_LS_PREFIX + userId, [])
  writeLS(CUSTOM_LS_PREFIX + userId, [fallbackRow, ...local])
  return { row: fallbackRow, synced: false }
}

export async function deleteCustomExercise(userId: string, rawId: string): Promise<{ synced: boolean }> {
  const id = rawId.replace(/^custom:/, '')
  const local = readLS<CustomExerciseRow[]>(CUSTOM_LS_PREFIX + userId, [])
  writeLS(CUSTOM_LS_PREFIX + userId, local.filter(r => r.id !== id))
  try {
    const { error } = await supabase
      .from('bb_custom_exercises')
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
    return { synced: !error }
  } catch {
    return { synced: false }
  }
}

// ---------------------------------------------------------------------------
//  Post-Session Pump & Soreness Feedback (public.bb_session_feedback)
// ---------------------------------------------------------------------------

export async function listRecentSessionFeedback(
  userId: string,
  days = 14,
): Promise<SessionFeedbackRow[]> {
  const sinceDate = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10)
  const local = readLS<SessionFeedbackRow[]>(FEEDBACK_LS_PREFIX + userId, [])
    .filter(r => r.session_date >= sinceDate)
  try {
    const { data, error } = await supabase
      .from('bb_session_feedback')
      .select('id, session_date, muscle_group, pump_score, soreness_score')
      .eq('user_id', userId)
      .gte('session_date', sinceDate)
      .order('session_date', { ascending: false })
    if (error || !data) return local
    const rows = data as SessionFeedbackRow[]
    writeLS(FEEDBACK_LS_PREFIX + userId, rows)
    return rows
  } catch {
    return local
  }
}

export async function saveSessionFeedbackBatch(
  userId: string,
  entries: Array<{
    session_date: string
    muscle_group: string
    pump_score: 1 | 2 | 3 | 4 | 5
    soreness_score: 1 | 2 | 3 | 4 | 5
  }>,
): Promise<{ synced: boolean }> {
  if (entries.length === 0) return { synced: true }
  const local = readLS<SessionFeedbackRow[]>(FEEDBACK_LS_PREFIX + userId, [])
  const nextLocal = [...entries, ...local].slice(0, 100)
  writeLS(FEEDBACK_LS_PREFIX + userId, nextLocal)
  try {
    const rows = entries.map(e => ({ user_id: userId, ...e }))
    const { error } = await supabase.from('bb_session_feedback').insert(rows)
    return { synced: !error }
  } catch {
    return { synced: false }
  }
}

// ---------------------------------------------------------------------------
//  CSV Training History Fetch (workout_sets)
// ---------------------------------------------------------------------------

export async function fetchTrainingHistoryForCsv(
  userId: string,
  unit: 'lb' | 'kg' = 'lb',
): Promise<TrainingHistoryCsvRow[]> {
  const { data, error } = await supabase
    .from('workout_sets')
    .select('performed_at, exercise_name, set_index, weight_kg, reps, rir, notes, is_warmup, set_type')
    .eq('user_id', userId)
    .order('performed_at', { ascending: false })
    .limit(5000)

  if (error) throw error
  const rows = (data ?? []) as Array<{
    performed_at: string | null
    exercise_name: string | null
    set_index: number | null
    weight_kg: number | null
    reps: number | null
    rir: number | null
    notes: string | null
    is_warmup: boolean | null
    set_type: string | null
  }>

  return rows.map(r => {
    const tags: string[] = []
    if (r.is_warmup) tags.push('warmup')
    if (r.set_type && r.set_type !== 'straight') tags.push(r.set_type)
    const w = r.weight_kg == null
      ? ''
      : unit === 'lb'
        ? Math.round((r.weight_kg / 0.453592) * 10) / 10
        : Math.round(r.weight_kg * 10) / 10
    return {
      date: (r.performed_at ?? '').slice(0, 10),
      exercise: r.exercise_name ?? '',
      set: r.set_index ?? 1,
      weight: w,
      reps: r.reps ?? '',
      rir: r.rir ?? '',
      notes: r.notes ?? '',
      tags: tags.join(';'),
    }
  })
}
