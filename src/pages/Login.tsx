import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { ownedBaseUrl } from '../lib/utils'
import { Lock, Mail, Loader2, Eye, EyeOff } from 'lucide-react'

export function Login() {
  const { session } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [email, setEmail]         = useState('')
  const [password, setPassword]   = useState('')
  const [showPw, setShowPw]       = useState(false)
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState('')
  const [magicSent, setMagicSent] = useState(false)
  const [mode, setMode]           = useState<'password' | 'magic'>('password')
  const [cooldown, setCooldown]   = useState(0)

  useEffect(() => {
    // Already-authenticated visitors hand off to /dashboard; ProtectedRoute
    // routes by entitlement / onboarding state rather than the legacy
    // /dashboard/my-body stub.
    if (session) navigate('/dashboard', { replace: true })
  }, [session, navigate])

  useEffect(() => {
    const errParam = searchParams.get('error')
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const hashErr = hashParams.get('error_code') || hashParams.get('error')
    if (errParam === 'link_expired' || hashErr === 'otp_expired' || hashErr === 'access_denied') {
      setError('That sign-in link expired or was already used. Request a new magic link or sign in with your password.')
    }
  }, [searchParams])

  useEffect(() => {
    const stored = localStorage.getItem('romrx_magic_sent_at')
    if (stored) {
      const secondsLeft = 60 - Math.floor((Date.now() - Number(stored)) / 1000)
      if (secondsLeft > 0) setCooldown(secondsLeft)
    }
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email || !password) return
    setLoading(true); setError('')

    const { error: err } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)
    if (err) {
      setError(err.message === 'Invalid login credentials'
        ? 'Incorrect email or password.'
        : err.message)
    }
  }

  const handleMagic = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email || cooldown > 0) return
    setLoading(true); setError('')

    const { error: err } = await supabase.auth.signInWithOtp({
      email,
      // shouldCreateUser: false. A magic link must never create an account: account creation only
      // happens where the terms checkbox is shown (Stacy, Oct 5).
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm`, shouldCreateUser: false },
    })
    setLoading(false)
    // Privacy (Stacy, Oct 5): never reveal whether an email has an account. With
    // shouldCreateUser: false, Supabase answers an unknown email with otp_disabled /
    // "Signups not allowed for otp" / user not found. Treat that exactly like success:
    // same screen, same cooldown, no error text.
    const noAccount = !!err && /signups? not allowed|otp_disabled|user[_ ]not[_ ]found/i.test(`${err.message} ${(err as { code?: string }).code ?? ''}`)
    if (err && !noAccount) {
      setError(err.message.includes('rate') || err.message.includes('many')
        ? 'Too many attempts. Wait a minute and try again, or use your password instead.'
        : err.message)
    } else {
      setMagicSent(true)
      localStorage.setItem('romrx_magic_sent_at', String(Date.now()))
      setCooldown(60)
    }
  }

  return (
    <div className="miami-auth-shell flex items-center justify-center px-4 py-10">
      <main className="w-full max-w-sm relative z-10">

        {/* Wordmark */}
        <div className="text-center mb-8">
          <h1 className="miami-wordmark text-4xl">
            ROMRx<span className="accent"> +Bodybuilding</span>
          </h1>
          <p className="miami-sublabel text-xs mt-2">Bodybuilding Dashboard</p>
        </div>

        <div className="miami-panel p-6">

          {/* Mode tabs */}
          <div className="miami-tab-row">
            <button
              onClick={() => { setMode('password'); setError('') }}
              className={`miami-tab ${mode === 'password' ? 'active' : ''}`}
            >
              Password
            </button>
            <button
              onClick={() => { setMode('magic'); setError(''); setMagicSent(false) }}
              className={`miami-tab ${mode === 'magic' ? 'active' : ''}`}
            >
              Magic Link
            </button>
          </div>

          {mode === 'password' ? (
            <form onSubmit={handlePassword} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="miami-label">Email</label>
                <input
                  id="login-email"
                  type="email" value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com" required autoFocus
                  className="miami-input"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="miami-label">Password</label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPw ? 'text' : 'password'}
                    value={password} onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••" required
                    className="miami-input" style={{ paddingRight: 48 }}
                  />
                  <button type="button" onClick={() => setShowPw(s => !s)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-lg text-miami-text/75 hover:text-white">
                    {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {error && <p className="miami-error">{error}</p>}

              <button type="submit" disabled={loading} className="miami-btn-primary">
                {loading ? <Loader2 size={16} className="animate-spin" /> : <Lock size={16} />}
                Sign In
              </button>

              <div className="flex items-center justify-between pt-1">
                <button type="button"
                  onClick={() => { setMode('magic'); setError(''); setMagicSent(false) }}
                  className="min-h-[44px] text-xs miami-link">
                  Forgot password?
                </button>
                <button type="button"
                  onClick={() => { setMode('magic'); setError(''); setMagicSent(false) }}
                  className="min-h-[44px] text-xs text-white/75 hover:text-white underline">
                  Use magic link
                </button>
              </div>
            </form>
          ) : magicSent ? (
            <div className="text-center py-6">
              <div className="w-14 h-14 rounded-full bg-miami-teal/10 border border-miami-teal/40 flex items-center justify-center mx-auto mb-4">
                <Mail size={24} className="text-miami-teal" />
              </div>
              <h2 className="font-display text-lg text-white mb-1 tracking-wider">CHECK YOUR EMAIL</h2>
              <p className="text-sm text-white/60">If that email has an account, we sent a sign-in link.</p>
              <p className="text-sm text-white/60 mt-2" data-testid="magic-new-here">New here? <a href={ownedBaseUrl('login_cta')} className="miami-link">Create an account</a>.</p>
              <button onClick={() => { setMagicSent(false); setMode('password') }}
                className="mt-5 text-xs miami-link">
                Use password instead
              </button>
            </div>
          ) : (
            <form onSubmit={handleMagic} className="space-y-4">
              <div>
                <label className="miami-label">Email</label>
                <input
                  type="email" value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com" required autoFocus
                  className="miami-input"
                />
              </div>

              {error && <p className="miami-error">{error}</p>}

              <button type="submit" disabled={loading || cooldown > 0} className="miami-btn-primary">
                {loading ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />}
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Send Magic Link'}
              </button>
            </form>
          )}
        </div>

        {!magicSent && (
          <p className="text-center text-xs text-white/75 mt-5">
            New athlete?{' '}
            <a href={ownedBaseUrl('login_cta')} className="miami-link">Create an account</a>
          </p>
        )}
        <p className="text-center text-xs text-white/70 mt-4 tracking-wider uppercase font-condensed">
          See how your range matches your lifts
        </p>
      </main>
    </div>
  )
}
