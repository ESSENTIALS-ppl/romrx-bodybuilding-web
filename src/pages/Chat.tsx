import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { useProfile } from '../hooks/useProfile'
import { PageHeader } from '../components/PageHeader'
import { Spinner } from '../components/Spinner'
import { RecentChats } from '../components/RecentChats'
import { Send, Loader2, Trash2 } from 'lucide-react'
import { cn } from '../lib/utils'
import { supabase, SUPABASE_URL, SUPABASE_ANON } from '../lib/supabase'

const AI_CHAT_URL = `${SUPABASE_URL}/functions/v1/ai-chat`

interface Message { role: 'user' | 'assistant'; content: string }



function formatLines(text: string) {
  return text
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/^- (.+)$/gm, '- $1')
    .split('\n').filter(Boolean)
}

export function Chat() {
  const { user, session } = useAuth()
  const { profile, loading: profileLoading } = useProfile(user?.id)
  const [messages, setMessages]             = useState<Message[]>([])
  const [input, setInput]                   = useState('')
  const [busy, setBusy]                     = useState(false)
  const [convId, setConvId]                 = useState<string | undefined>()
  const [error, setError]                   = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  const isCoach = profile?.portal_role === 'coach'

  // Load athlete roster for coach
  useEffect(() => {
    if (!isCoach || !user) return
    async function loadAthletes() {
      const { data: coachRow } = await supabase
        .from('coaches')
        .select('id')
        .eq('user_id', user!.id)
        .maybeSingle()
      if (!coachRow) return
      const { data: athletes } = await supabase
        .from('athletes')
        .select('user_id, belt')
        .eq('coach_id', coachRow.id)
      if (!athletes || athletes.length === 0) return

      const userIds = athletes.map(a => a.user_id).filter(Boolean) as string[]
      if (userIds.length === 0) return

      const { data: users } = await supabase
        .from('users')
        .select('id, full_name, email')
        .in('id', userIds)

      // Athletes loaded for roster reference (no longer needed for dropdown)
      void athletes; void users; // suppress unused warnings
    }
    loadAthletes()
  }, [isCoach, user])

  // FG-38/FG-06: reopen the last ROMBot chat (one account-wide history, any app). Reads the user's own rows (RLS user_id = auth.uid()).
  const [restoreDone, setRestoreDone] = useState(false)
  const freshKey = user ? `romrx_rombot_fresh_${user.id}` : ''
  useEffect(() => {
    if (!user) return
    let cancelled = false
    ;(async () => {
      try {
        const { data: convo } = await supabase
          .from('ai_conversations')
          .select('id, updated_at')
          .eq('user_id', user.id)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        const clearedAt = Number(localStorage.getItem(freshKey) || 0)
        if (convo && new Date(convo.updated_at).getTime() > clearedAt) {
          const { data: rows } = await supabase
            .from('ai_messages')
            .select('role, content, created_at')
            .eq('conversation_id', convo.id)
            .order('created_at', { ascending: false })
            .limit(50)
          if (!cancelled && rows && rows.length > 0) {
            setConvId(convo.id)
            setMessages(rows.reverse()
              .filter(r => r.role === 'user' || r.role === 'assistant')
              .map(r => ({ role: r.role as 'user' | 'assistant', content: r.content as string })))
          }
        }
      } catch { /* fall back to a fresh chat */ }
      if (!cancelled) setRestoreDone(true)
    })()
    return () => { cancelled = true }
  }, [user, freshKey])

  useEffect(() => {
    if (messages.length === 0 && user && !profileLoading && restoreDone) {
      const name = (profile?.full_name ?? 'there').split(' ')[0]
      const coachWelcome = isCoach
        ? `Hey ${name} \u2014 I'm ROMBot, your team intelligence assistant.\n\nI can see your athletes' ROM scores and training tiers. Ask me anything about your roster.\n\nNote: ROMBot provides educational information only and is not medical advice.`
        : `Hey ${name}, I'm ROMBot. I can see your ROM results and your lift ratings (Ready / Developing / At Risk). Ask me anything:\n\u2022 "Which lifts give me the best stretch for my mobility?"\n\u2022 "Which joints should I work on first?"\n\u2022 "What do Ready, Developing and At Risk mean for my lifts?"\n\nNote: ROMBot provides educational information only and is not medical advice. Consult a healthcare professional before changing your training if you have pain or injury.`
      setMessages([{ role: 'assistant', content: coachWelcome }])
    }
  }, [user, profile, profileLoading, messages.length, isCoach, restoreDone])

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  const send = async () => {
    if (!input.trim() || busy || !session) return
    const msg = input.trim()
    setInput(''); setError('')
    setMessages(p => [...p, { role: 'user', content: msg }])
    setBusy(true)
    try {
      const body: Record<string, unknown> = {
        message: msg,
        conversation_id: convId,
        sport: 'bodybuilding',
      }
      // Coach mode: roster-level context is loaded server-side automatically
      const res = await fetch(AI_CHAT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
          'apikey': SUPABASE_ANON,
        },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      setConvId(data.conversation_id)
      setMessages(p => [...p, { role: 'assistant', content: data.reply }])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally { setBusy(false) }
  }

  if (profileLoading) return <Spinner />


  return (
    <div className="flex flex-col" style={{ height: 'calc(100vh - 7rem)' }}>
      <PageHeader
        title="ROMBot"
        action={
          <div className="flex gap-1">
            <RecentChats accessToken={session?.access_token} onOpen={c => { setConvId(c.id); setMessages(c.messages) }} />
            <button onClick={() => { setMessages([]); setConvId(undefined); if (freshKey) localStorage.setItem(freshKey, String(Date.now())) }}
              className="p-2 rounded-xl hover:bg-red-tier-bg text-charcoal-light hover:text-red-tier transition-colors" title="Clear chat">
              <Trash2 size={15} />
            </button>
          </div>
        }
      />

      {/* Coach team context badge */}
      {isCoach && (
        <div className="flex items-center gap-2 bg-miami-light border border-miami/20 rounded-xl px-3 py-2 mb-2">
          <span className="text-xs font-medium text-miami flex-1">
            Team mode - ROMBot has full access to all your athletes' ROM profiles and technique readiness
          </span>
        </div>
      )}


      {/* Disclaimer banner */}
      <div className="flex items-start gap-2 bg-surface border border-miami-light rounded-xl px-3 py-2 mb-2">
        <span className="text-xs text-charcoal-light leading-relaxed">
          <span className="font-semibold text-charcoal">Educational use only.</span> ROMBot is not medical advice. Consult a healthcare professional for pain or injury, and a qualified coach before attempting new lifts.
        </span>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto space-y-3 pb-3 min-h-0">
        {messages.map((m, i) => (
          <div key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cn(
              'max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
              m.role === 'user'
                ? 'bg-miami text-white rounded-br-sm'
                : 'bg-white border border-miami-light text-charcoal rounded-bl-sm'
            )}>
              {formatLines(m.content).map((line, j) => (
                <p key={j} dangerouslySetInnerHTML={{ __html: line }} className={j > 0 ? 'mt-1' : ''} />
              ))}
            </div>
          </div>
        ))}

        {busy && (
          <div className="flex justify-start">
            <div className="bg-white border border-miami-light rounded-2xl rounded-bl-sm px-4 py-3">
              <div className="flex gap-1.5">
                {[0, 160, 320].map(d => (
                  <div key={d} className="w-2 h-2 bg-miami rounded-full animate-bounce" style={{ animationDelay: `${d}ms` }} />
                ))}
              </div>
            </div>
          </div>
        )}
        {error && <p className="text-xs text-center text-red-tier bg-red-tier-bg rounded-xl px-3 py-2">{error}</p>}
        <div ref={endRef} />
      </div>

      {/* Input */}
      <div className="flex gap-2 pt-3 border-t border-miami-light mt-2">
        <textarea
          value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder="Ask about your mobility, techniques, or protocol..."
          rows={1} className="flex-1 px-4 py-2.5 rounded-xl border border-miami-light bg-surface text-sm resize-none focus:outline-none focus:border-miami focus:bg-white transition-colors"
          style={{ minHeight: 44, maxHeight: 120 }}
        />
        <button onClick={send} disabled={busy || !input.trim()} aria-label="Send message" className="btn-primary px-4 min-w-[44px] min-h-[44px] flex items-center justify-center gap-1.5 shrink-0">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </div>
    </div>
  )
}
