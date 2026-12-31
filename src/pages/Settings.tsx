import { useState, useEffect, useRef } from 'react'
import { CANCELLATION_COPY } from '../lib/cancellation'
import { BASE_ASSESSMENT_HREF } from '../lib/baseAssessment'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useProfile } from '../hooks/useProfile'
import type { Assessment } from '../hooks/useProfile'
import { supabase } from '../lib/supabase'
import { reminderStateFromRow, saveReminderChanges, REMINDER_MARKER_COLUMNS, NO_REMINDERS, type ReminderState } from '../lib/reminderOptIn'
import { loadDeletionStatus, DELETION_STATUS_COPY, type DeletionStatus } from '../lib/deletionStatus'
import { requestMyDataExport, saveJsonDownload, exportErrorCopy, EXPORT_BUTTON_LABEL } from '../lib/exportMyData'
import { buildTrainingHistoryCsv, downloadCsvFile } from '../lib/bbTop10'
import { fetchTrainingHistoryForCsv } from '../lib/bbSupabaseExtras'
import { localDateISO } from '../lib/dates'
import {
  requestAccountDeletion, deletionErrorCopy, DELETION_BUTTON_LABEL, DELETION_SUCCESS_COPY,
} from '../lib/accountDeletionRequest'
import {
  Save, Loader2, ExternalLink, Mail, HelpCircle,
  LogOut, Trash2, ChevronRight, ClipboardList, TrendingUp,
  UserCheck, UserX, School, KeyRound, CheckCircle2, Bell, MessageSquarePlus,
} from 'lucide-react'
import { bbTierLabel, cn } from '../lib/utils'
import { FeedbackWidget } from '../components/FeedbackWidget'
import { useHipFlexCutover } from '../lib/hipFlexCutover'
import { computePRS, readinessBand } from '../lib/readiness'
import { BAND_FULL } from '../lib/mobilityBands'

const BB_TIERS = ['beginner', 'intermediate', 'advanced'] as const
type BBTier = typeof BB_TIERS[number]
const SIDES = ['right', 'left']

// ── PRS helpers: computePRS is shared in ../lib/readiness (hip flexion is not in the score) ──
function getPRSTier(a: object) {
  // FG-37 J1: Base bands (Steady / Building / Needs focus) from the same worst-joint rule as Base mobilityBands.ts
  const band = readinessBand(a)
  if (band === 3) return { label: BAND_FULL[3],      color: 'text-miami',        bg: 'bg-miami-light' }
  if (band === 2) return { label: BAND_FULL[2], color: 'text-yellow-tier', bg: 'bg-yellow-tier-bg' }
  return { label: BAND_FULL[1],    color: 'text-red-tier',    bg: 'bg-red-tier-bg' }
}

// ── Section wrapper ───────────────────────────────────────────────────────────
function Section({
  title, icon, children,
}: {
  title: string
  icon?: React.ReactNode
  children: React.ReactNode
}) {
  return (      <div className="card space-y-5 sm:p-6">
    <div className="flex items-center gap-2">
      {icon && <span className="text-charcoal-light">{icon}</span>}
      <h2 className="font-sans text-base font-semibold text-charcoal">{title}</h2>
      </div>
      {children}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
import { CoachSettings } from './CoachSettings'
import { Disclosure, DisclosureSummary } from '../components/DisclosureChevron'

// Router: coaches get CoachSettings, athletes get AthleteSettings
// MUST be a separate component so hook call order is never violated
const SHOW_NOTIFICATIONS = false
// FG-12: browser push toggle stays hidden until a push sender exists and VITE_VAPID_PUBLIC_KEY is set.
const SHOW_PUSH = false
// FG-13: "Export my data" stays hidden until the export-my-data function flag is on and Jim approves the wording.
const SHOW_EXPORT_MY_DATA = false
// FG-21: show the deletion request status (new copy, NEEDS JIM WORDING). Off: nothing is read or shown.
const SHOW_DELETION_STATUS = false

export function Settings() {
  useHipFlexCutover() // re-render when the FG-36 cutover is read
  const { user } = useAuth()
  const isCoach = user?.user_metadata?.portal_role === 'coach' ||
                  (user?.app_metadata as Record<string,string> | undefined)?.portal_role === 'coach'
  if (isCoach) return <CoachSettings />
  return <AthleteSettings />
}

function AthleteSettings() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { profile, assessment, loading } = useProfile(user?.id)

  // ── Profile fields ──
  const [fullName, setFullName]         = useState('')
  const [belt, setBelt]                 = useState('')
  const [bbTier, setBbTier]             = useState<BBTier | ''>('')
  const [originalBbTier, setOriginalBbTier] = useState<BBTier | ''>('')
  const [bbTierSaving, setBbTierSaving] = useState(false)
  const [bbTierErr, setBbTierErr]       = useState<string | null>(null)
  const [originalBelt, setOriginalBelt] = useState('')
  const [dominantSide, setDominantSide] = useState('right')
  const [saving, setSaving]             = useState(false)
  const [saved, setSaved]               = useState(false)
  const [saveErr, setSaveErr]           = useState<string | null>(null)
  const [recomputing, setRecomputing]   = useState(false)

  // ── Gym connection ──
  const [gymName, setGymName]     = useState('')
  const [gymSaving, setGymSaving] = useState(false)
  const [gymSaved, setGymSaved]   = useState(false)
  const [gymErr, setGymErr]       = useState<string | null>(null)

  // ── Coach connection ──
  const [coachEmail, setCoachEmail]         = useState('')
  const [currentCoach, setCurrentCoach]     = useState<{ id: string; full_name: string | null; email: string } | null>(null)
  const [coachLoading, setCoachLoading]     = useState(false)
  const [coachSearching, setCoachSearching] = useState(false)
  const [coachMsg, setCoachMsg]             = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [pendingCoach, setPendingCoach]     = useState<{ id: string; full_name: string | null; email: string } | null>(null)

  // ── Subscription ──
  const [subExpiry, setSubExpiry]         = useState<string | null>(null)
  const [portalLoading, setPortalLoading] = useState(false)

  // ── Assessment history ──
  const [assessments, setAssessments] = useState<Assessment[]>([])
  const [asLoading, setAsLoading]     = useState(true)

  // ── Password reset ──
  const [newPassword, setNewPassword]     = useState('')
  const [confirmPw, setConfirmPw]         = useState('')
  const [pwSaving, setPwSaving]           = useState(false)
  const [pwMsg, setPwMsg]                 = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // ── Notification preferences ──
  const [notifLoading, setNotifLoading]       = useState(false)
  const [notifSaving, setNotifSaving]         = useState(false)
  const [notifSaved, setNotifSaved]           = useState(false)
  const [notifErr, setNotifErr]               = useState<string | null>(null)
  const [emailReminders, setEmailReminders]   = useState(false)
  const [pushReminders, setPushReminders]     = useState(false)
  const [reminderTime, setReminderTime]       = useState('08:00')
  const [pushLoading, setPushLoading]         = useState(false)
  const [retestReminders, setRetestReminders] = useState(false)
  const [weeklyDigest, setWeeklyDigest]       = useState(false)
  const [exportBusy, setExportBusy]           = useState(false)
  const [exportErr, setExportErr]             = useState<string | null>(null)
  const [csvBusy, setCsvBusy]                 = useState(false)
  const [csvMsg, setCsvMsg]                   = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [pushMsg, setPushMsg]                 = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  // ── Delete modal ──
  const [showDelete, setShowDelete] = useState(false)
  const [deleteText, setDeleteText] = useState('')
  const [deleting, setDeleting]     = useState(false)
  const [deleteDone, setDeleteDone] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteInFlight = useRef(false)
  const [deletionStatus, setDeletionStatus] = useState<DeletionStatus | null>(null)
  // What the database holds for the three reminder switches (ON = toggle AND server-set opt-in marker). Save only calls set_reminder_opt_in for switches that changed.
  const reminderBaseline = useRef<ReminderState>(NO_REMINDERS)

  // ── Sync profile → local state ──
  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name ?? '')
      const b = profile.belt ?? 'white'
      const t = (profile.active_bb_tier ?? '') as BBTier | ''
      setBbTier(t)
      setOriginalBbTier(t)
      setBelt(b)
      setOriginalBelt(b)
    }
  }, [profile])

  // ── Load athlete data + sub expiry + assessments ──
  useEffect(() => {
    if (!user) return
    async function loadData() {
      // Athlete row
      const { data: athlete } = await supabase
        .from('athletes')
        .select('dominant_side, gym_name, coach_id')
        .eq('user_id', user!.id)
        .single()
      if (athlete) {
        setDominantSide(athlete.dominant_side ?? 'right')
        setGymName(athlete.gym_name ?? '')

        // Load linked coach via SECURITY DEFINER RPC (bypasses RLS on users table)
        if (athlete.coach_id) {
          setCoachLoading(true)
          const { data: coachData } = await supabase.rpc('get_my_coach')
          if (coachData) setCurrentCoach({ id: coachData.id, full_name: coachData.full_name, email: coachData.email })
          setCoachLoading(false)
        }
      }

      // Subscription expiry
      const { data: userData } = await supabase
        .from('users')
        .select('subscription_expiry')
        .eq('id', user!.id)
        .single()
      if (userData?.subscription_expiry) setSubExpiry(userData.subscription_expiry)

      // All assessments newest-first
      setAsLoading(true)
      const { data: asmts } = await supabase
        .from('assessments')
        .select('*')
        .eq('user_id', user!.id)
        .order('assessed_at', { ascending: false })
      setAssessments((asmts as Assessment[]) ?? [])
      setAsLoading(false)
    }
    loadData()
  }, [user])

  // ── Load notification preferences on mount ──
  useEffect(() => {
    if (!user) return
    async function loadNotifPrefs() {
      setNotifLoading(true)
      const { data, error } = await supabase
        .from('notification_preferences')
        .select(`email_reminders, push_reminders, reminder_time, timezone, retest_reminders, weekly_digest, ${REMINDER_MARKER_COLUMNS}`)
        .eq('user_id', user!.id)
        .maybeSingle()
      if (error) {
        // Could not read the saved settings: change nothing (never write defaults over settings we could not read).
        setNotifErr('Could not load your reminder settings.')
      } else if (data) {
        const shown = reminderStateFromRow(data)
        reminderBaseline.current = shown
        setEmailReminders(shown.protocol)
        setPushReminders(data.push_reminders ?? false)
        setReminderTime(data.reminder_time ?? '08:00')
        setRetestReminders(shown.retest)
        setWeeklyDigest(shown.digest)
      } else {
        // First load - upsert defaults
        await supabase.from('notification_preferences').upsert(
          {
            user_id: user!.id,
            email_reminders: false,
            push_reminders: false,
            reminder_time: '08:00',
            retest_reminders: true,
            weekly_digest: false,
            timezone: browserTimezone,
          },
          { onConflict: 'user_id' }
        )
      }
      setNotifLoading(false)
    }
    loadNotifPrefs()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  // ── FG-21: deletion request status (only when SHOW_DELETION_STATUS) ──
  useEffect(() => {
    if (!SHOW_DELETION_STATUS || !user) return
    let live = true
    loadDeletionStatus((t) => supabase.from(t) as never).then((s) => { if (live) setDeletionStatus(s) })
    return () => { live = false }
  }, [user, deleteDone])

  // ── Save notification settings ──
  const handleSaveNotifications = async () => {
    if (!user) return
    setNotifSaving(true)
    setNotifErr(null)
    // The three email reminder switches are NOT part of this upsert: a plain save can never opt anyone in. They go through set_reminder_opt_in (below).
    const { error } = await supabase
      .from('notification_preferences')
      .upsert(
        {
          user_id: user.id,
          push_reminders: pushReminders,
          reminder_time: reminderTime,
          timezone: browserTimezone,
        },
        { onConflict: 'user_id' }
      )
    let failure: string | null = error ? error.message : null
    if (!failure) {
      const r = await saveReminderChanges(
        (fn, args) => supabase.rpc(fn, args),
        reminderBaseline.current,
        { retest: retestReminders, protocol: emailReminders, digest: weeklyDigest },
      )
      reminderBaseline.current = r.applied
      if (!r.ok) failure = r.message
    }
    setNotifSaving(false)
    if (failure) {
      setNotifErr(failure)
    } else {
      setNotifSaved(true)
      setTimeout(() => setNotifSaved(false), 2500)
    }
  }

  // ── Enable push notifications ──
  const handleEnablePush = async () => {
    if (!user) return
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setPushMsg({ type: 'err', text: 'Push notifications are not supported in this browser.' })
      return
    }
    setPushLoading(true)
    setPushMsg(null)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushMsg({ type: 'err', text: 'Notification permission denied.' })
        setPushLoading(false)
        return
      }
      const registration = await navigator.serviceWorker.ready
      // VAPID public key - replace with your actual key from vapidkeys.com
      const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY ?? ''
      if (!VAPID_PUBLIC_KEY) {
        setPushMsg({ type: 'err', text: 'VAPID public key not configured. Set VITE_VAPID_PUBLIC_KEY in .env.' })
        setPushLoading(false)
        return
      }
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: VAPID_PUBLIC_KEY,
      })
      const { error } = await supabase.functions.invoke('save-push-subscription', {
        body: { subscription: subscription.toJSON() },
      })
      if (error) throw error
      setPushReminders(true)
      setPushMsg({ type: 'ok', text: 'Push notifications enabled!' })
      setTimeout(() => setPushMsg(null), 4000)
    } catch (err) {
      setPushMsg({ type: 'err', text: String(err) })
    } finally {
      setPushLoading(false)
    }
  }

  // ── 1-Click CSV Training History Export ──
  const handleExportCsv = async () => {
    if (!user?.id) return
    setCsvBusy(true)
    setCsvMsg(null)
    try {
      const rows = await fetchTrainingHistoryForCsv(user.id, 'lb')
      const csv = buildTrainingHistoryCsv(rows)
      downloadCsvFile(`romrx-bodybuilding-training-history-${localDateISO()}.csv`, csv)
      setCsvMsg({
        type: 'ok',
        text: rows.length > 0
          ? `Exported ${rows.length} logged ${rows.length === 1 ? 'set' : 'sets'} to CSV.`
          : 'Exported CSV header (no logged sets yet).',
      })
    } catch {
      setCsvMsg({ type: 'err', text: 'Could not export training history right now. Please try again.' })
    } finally {
      setCsvBusy(false)
    }
  }

  // ── Export my data (FG-13, hidden behind SHOW_EXPORT_MY_DATA) ──
  const handleExportMyData = async () => {
    setExportBusy(true)
    setExportErr(null)
    const r = await requestMyDataExport((name, opts) => supabase.functions.invoke(name, opts))
    if (r.ok) saveJsonDownload(r.filename, r.json)
    else setExportErr(exportErrorCopy(r.reason))
    setExportBusy(false)
  }

  // ── Save profile (SECURITY DEFINER RPC - bypasses RLS) ──
  const handleSaveProfile = async () => {
    if (!user) return
    setSaving(true)
    setSaveErr(null)
    const { data, error } = await supabase.rpc('save_my_profile', {
      p_full_name:     fullName,
      p_belt:          belt,
      p_dominant_side: dominantSide,
    })
    setSaving(false)
    if (error || data?.ok === false) {
      setSaveErr(error?.message ?? data?.error ?? 'Save failed. Try again.')
      return
    }
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)

    // Belt changed + user has an assessment - recompute technique eligibility
    if (belt !== originalBelt && assessment) {
      setRecomputing(true)
      try {
        await supabase.functions.invoke('compute-tiers', {
          body: { record: assessment },
        })
      } catch (e) {
        console.error('Recompute error', e)
      } finally {
        setRecomputing(false)
        setOriginalBelt(belt)
      }
    } else {
      setOriginalBelt(belt)
    }
  }

  // ── Save gym (SECURITY DEFINER RPC) ──
  const handleSaveGym = async () => {
    if (!user) return
    setGymSaving(true)
    setGymErr(null)
    const { data, error } = await supabase.rpc('save_my_gym', { p_gym_name: gymName })
    setGymSaving(false)
    if (error || data?.ok === false) {
      setGymErr(error?.message ?? data?.error ?? 'Save failed. Try again.')
      return
    }
    setGymSaved(true)
    setTimeout(() => setGymSaved(false), 2500)
  }

  // ── Connect coach by email ──
  const handleConnectCoach = async () => {
    if (!user || !coachEmail.trim()) return
    setCoachSearching(true)
    setCoachMsg(null)
    // SECURITY DEFINER RPC bypasses RLS so athletes can look up coach emails
    const { data, error } = await supabase.rpc('find_coach_by_email', { p_email: coachEmail.trim() })
    if (error || !data?.found) {
      const msg = data?.reason === 'coach_row_missing'
        ? 'Coach account found but not fully set up. Ask them to complete their signup at romrxbodybuilding.com/signup/coach.'
        : 'No coach account found with that email. Ask them to sign up at romrxbodybuilding.com/signup/coach.'
      setCoachMsg({ type: 'err', text: msg })
      setCoachSearching(false)
      return
    }
    // Show consent confirmation before saving
    setPendingCoach({ id: data.coach_id, full_name: data.full_name, email: data.email })
    setCoachSearching(false)
  }

  // ── Confirm coach connection after consent ──
  const handleConfirmCoach = async () => {
    if (!user || !pendingCoach) return
    await supabase.from('athletes').update({ coach_id: pendingCoach.id }).eq('user_id', user.id)
    setCurrentCoach(pendingCoach)
    setPendingCoach(null)
    setCoachEmail('')
    setCoachMsg({ type: 'ok', text: `Connected to ${pendingCoach.full_name ?? pendingCoach.email}.` })
    setTimeout(() => setCoachMsg(null), 4000)
  }

  // ── Disconnect coach ──
  const handleDisconnectCoach = async () => {
    if (!user) return
    await supabase.from('athletes').update({ coach_id: null }).eq('user_id', user.id)
    setCurrentCoach(null)
    setCoachMsg({ type: 'ok', text: 'Coach disconnected.' })
    setTimeout(() => setCoachMsg(null), 3000)
  }

  // ── Stripe portal ──
  const handleManageSub = async () => {
    setPortalLoading(true)
    try {
      const { data, error } = await supabase.functions.invoke('create-portal-session', {
        body: { return_url: window.location.href },
      })
      if (error) throw error
      if (data?.url) window.location.href = data.url
    } catch (e) {
      console.error('Stripe portal error', e)
    } finally {
      setPortalLoading(false)
    }
  }

  // ── Change password ──
  const handleChangePassword = async () => {
    setPwMsg(null)
    if (!newPassword || newPassword.length < 8) {
      setPwMsg({ type: 'err', text: 'Password must be at least 8 characters.' })
      return
    }
    if (newPassword !== confirmPw) {
      setPwMsg({ type: 'err', text: 'Passwords do not match.' })
      return
    }
    setPwSaving(true)
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    setPwSaving(false)
    if (error) {
      setPwMsg({ type: 'err', text: error.message })
    } else {
      setNewPassword('')
      setConfirmPw('')
      setPwMsg({ type: 'ok', text: 'Password updated.' })
      setTimeout(() => setPwMsg(null), 4000)
    }
  }

  // ── Sign out ──
  const handleSignOut = async () => {
    await supabase.auth.signOut()
    navigate('/login')
  }

  // ── Request account deletion ──
  // Emails privacy@romrx.io via the request-account-deletion edge function.
  // Nothing is deleted or canceled here (the old athlete-row delete and
  // subscription cancel were removed, FG-01). User stays signed in.
  const handleDelete = async () => {
    if (!user || deleteText !== 'DELETE' || deleteDone || deleteInFlight.current) return
    deleteInFlight.current = true
    setDeleting(true)
    setDeleteError(null)
    try {
      const result = await requestAccountDeletion(
        (name, opts) => supabase.functions.invoke(name, opts),
        'romrxbodybuilding.com',
      )
      if (result.ok) setDeleteDone(true)
      else setDeleteError(deletionErrorCopy(result.reason))
    } finally {
      deleteInFlight.current = false
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-miami border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  const isActive = ['active', 'trialing'].includes(profile?.subscription_status ?? '')

  return (
    <>
      <div className="mx-auto w-full max-w-2xl space-y-6 pb-8">
        <h1 className="font-display font-bold text-3xl text-charcoal">Settings</h1>

        {/* ── PROFILE ── */}
        <Section title="Profile">
          <div>
            <label className="text-xs text-charcoal-light font-semibold uppercase tracking-wide block mb-1">
              Full Name
            </label>
            <input
              type="text"
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              placeholder="Your name"
              className="w-full rounded-xl border border-miami-light bg-surface px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-miami"
            />
          </div>

          <div>
            <p className="text-xs text-charcoal-light font-semibold uppercase tracking-wide mb-1">Email</p>
            <p className="text-sm text-charcoal">{profile?.email ?? user?.email}</p>
          </div>

          <div>
            <p className="text-xs text-charcoal-light font-semibold uppercase tracking-wide mb-2">Training Tier</p>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 border border-white/10 p-1" role="group" aria-label="Training Tier">
              {BB_TIERS.map(t => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={bbTier === t}
                  onClick={() => setBbTier(t)}
                  className={cn(
                    'min-h-[44px] min-w-0 px-1 sm:px-3 rounded-lg text-sm font-medium transition-colors',
                    bbTier === t
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-300 hover:bg-white/5 hover:text-white'
                  )}
                >
                  {bbTierLabel(t)}
                </button>
              ))}
            </div>
            <p className="text-sm text-charcoal-light mt-3">
              {bbTier === 'beginner' ? 'Beginner: full-body.'
                : bbTier === 'intermediate' ? 'Intermediate: upper/lower split.'
                : bbTier === 'advanced' ? 'Advanced: push/pull/legs + specialization.'
                : 'Choose a level to unlock workout templates and exercises.'}
            </p>
            {bbTier && bbTier !== originalBbTier && (
              <button
                onClick={async () => {
                  setBbTierSaving(true)
                  setBbTierErr(null)
                  const { data, error } = await supabase.rpc('set_my_bb_tier', { p_tier: bbTier })
                  setBbTierSaving(false)
                  if (error || data?.ok === false) {
                    setBbTierErr(error?.message ?? data?.error ?? 'Save failed')
                    return
                  }
                  setOriginalBbTier(bbTier)
                }}
                disabled={bbTierSaving}
                className="mt-3 btn-primary text-xs"
              >
                {bbTierSaving ? 'Saving…' : `Save tier: ${bbTierLabel(bbTier)}`}
              </button>
            )}
            {bbTierErr && <p className="text-xs text-red-tier mt-2">{bbTierErr}</p>}
          </div>

          <div>
            <p className="text-xs text-charcoal-light font-semibold uppercase tracking-wide mb-2">
              Dominant Side
            </p>
            <div className="flex gap-2">
              {SIDES.map(s => (
                <button
                  key={s}
                  onClick={() => setDominantSide(s)}
                  className={cn(
                    'min-h-[44px] px-4 py-1.5 rounded-lg text-sm font-medium capitalize transition-colors',
                    dominantSide === s
                      ? 'bg-zinc-100 text-zinc-950 border border-zinc-100'
                      : 'bg-surface text-zinc-300 border border-white/15 hover:bg-white/5'
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          {saveErr && (
            <p className="text-xs text-red-tier font-medium">{saveErr}</p>
          )}
          {recomputing && (
            <div className="flex items-center gap-2 text-xs text-charcoal-light">
              <Loader2 size={12} className="animate-spin text-miami" />
              Updating exercise library...
            </div>
          )}
          <button
            onClick={handleSaveProfile}
            disabled={saving || recomputing}
            className="btn-primary flex items-center gap-2"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            {saved ? 'Saved!' : 'Save Profile'}
          </button>
        </Section>

        {/* ── GYM CONNECTION ── */}
        <Section title="My Gym" icon={<School size={14} />}>
          <p className="text-xs text-charcoal-light -mt-2">
            Enter your gym name. This is independent of your coach.
          </p>

          <div>
            <label className="text-xs text-charcoal-light font-semibold uppercase tracking-wide block mb-1">
              Gym Name
            </label>
            <input
              type="text"
              value={gymName}
              onChange={e => setGymName(e.target.value)}
              placeholder="e.g. Gold's Gym Columbus"
              className="w-full rounded-xl border border-miami-light bg-surface px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-miami"
            />
          </div>

          {gymErr && (
            <p className="text-xs text-red-tier font-medium">{gymErr}</p>
          )}
          <button
            onClick={handleSaveGym}
            disabled={gymSaving}
            className="btn-secondary flex items-center gap-2"
          >
            {gymSaving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            {gymSaved ? 'Saved!' : 'Save Gym'}
          </button>
        </Section>

        {/* ── COACH CONNECTION ── */}
        <Section title="My Coach" icon={<UserCheck size={14} />}>
          <p className="text-xs text-charcoal-light -mt-2">
            Link to your coach directly by their email. Your coach does not need to be at the same gym.
          </p>

          {/* Connected coach card */}
          {coachLoading ? (
            <div className="flex items-center gap-2 py-2">
              <Loader2 size={14} className="animate-spin text-miami" />
              <span className="text-sm text-charcoal-light">Loading...</span>
            </div>
          ) : currentCoach ? (
            <div className="flex items-center justify-between rounded-xl bg-miami-light border border-miami/20 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-charcoal">
                  {currentCoach.full_name ?? currentCoach.email}
                </p>
                <p className="text-xs text-charcoal-light mt-0.5">{currentCoach.email}</p>
              </div>
              <button
                onClick={handleDisconnectCoach}
                className="flex items-center gap-1.5 text-xs font-semibold text-red-tier hover:underline"
              >
                <UserX size={13} />
                Remove
              </button>
            </div>
          ) : (
            <p className="text-sm text-charcoal-light italic">No coach connected yet.</p>
          )}

          {/* Pending coach consent banner */}
          {pendingCoach && (
            <div className="space-y-3 bg-miami-light border border-miami/20 rounded-xl px-4 py-3">
              <p className="text-sm text-charcoal leading-snug">
                Connecting to <span className="font-semibold">{pendingCoach.full_name ?? pendingCoach.email}</span> will allow them to view your full ROM data, exercise readiness, and training history. Continue?
              </p>
              <div className="flex gap-2">
                <button
                  onClick={handleConfirmCoach}
                  className="btn-primary text-xs px-4 py-2"
                >
                  Yes, connect
                </button>
                <button
                  onClick={() => setPendingCoach(null)}
                  className="text-xs px-4 py-2 rounded-xl border border-miami-light text-charcoal-light hover:bg-white transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Connect by email */}
          {!currentCoach && !pendingCoach && (
            <div className="space-y-2">
              <label className="text-xs text-charcoal-light font-semibold uppercase tracking-wide block">
                Connect by Coach Email
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  aria-label="Coach email"
                  value={coachEmail}
                  onChange={e => setCoachEmail(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleConnectCoach()}
                  placeholder="coach@example.com"
                  className="flex-1 min-w-0 w-full rounded-xl border border-miami-light bg-surface px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-miami"
                />
                <button
                  onClick={handleConnectCoach}
                  disabled={coachSearching || !coachEmail.trim()}
                  className="btn-primary flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  {coachSearching ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />}
                  Connect
                </button>
              </div>
              <p className="text-xs text-charcoal-light">
                Your coach must have a ROMRx Coach account. Send them to{' '}
                <a href="/signup/coach" className="text-miami hover:underline font-medium">
                  romrxbodybuilding.com/signup/coach
                </a>
              </p>
            </div>
          )}

          {/* Message */}
          {coachMsg && (
            <div className={cn(
              'flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium',
              coachMsg.type === 'ok'
                ? 'bg-miami-light text-miami'
                : 'bg-red-tier-bg text-red-tier'
            )}>
              {coachMsg.type === 'ok'
                ? <CheckCircle2 size={14} />
                : <span className="text-xs font-bold">!</span>
              }
              {coachMsg.text}
            </div>
          )}
        </Section>

        {/* ── SUBSCRIPTION ── */}
        <Section title="Subscription">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm text-charcoal-light">Plan</p>
              <span className="text-xs bg-miami-light text-miami font-semibold px-3 py-1 rounded-xl text-right capitalize">
                {!profile?.subscription_tier || profile.subscription_tier === 'free' ? 'Free until March 1, 2027, our beta launch trial period. Then $60, billed annually starting March 1, 2027, until you cancel.' : profile.subscription_tier}
              </span>
            </div>
            {(profile?.sports_enabled ?? []).includes('bodybuilding') && (
              <p className="text-xs text-charcoal-light">ROMRx +Bodybuilding is a separate product: $149/yr, renews yearly. Canceling Base also cancels it.</p>
            )}
            <p className="text-xs text-charcoal-light">{CANCELLATION_COPY}</p>

            <div className="flex items-center justify-between">
              <p className="text-sm text-charcoal-light">Status</p>
              <span className={cn(
                'text-xs font-semibold px-3 py-1 rounded-full capitalize',
                isActive
                  ? 'bg-green-tier-bg text-green-tier'
                  : 'bg-red-tier-bg text-red-tier'
              )}>
                {profile?.subscription_status ?? 'inactive'}
              </span>
            </div>

            {subExpiry && (
              <div className="flex items-center justify-between">
                <p className="text-sm text-charcoal-light">Renews</p>
                <p className="text-sm font-medium text-charcoal">
                  {new Date(subExpiry).toLocaleDateString('en-US', {
                    month: 'long', day: 'numeric', year: 'numeric',
                  })}
                </p>
              </div>
            )}
          </div>

          {isActive && (
            <button
              onClick={handleManageSub}
              disabled={portalLoading}
              className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
            >
              <span>Manage Subscription</span>
              {portalLoading
                ? <Loader2 size={15} className="animate-spin text-miami" />
                : <ExternalLink size={15} className="text-charcoal-light" />
              }
            </button>
          )}
        </Section>

        {/* ── ASSESSMENT HISTORY ── */}
        <Section title="Assessment History">
          <div className="flex items-center justify-between -mt-2 mb-1">
            <p className="text-xs text-charcoal-light">Your past ROM snapshots</p>
            <a href={BASE_ASSESSMENT_HREF} className="text-xs font-semibold text-miami hover:underline">
              + New Assessment
            </a>
          </div>

          {asLoading ? (
            <div className="flex justify-center py-6">
              <div className="w-5 h-5 border-2 border-miami border-t-transparent rounded-full animate-spin" />
            </div>
          ) : assessments.length === 0 ? (
            <div className="text-center py-6">
              <ClipboardList size={28} className="mx-auto text-charcoal-light mb-2" />
              <p className="text-sm text-charcoal-light mb-2">No assessments on file yet.</p>
              <a href={BASE_ASSESSMENT_HREF} className="inline-block text-sm font-semibold text-miami hover:underline">
                Take your first assessment
              </a>
            </div>
          ) : (
            <div className="divide-y divide-miami-light/60">
              {assessments.map((a, i) => {
                const prs  = computePRS(a)
                const tier = getPRSTier(a)
                return (
                  <div key={a.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3">
                      <div className={cn('w-10 h-10 rounded-full flex flex-col items-center justify-center shrink-0', tier.bg)}>
                        <span className={cn('font-display font-bold text-sm leading-none', tier.color)}>{prs}</span>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-charcoal">
                          {new Date(a.assessed_at).toLocaleDateString('en-US', {
                            month: 'short', day: 'numeric', year: 'numeric',
                          })}
                        </p>
                        <p className={cn('text-xs font-bold', tier.color)}>{tier.label}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {i === 0 && (
                        <span className="text-xs bg-miami-light text-miami px-2 py-0.5 rounded-full font-semibold">
                          Latest
                        </span>
                      )}
                      <a
                        href={BASE_ASSESSMENT_HREF}
                        className="flex items-center gap-1 text-xs font-semibold text-miami hover:underline"
                      >
                        <TrendingUp size={12} />
                        Retest
                      </a>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Section>

        {/* ── SUPPORT ── */}
        <Section title="Support">
          <div className="space-y-2 -mt-1">
            <a
              href="mailto:hello@romrx.io"
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
            >
              <Mail size={15} className="text-miami-text/70 shrink-0" />
              <span className="flex-1">
                Email us
                <span className="block text-xs text-charcoal-light font-normal mt-0.5">hello@romrx.io</span>
              </span>
              <ChevronRight size={14} className="text-charcoal-light" />
            </a>
            <a
              href="mailto:hello@romrx.io?subject=ROMRx%20Bodybuilding%20Question"
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
            >
              <HelpCircle size={15} className="text-miami-text/70 shrink-0" />
              <span className="flex-1">Questions and FAQ</span>
              <ChevronRight size={14} className="text-charcoal-light" />
            </a>
            <a
              href="https://romrx.io/legal"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
            >
              <ExternalLink size={15} className="text-miami-text/70 shrink-0" />
              <span className="flex-1">
                Terms of Service &amp; Privacy Policy
                <span className="block text-xs text-charcoal-light font-normal mt-0.5">romrx.io/legal</span>
              </span>
              <ChevronRight size={14} className="text-charcoal-light" />
            </a>
            <a
              href="https://romrx.io/legal#do-not-sell"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-surface border border-teal-light text-sm font-medium text-charcoal hover:bg-teal-light transition-colors"
            >
              <ExternalLink size={15} className="text-miami-text/70 shrink-0" />
              <span className="flex-1">
                Do Not Sell or Share My Personal Information
                <span className="block text-xs text-charcoal-light font-normal mt-0.5">romrx.io/legal#do-not-sell</span>
              </span>
              <ChevronRight size={14} className="text-charcoal-light" />
            </a>
          </div>
        </Section>

        {/* ── FEEDBACK ── */}
        <Section title="Feedback" icon={<MessageSquarePlus size={14} />}>
          <Disclosure className="disclosure">
            <DisclosureSummary inline className="btn-secondary inline-flex items-center gap-2 cursor-pointer">
              Send feedback
            </DisclosureSummary>
            <div className="mt-4 space-y-4">
              <p className="text-sm text-charcoal-light">
                Found a bug or have an idea? Tell us directly: it comes straight to the team.
              </p>
              <FeedbackWidget />
            </div>
          </Disclosure>
        </Section>

        {/* ── NOTIFICATIONS (hidden FG-04: no sender is live yet; restore when FG-09 to FG-12 ship) ── */}
        {SHOW_NOTIFICATIONS && (
        <Section title="Notifications" icon={<Bell size={14} />}>
          {notifLoading ? (
            <div className="flex items-center gap-2 py-2">
              <Loader2 size={14} className="animate-spin text-miami" />
              <span className="text-sm text-charcoal-light">Loading preferences...</span>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Timezone display */}
              <div className="flex items-center justify-between">
                <p className="text-xs text-charcoal-light font-semibold uppercase tracking-wide">Your Timezone</p>
                <span className="text-xs font-medium text-charcoal bg-miami-light px-2.5 py-1 rounded-full">
                  {browserTimezone}
                </span>
              </div>

              {/* Email reminders toggle */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-charcoal">Email reminders</p>
                    <p className="text-xs text-charcoal-light mt-0.5">
                      Get an email on protocol days (Mon/Thu/Sun, Tue/Fri, Wed/Sat)
                    </p>
                  </div>
                  <button
                    role="switch"
                    aria-checked={emailReminders}
                    onClick={() => setEmailReminders(v => !v)}
                    className={cn(
                      'relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-miami focus:ring-offset-2',
                      emailReminders ? 'bg-miami' : 'bg-charcoal-light/30'
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                        emailReminders ? 'translate-x-6' : 'translate-x-1'
                      )}
                    />
                  </button>
                </div>

                {/* Reminder time picker - shown when email reminders on */}
                {emailReminders && (
                  <div className="flex items-center gap-3 pl-1">
                    <label className="text-xs text-charcoal-light font-semibold uppercase tracking-wide whitespace-nowrap">
                      Reminder time
                    </label>
                    <input
                      type="time"
                      value={reminderTime}
                      onChange={e => setReminderTime(e.target.value)}
                      className="rounded-xl border border-miami-light bg-surface px-3 py-2 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-miami"
                    />
                    <span className="text-xs text-charcoal-light">({browserTimezone})</span>
                  </div>
                )}
              </div>

              {/* FG-09/FG-11 toggles. Copy reused from the Base app; NEEDS JIM WORDING review (Stacy). Hidden with SHOW_NOTIFICATIONS. */}
              {/* Retest reminders toggle */}
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-charcoal">Retest reminders</p>
                  <p className="text-xs text-charcoal-light mt-0.5">Prompt to retake your assessment every 42 days</p>
                </div>
                <button
                  role="switch"
                  aria-checked={retestReminders}
                  onClick={() => setRetestReminders(v => !v)}
                  className={cn(
                    'relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-miami focus:ring-offset-2',
                    retestReminders ? 'bg-miami' : 'bg-charcoal-light/30'
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                      retestReminders ? 'translate-x-6' : 'translate-x-1'
                    )}
                  />
                </button>
              </div>

              {/* Weekly progress digest toggle */}
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-charcoal">Weekly progress digest</p>
                  <p className="text-xs text-charcoal-light mt-0.5">Sunday summary of PRS trend and streak</p>
                </div>
                <button
                  role="switch"
                  aria-checked={weeklyDigest}
                  onClick={() => setWeeklyDigest(v => !v)}
                  className={cn(
                    'relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-miami focus:ring-offset-2',
                    weeklyDigest ? 'bg-miami' : 'bg-charcoal-light/30'
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                      weeklyDigest ? 'translate-x-6' : 'translate-x-1'
                    )}
                  />
                </button>
              </div>

              {/* Push notifications toggle (FG-12, hidden by SHOW_PUSH) */}
              {SHOW_PUSH && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-charcoal">Push notifications</p>
                    <p className="text-xs text-charcoal-light mt-0.5">
                      Browser push alerts on protocol days
                    </p>
                  </div>
                  <button
                    role="switch"
                    aria-checked={pushReminders}
                    onClick={() => {
                      if (!pushReminders) {
                        handleEnablePush()
                      } else {
                        setPushReminders(false)
                      }
                    }}
                    disabled={pushLoading}
                    className={cn(
                      'relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-miami focus:ring-offset-2 disabled:opacity-50',
                      pushReminders ? 'bg-miami' : 'bg-charcoal-light/30'
                    )}
                  >
                    {pushLoading ? (
                      <Loader2 size={12} className="animate-spin text-white mx-auto" />
                    ) : (
                      <span
                        className={cn(
                          'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                          pushReminders ? 'translate-x-6' : 'translate-x-1'
                        )}
                      />
                    )}
                  </button>
                </div>

                {pushMsg && (
                  <div className={cn(
                    'flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium',
                    pushMsg.type === 'ok'
                      ? 'bg-miami-light text-miami'
                      : 'bg-red-tier-bg text-red-tier'
                  )}>
                    {pushMsg.type === 'ok' ? <CheckCircle2 size={12} /> : <span className="font-bold">!</span>}
                    {pushMsg.text}
                  </div>
                )}
              </div>

              )}

              {/* Protocol schedule reference */}
              <div className="rounded-xl bg-surface border border-miami-light/60 px-4 py-3 space-y-1.5">
                <p className="text-xs font-semibold text-charcoal-light uppercase tracking-wide">Protocol Schedule</p>
                <div className="space-y-1">
                  {[
                    { days: 'Mon / Thu / Sun', protocol: 'Protocol 1' },
                    { days: 'Tue / Fri', protocol: 'Protocol 2' },
                    { days: 'Wed / Sat', protocol: 'Protocol 3' },
                  ].map(({ days, protocol }) => (
                    <div key={days} className="flex items-center justify-between">
                      <span className="text-xs text-charcoal-light">{days}</span>
                      <span className="text-xs font-semibold text-miami">{protocol}</span>
                    </div>
                  ))}
                </div>
              </div>

              {notifErr && (
                <p className="text-xs text-red-tier font-medium">{notifErr}</p>
              )}

              <button
                onClick={handleSaveNotifications}
                disabled={notifSaving}
                className="btn-primary flex items-center gap-2 disabled:opacity-50"
              >
                {notifSaving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                {notifSaved ? 'Saved!' : 'Save Notification Settings'}
              </button>
            </div>
          )}
        </Section>
        )}

        {/* ── ACCOUNT ── */}
        <Section title="Account">
          <div className="space-y-4 -mt-1">

            {/* Change password */}
            <div className="space-y-3">
              <p className="text-xs text-charcoal-light font-semibold uppercase tracking-wide flex items-center gap-1.5">
                <KeyRound size={12} />
                Change Password
              </p>
              <input
                type="password"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="New password"
                className="w-full rounded-xl border border-miami-light bg-surface px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-miami"
              />
              <input
                type="password"
                value={confirmPw}
                onChange={e => setConfirmPw(e.target.value)}
                placeholder="Confirm new password"
                className="w-full rounded-xl border border-miami-light bg-surface px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-miami"
              />
              {pwMsg && (
                <p className={cn(
                  'text-xs font-medium flex items-center gap-1.5',
                  pwMsg.type === 'ok' ? 'text-miami' : 'text-red-tier'
                )}>
                  {pwMsg.type === 'ok' && <CheckCircle2 size={12} />}
                  {pwMsg.text}
                </p>
              )}
              <button
                onClick={handleChangePassword}
                disabled={pwSaving || !newPassword}
                className="btn-primary flex items-center gap-2 disabled:opacity-50"
              >
                {pwSaving ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
                {pwSaving ? 'Updating...' : 'Update Password'}
              </button>
            </div>

            <div className="border-t border-miami-light pt-3">
              <button
                onClick={handleSignOut}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
              >
                <LogOut size={15} className="text-charcoal-light shrink-0" />
                <span className="flex-1 text-left">Sign out</span>
                <ChevronRight size={14} className="text-charcoal-light" />
              </button>
            </div>

            <div className="border-t border-miami-light pt-3 space-y-2">
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={csvBusy}
                className="w-full flex items-center gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors disabled:opacity-50"
              >
                <span className="flex-1 text-left">
                  {csvBusy ? 'Exporting training history...' : 'Export training history (CSV)'}
                  <span className="block text-xs font-normal mt-0.5 text-charcoal-light">
                    Downloads date, exercise, set, weight, reps, RIR, notes, and tags
                  </span>
                </span>
                <ChevronRight size={14} className="text-charcoal-light shrink-0" />
              </button>
              {csvMsg && (
                <p role="status" className={cn('text-xs font-medium', csvMsg.type === 'ok' ? 'text-miami' : 'text-red-tier')}>
                  {csvMsg.text}
                </p>
              )}
            </div>

            {SHOW_EXPORT_MY_DATA && (
              <div className="border-t border-miami-light pt-3 space-y-2">
                <button
                  onClick={handleExportMyData}
                  disabled={exportBusy}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors disabled:opacity-50"
                >
                  <span className="flex-1 text-left">{exportBusy ? 'Preparing...' : EXPORT_BUTTON_LABEL}</span>
                </button>
                {exportErr && <p className="text-xs text-red-tier">{exportErr}</p>}
              </div>
            )}

            <div className="border-t border-red-100 pt-3">
              <p className="text-xs text-charcoal-light mb-2">Danger zone</p>
              {SHOW_DELETION_STATUS && deletionStatus && (
                <p role="status" className="text-xs text-charcoal mb-2">{DELETION_STATUS_COPY[deletionStatus]}</p>
              )}
              <button
                onClick={() => setShowDelete(true)}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-red-tier-bg border border-red-200 text-sm font-medium text-red-tier hover:bg-red-100 transition-colors"
              >
                <Trash2 size={15} className="shrink-0" />
                <span className="flex-1 text-left">
                  {DELETION_BUTTON_LABEL}
                  <span className="block text-xs font-normal mt-0.5 opacity-70">Sends a deletion request to our privacy team</span>
                </span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </Section>
      </div>

      {/* ── DELETE MODAL ── */}
      {showDelete && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 px-4 pb-4 sm:pb-0">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-red-tier-bg flex items-center justify-center shrink-0">
                <Trash2 size={16} className="text-red-tier" />
              </div>
              <h3 className="font-display font-bold text-lg text-charcoal">{DELETION_BUTTON_LABEL}</h3>
            </div>
            {deleteDone ? (
              <>
                <p role="status" className="text-sm text-charcoal leading-relaxed">{DELETION_SUCCESS_COPY}</p>
                <div className="flex gap-3 pt-1">
                  <button
                    onClick={() => { setShowDelete(false); setDeleteText('') }}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
                  >
                    Close
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-charcoal-light leading-relaxed">
                  This sends a deletion request to our privacy team. Nothing is deleted right away.
                  Type <span className="font-bold text-charcoal">DELETE</span> to confirm.
                </p>
                <input
                  type="text"
                  value={deleteText}
                  onChange={e => setDeleteText(e.target.value)}
                  placeholder="Type DELETE"
                  className="w-full rounded-xl border border-red-200 bg-surface px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-red-400"
                />
                {deleteError && (
                  <p role="alert" className="text-sm text-red-tier">{deleteError}</p>
                )}
                <div className="flex gap-3 pt-1">
                  <button
                    onClick={() => { setShowDelete(false); setDeleteText(''); setDeleteError(null) }}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-surface border border-miami-light text-sm font-medium text-charcoal hover:bg-miami-light transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleDelete}
                    disabled={deleteText !== 'DELETE' || deleting}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-red-tier text-white text-sm font-medium disabled:opacity-40 hover:bg-red-600 transition-colors flex items-center justify-center gap-2"
                  >
                    {deleting && <Loader2 size={14} className="animate-spin" />}
                    {deleting ? 'Sending...' : 'Send request'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
