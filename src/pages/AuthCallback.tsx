import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'

// Handles the magic link / Base SSO redirect from Supabase.
// Supabase appends access_token/refresh_token to the URL as a hash fragment.
// This component waits for the session to be established, then hands off to
// /dashboard. ProtectedRoute owns entitlement/onboarding routing from there,
// so a first-time user (no paid entitlement) lands on the onboarding/checkout
// flow and an entitled user lands on the athlete dashboard. We deliberately do
// not target the legacy /dashboard/my-body stub.
export function AuthCallback() {
  const navigate = useNavigate()

  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const queryParams = new URLSearchParams(window.location.search)
    const errCode = hashParams.get('error_code') || queryParams.get('error_code') || ''
    const errParam = hashParams.get('error') || queryParams.get('error') || ''
    if (errCode === 'otp_expired' || errParam === 'access_denied' || errParam === 'link_expired') {
      navigate('/login?error=link_expired', { replace: true })
      return
    }

    // Give Supabase time to parse the URL hash and establish the session
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session) {
        navigate('/dashboard', { replace: true })
      }
      // If no session after token processing, go to login
      if (event === 'INITIAL_SESSION' && !session) {
        navigate('/login', { replace: true })
      }
    })

    // Also try getting session immediately (handles cases where already processed)
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        navigate('/dashboard', { replace: true })
      }
    })

    return () => listener.subscription.unsubscribe()
  }, [navigate])

  return (
    <div className="min-h-screen flex items-center justify-center bg-surface">
      <div className="text-center space-y-3">
        <div className="w-10 h-10 border-4 border-teal border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-sm text-charcoal-light">Signing you in...</p>
      </div>
    </div>
  )
}
