import { useEffect, useState } from 'react'
import { goToBaseAssessment } from '../lib/baseAssessment'
import { useNavigate } from 'react-router-dom'
import { hasSportAccess } from '../lib/access'
import type { Profile, SportEntitlement } from '../hooks/useProfile'
import { useAuth } from '../hooks/useAuth'
import { supabase, SUPABASE_URL, SUPABASE_ANON } from '../lib/supabase'
import { Spinner } from '../components/Spinner'
import { AlertTriangle, CheckCircle, Unlock, TrendingUp, LogOut } from 'lucide-react'
import { markOnboardingSignOut } from '../components/OnboardingGuard'
import { startBaseCheckout } from '../lib/baseCheckout'
import { cn } from '../lib/utils'
import { useHipFlexCutover } from '../lib/hipFlexCutover'
import { computePRS, readinessBand, getTopAsymmetries } from '../lib/readiness'
import { BAND_FULL, BAND_DESC } from '../lib/mobilityBands'

const CHECKOUT_URL = `${SUPABASE_URL}/functions/v1/create-checkout-session`

// PRS scoring and unit-normalized asymmetries live in ../lib/readiness

function getPRSTier(a: object): { label: string; color: string; bg: string; desc: string } {
  // FG-37 J1: Base bands (Steady / Building / Needs focus), same worst-joint rule as Base mobilityBands.ts
  const band = readinessBand(a)
  if (band === 3) return { label: BAND_FULL[3],       color: 'text-green-400', bg: 'bg-green-500/20',  desc: BAND_DESC[3] }
  if (band === 2) return { label: BAND_FULL[2], color: 'text-yellow-400',bg: 'bg-yellow-500/20', desc: BAND_DESC[2] }
  return { label: BAND_FULL[1],     color: 'text-red-400',   bg: 'bg-red-500/20',    desc: BAND_DESC[1] }
}

function ResultsPreviewContent() {
  useHipFlexCutover() // re-render when the FG-36 cutover is read
  const { user, session } = useAuth()
  const navigate = useNavigate()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [assessment, setAssessment] = useState<Record<string, any> | null>(null)
  const [loading, setLoading]       = useState(true)
  const [paying, setPaying]         = useState(false)
  const [error, setError]           = useState('')
  const [baseActive, setBaseActive] = useState(false)
  const [membershipUnknown, setMembershipUnknown] = useState(false)

  useEffect(() => {
    if (!user) return
    ;(async () => {
      // Check membership and this sport's entitlement using the same rules as ProtectedRoute.
      const { data: myProfile, error: profileError } = await supabase.rpc('get_my_profile')
      const result = myProfile as {
        profile: Profile | null
        sport_entitlements?: SportEntitlement[]
      } | null
      let profile = !profileError ? result?.profile ?? null : null
      let entitlements = !profileError ? result?.sport_entitlements ?? [] : []
      let unknown = false
      if (!profile) {
        const { data: userRow, error: userError } = await supabase
          .from('users')
          .select('subscription_status, base_status, grandfathered_at')
          .eq('id', user.id)
          .maybeSingle()
        profile = (userRow as Profile | null) ?? null
        entitlements = []
        unknown = Boolean(userError || !userRow)
      }

      if (profile && (profile.grandfathered_at || hasSportAccess(profile, entitlements, 'bodybuilding'))) {
        // Entitled user: hand off to /dashboard so ProtectedRoute lands them on My Training.
        navigate('/dashboard', { replace: true })
        return
      }

      setBaseActive(profile?.base_status === 'active')
      setMembershipUnknown(unknown)

      // Load latest assessment
      const { data } = await supabase
        .from('assessments')
        .select('*')
        .eq('user_id', user.id)
        .order('assessed_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      setAssessment(data ?? null)
      setLoading(false)
    })()
  }, [user, navigate])

  const handleUnlock = async () => {
    if (!session || !user || baseActive || membershipUnknown) return
    setPaying(true)
    setError('')
    try {
      // P1-33: Base-only checkout, no pack in the cart (see src/lib/baseCheckout.ts).
      const r = await startBaseCheckout(
        { url: CHECKOUT_URL, accessToken: session.access_token, anonKey: SUPABASE_ANON, userId: user.id, email: user.email ?? '' },
        fetch,
        (url) => { window.location.href = url },
      )
      if (r.ok) return
      setError(r.error)
    } catch (e) {
      setError('Something went wrong. Please try again.')
    } finally {
      setPaying(false)
    }
  }

  if (loading) return <Spinner />

  if (!assessment) return (
    <div className="min-h-screen bg-surface flex items-center justify-center px-4">
      <div className="text-center max-w-sm space-y-4">
        {baseActive && (
          <section className="space-y-2">
            <h2 className="font-semibold text-charcoal">Your ROMRx Base membership is already active</h2>
            <p className="text-sm text-charcoal">ROMRx +Bodybuilding is a separate product from ROMRx Base and launches Spring 2027.</p>
          </section>
        )}
        <p className="text-charcoal font-semibold">No assessment found.</p>
        <button onClick={goToBaseAssessment} className="btn-primary">Take Assessment</button>
      </div>
    </div>
  )

  const prs = computePRS(assessment)
  const tier = getPRSTier(assessment)
  const asymmetries = getTopAsymmetries(assessment)

  return (
    <div className="min-h-screen bg-miami-bg py-10 px-4">
      <div className="max-w-lg mx-auto space-y-6">

        {/* Header */}
        <div className="text-center">
          <h1 className="font-display font-bold text-miami-text text-2xl">Your Results Are In</h1>
          <p className="text-sm text-miami-text/60 mt-1">See how your range matches your lifts. By ROMRx +Bodybuilding</p>
        </div>

        {/* Membership / CTA */}
        {baseActive && (
          <section className="bg-miami-ink rounded-2xl border border-miami/30 p-5 space-y-3 text-center" aria-label="Membership status">
            <h2 className="font-display font-bold text-miami-text text-lg">Your ROMRx Base membership is already active</h2>
            <p className="text-sm text-miami-text/80 leading-relaxed">
              ROMRx +Bodybuilding is a separate product from ROMRx Base and launches Spring 2027.
              You do not need to buy ROMRx Base again.
            </p>
            <a href="https://romrx.io/app/" className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gold px-5 py-3 font-bold !text-[#070711]">
              Open ROMRx Base
            </a>
          </section>
        )}
        {membershipUnknown && !baseActive && (
          <p role="alert" className="text-sm text-center text-miami-text/80">
            We could not check your membership. Please refresh the page to try again.
          </p>
        )}
        {/* PRS Score Card */}
        <div className="bg-miami-ink rounded-2xl border border-miami/30 p-6 text-center">
          <p className="text-xs font-bold text-miami uppercase tracking-widest mb-4">ROM Readiness Score</p>
          <div className={cn('inline-flex items-center justify-center w-32 h-32 rounded-full border-4 mb-4', tier.bg, tier.color === 'text-green-400' ? 'border-green-500/50' : tier.color === 'text-yellow-400' ? 'border-yellow-500/50' : 'border-red-500/50')}>
            <div>
              <span className={cn('font-display font-bold text-5xl leading-none block', tier.color)}>{prs}</span>
              <span className={cn('text-xs font-bold uppercase tracking-wide', tier.color)}>/ 100</span>
            </div>
          </div>
          <div className={cn('inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-bold mb-3', tier.bg, tier.color)}>
            <TrendingUp size={14} />
            {tier.label}
          </div>
          <p className="text-sm text-miami-text/70 leading-relaxed">{tier.desc}</p>
        </div>

        {/* Top asymmetries */}
        {asymmetries.length > 0 && (
          <div className="bg-miami-ink rounded-2xl border border-yellow-500/40 p-5 space-y-3">
            <div className="flex items-center gap-2 mb-1">
              <AlertTriangle size={15} className="text-yellow-400" />
              <p className="text-sm font-bold text-yellow-400">Top Asymmetry Flags</p>
            </div>
            {asymmetries.map((a, i) => (
              <div key={i} className="flex items-center justify-between">
                <span className="text-sm text-miami-text/80">{a.joint}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-miami-text/75">
                    L {a.left}{a.unit === 'cm' ? ' cm' : '°'} / R {a.right}{a.unit === 'cm' ? ' cm' : '°'}
                  </span>
                  <span className={cn('text-xs font-bold px-2 py-0.5 rounded-full', a.gapPct >= 20 ? 'bg-red-500/20 text-red-400' : 'bg-yellow-500/20 text-yellow-400')}>
                    {a.gap}{a.unit === 'cm' ? ' cm' : '°'} gap ({a.gapPct}%)
                  </span>
                </div>
              </div>
            ))}
            <p className="text-xs text-miami-text/75 pt-1">Left and right sides that differ by a lot are shown above. Your full dashboard has more.</p>
          </div>
        )}

        {/* Teaser - locked content */}
        <div className="bg-miami-ink rounded-2xl border border-miami/20 p-5 space-y-3 relative overflow-hidden">
          <div className="absolute inset-0 bg-miami-bg/60 backdrop-blur-sm flex items-center justify-center z-10 rounded-2xl">
            <div className="text-center space-y-2">
              <Unlock size={28} className="text-gold mx-auto" />
              <p className="text-sm font-bold text-miami-text">{baseActive ? 'ROMRx +Bodybuilding launches Spring 2027' : 'Unlock Your Full Dashboard'}</p>
              <p className="text-xs text-miami-text/60">lift ratings, full protocol, ROMBot</p>
            </div>
          </div>
          <p className="text-xs font-bold text-miami uppercase tracking-wide mb-2">My Game - Lift Readiness</p>
          <div className="flex gap-2">
            <span className="text-xs bg-miami/20 text-miami px-3 py-1 rounded-full font-bold">Ready (Green)</span>
            <span className="text-xs bg-yellow-500/20 text-yellow-400 px-3 py-1 rounded-full font-bold">Developing (Yellow)</span>
            <span className="text-xs bg-red-500/20 text-red-400 px-3 py-1 rounded-full font-bold">At Risk (Red)</span>
          </div>
          <p className="text-xs text-miami-text/75">Readiness colors compare your range of motion to what a lift needs. They are not medical clearance and do not say whether a move is safe for you.</p>
          <div className="space-y-2">
            {['My Protocol - Your Stiffest Joints', 'My Game - Exercise Library + Program Generator', 'ROMBot - Ask about your ROM results'].map(item => (
              <div key={item} className="flex items-center gap-2">
                <CheckCircle size={14} className="text-miami/40" />
                <span className="text-sm text-miami-text/75 blur-sm select-none">{item}</span>
              </div>
            ))}
          </div>
        </div>

        {error && <p className="text-xs text-center text-red-400 bg-red-500/20 rounded-xl px-3 py-2">{error}</p>}
        {!baseActive && !membershipUnknown && (<>
        <button
          onClick={handleUnlock}
          disabled={paying}
          className="w-full py-4 bg-gold !text-[#070711] font-display font-bold text-base rounded-2xl hover:bg-gold-hover transition-colors flex items-center justify-center gap-2"
        >
          {paying ? 'Setting up payment...' : <>
            <Unlock size={18} /> Get ROMRx Base ($60/yr)
          </>}
        </button>
        {/* Sport pack line: Jim's approved option B (L1038), no card sentence. Base still charged Jan 1, 2027 */}
        <p className="text-center text-xs text-miami-text/75">
          Base is required. ROMRx Base is free until March 1, 2027, our beta launch trial period. Then $60, billed annually starting March 1, 2027, until you cancel. The Bodybuilding Sport Pack is coming Spring 2027 for $149/year.
        </p>
        </>)}
        <p className="text-center text-xs text-miami-text/75">
          Canceling ends your access right away. ROMRx is for adults 18 and older.
        </p>
      </div>
    </div>
  )
}

export function ResultsPreview() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  const handleSignOut = async () => {
    setSigningOut(true)
    setSignOutError('')
    markOnboardingSignOut(true)
    try {
      const { error } = await signOut()
      if (error) throw error
      navigate('/login', { replace: true })
    } catch {
      markOnboardingSignOut(false)
      setSignOutError('Could not sign out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="min-h-screen bg-miami-bg">
      <header className="sticky top-0 z-[45] bg-miami-ink border-b border-miami-violet/20">
        <div className="max-w-5xl mx-auto px-3 sm:px-4 h-[63px] flex flex-nowrap items-center justify-between gap-2">
          <a href="/" className="font-display tracking-normal sm:tracking-wider text-base sm:text-xl text-miami-text whitespace-nowrap shrink-0">
            ROMRx <span className="text-miami">+Bodybuilding</span>
          </a>
          <nav aria-label="Results navigation" className="flex items-center gap-1 sm:gap-3 shrink-0">
            <a href="/" className="hidden sm:inline-flex min-h-[44px] items-center px-2 text-sm text-miami-text/80 hover:text-white">Home</a>
            <a href="https://romrx.io/app/" className="inline-flex min-h-[44px] items-center px-2 text-xs sm:text-sm text-miami-text/80 hover:text-white whitespace-nowrap">ROMRx Base</a>
            {user && (
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-miami-violet/30 px-2.5 text-xs sm:text-sm text-miami-text whitespace-nowrap hover:bg-miami/15 disabled:opacity-50"
              >
                <LogOut size={15} aria-hidden="true" className="hidden sm:block" />
                {signingOut ? 'Signing out...' : 'Sign out'}
              </button>
            )}
          </nav>
        </div>
      </header>
      {signOutError && <p role="alert" className="px-4 pt-3 text-center text-sm text-red-400">{signOutError}</p>}
      <ResultsPreviewContent />
    </div>
  )
}
