import { supabase } from './supabase'
import { createOfflineSetQueue, type QueueTransport } from './offlineSetQueue'

const transport: QueueTransport = {
  async currentUserId() {
    const { data, error } = await supabase.auth.getSession()
    if (error) throw error
    return data.session?.user.id ?? null
  },

  async ensureWorkout(item) {
    const existing = await supabase.from('workouts').select('id')
      .eq('id', item.workoutId).eq('user_id', item.userId).maybeSingle()
    if (existing.error) return existing
    if (existing.data) return existing
    const inserted = await supabase.from('workouts').insert({
      id: item.workoutId,
      user_id: item.userId,
      sport: 'bodybuilding',
      name: item.workoutName,
      is_template: false,
      source_program: 'manual',
    }).select('id').single()
    if (inserted.error?.code === '23505') {
      const again = await supabase.from('workouts').select('id')
        .eq('id', item.workoutId).eq('user_id', item.userId).maybeSingle()
      if (again.data) return again
    }
    return inserted
  },

  async findSet(item, marker) {
    return await supabase.from('workout_sets').select('id')
      .eq('user_id', item.userId)
      .eq('workout_id', item.workoutId)
      .eq('notes', marker)
      .limit(1)
      .maybeSingle()
  },

  async logSet(item, marker) {
    return await supabase.rpc('log_set', {
      p_workout_id: item.workoutId,
      ...item.payload,
      p_notes: marker,
    })
  },

  async finalizeSet(item, setId) {
    return await supabase.from('workout_sets')
      .update({ notes: item.payload.p_notes, performed_at: item.queuedAt })
      .eq('id', setId)
      .eq('user_id', item.userId)
  },
}

export const workoutSetSync = createOfflineSetQueue(transport)
