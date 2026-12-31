import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { useProfile } from '../hooks/useProfile'
import { PageHeader } from '../components/PageHeader'
import { Spinner } from '../components/Spinner'
import { RecentChats } from '../components/RecentChats'
import { visibleChatContent } from '../lib/chatBackground'
import { Send, Loader2, Trash2 } from 'lucide-react'
import { cn } from '../lib/utils'
import { supabase, SUPABASE_URL, SUPABASE_ANON } from '../lib/supabase'

const AI_CHAT_URL = `${SUPABASE_URL}/functions/v1/ai-chat`

interface Message { role: 'user' | 'assistant'; content: string; created_at?: string | null }

function chronological(messages: Message[]): Message[] {
  // Keep original order for ties or messages without timestamps.
  return messages
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const at = a.m.created_at ? Date.parse(a.m.created_at) : NaN
      const bt = b.m.created_at ? Date.parse(b.m.created_at) : NaN
      if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return at - bt
      return a.i - b.i
    })
    .map(({ m }) => m)
}

function inlineText(text: string): React.ReactNode[] {
  return text.split(/(\*\*.*?\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4
      ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part,
  )
}

function MessageContent({ text }: { text: string }) {
  const lines = (text ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  const blocks: React.ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const bullet = /^(?:[-*•])\s+(.+)$/
    const numbered = /^\d+[.)]\s+(.+)$/
    const kind = bullet.test(lines[i]) ? 'ul' : numbered.test(lines[i]) ? 'ol' : null
    if (kind) {
      const pattern = kind === 'ul' ? bullet : numbered
      const items: string[] = []
      while (i < lines.length) {
        const match = lines[i].match(pattern)
        if (!match) break
        items.push(match[1])
        i++
      }
      const children = items.map((item, j) => <li key={j} className="pl-1">{inlineText(item)}</li>)
      blocks.push(kind === 'ul'
        ? <ul key={blocks.length} className="list-disc pl-5 space-y-1.5">{children}</ul>
        : <ol key={blocks.length} className="list-decimal pl-5 space-y-1.5">{children}</ol>)
    } else {
      const heading = lines[i].match(/^#{1,6}\s+(.+)$/)
      blocks.push(heading
        ? <p key={blocks.length} className="font-semibold">{inlineText(heading[1])}</p>
        : <p key={blocks.length}>{inlineText(lines[i])}</p>)
      i++
    }
  }
  return <div className="space-y-2 break-words">{blocks}</div>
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
  const chatRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const [chatHeight, setChatHeight] = useState<number | null>(null)
  const [failedMessage, setFailedMessage] = useState<string | null>(null)
  const orderedMessages = useMemo(() => chronological(messages), [messages])

  useEffect(() => {
    const update = () => {
      const el = chatRef.current
      if (!el) return
      const viewport = window.visualViewport
      const visibleHeight = viewport?.height ?? window.innerHeight
      const top = el.getBoundingClientRect().top + window.scrollY
      setChatHeight(Math.max(320, Math.floor(visibleHeight - top - 12)))
    }
    update()
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', update)
    return () => {
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
    }
  }, [profileLoading])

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
            setMessages(chronological(rows.reverse()
              .filter(r => r.role === 'user' || r.role === 'assistant')
              .map(r => ({ role: r.role as 'user' | 'assistant', content: r.role === 'user' ? visibleChatContent(r.content as string) : r.content as string, created_at: r.created_at as string }))
              .filter(r => !(r.role === 'user' && r.content === ''))))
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

  useEffect(() => {
    const el = messagesRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
  }, [messages, busy, error])

  const send = async (retry = false) => {
    if ((!retry && !input.trim()) || busy || !session) return
    if (retry && !failedMessage) return
    const msg = retry ? failedMessage! : input.trim()
    if (!retry) {
      setInput('')
      setMessages(p => [...p, { role: 'user', content: msg, created_at: new Date().toISOString() }])
    }
    setError('')
    setFailedMessage(null)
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
      setMessages(p => [...p, { role: 'assistant', content: data.reply, created_at: new Date().toISOString() }])
    } catch {
      setError('Your message could not be sent. Please try again.')
      setFailedMessage(msg)
    } finally { setBusy(false) }
  }

  if (profileLoading) return <Spinner />


  return (
    <div ref={chatRef} className="chat-shell flex flex-col min-h-0" style={{ height: chatHeight ? chatHeight + 'px' : 'calc(100dvh - 10rem)' }}>
      <PageHeader
        title="ROMBot"
        action={
          <div className="flex gap-1">
            <RecentChats accessToken={session?.access_token} onOpen={c => { setConvId(c.id); setMessages(chronological(c.messages)); setError(''); setFailedMessage(null) }} />
            <button onClick={() => { setMessages([]); setConvId(undefined); setError(''); setFailedMessage(null); if (freshKey) localStorage.setItem(freshKey, String(Date.now())) }}
              aria-label="Clear chat"
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl hover:bg-white/5 text-miami-text/75 hover:text-white transition-colors" title="Clear chat">
              <Trash2 size={15} />
            </button>
          </div>
        }
      />

      {/* Coach team context badge */}
      {isCoach && (
        <div className="flex items-center gap-2 bg-miami-light border border-miami/20 rounded-xl px-3 py-2 mb-2">
          <span className="text-xs font-medium text-miami flex-1">
            Team mode - ROMBot has full access to all your athletes' ROM profiles and exercise readiness
          </span>
        </div>
      )}


      {/* Disclaimer banner */}
      <div className="relative z-10 shrink-0 flex items-start gap-2 bg-miami-ink border border-white/10 rounded-xl px-4 py-3 mb-3">
        <span className="text-xs text-charcoal-light leading-relaxed">
          <span className="font-semibold text-charcoal">Educational use only.</span> ROMBot is not medical advice. Consult a healthcare professional for pain or injury, and a qualified coach before attempting new lifts.
        </span>
      </div>

      {/* Messages */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
      <div ref={messagesRef} data-testid="chat-messages" className="chat-messages h-full overflow-y-auto flex flex-col gap-4 px-1 pt-4 pb-6">
        {orderedMessages.map((m, i) => (
          <div key={i} data-message-role={m.role} className={cn('flex shrink-0', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cn(
              'max-w-[85%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
              m.role === 'user'
                ? 'bg-zinc-200 text-zinc-950 rounded-br-sm'
                : 'bg-white border border-white/10 text-charcoal rounded-bl-sm'
            )}>
              <MessageContent text={m.content} />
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
        {error && (
          <div role="alert" className="shrink-0 flex flex-wrap items-center justify-center gap-3 text-sm text-center text-red-300 bg-red-400/10 rounded-xl px-3 py-2">
            <p>{error}</p>
            {failedMessage && <button type="button" onClick={() => { void send(true) }} disabled={busy} className="btn-secondary">Retry</button>}
          </div>
        )}
        <div ref={endRef} className="shrink-0" />
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-3 bg-gradient-to-b from-miami-bg to-transparent" />
      </div>

      {/* Input */}
      <div className="chat-composer shrink-0 flex gap-2 pt-3 border-t border-white/10 mt-2">
        <textarea
          value={input} onChange={e => setInput(e.target.value)}
          aria-label="Message ROMBot"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }}
          placeholder="Ask about your ROM, lifts, or program..."
          rows={1} className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-white/15 bg-surface text-base resize-none focus:outline-none transition-colors"
          style={{ minHeight: 44, maxHeight: 120 }}
        />
        <button onClick={() => { void send() }} disabled={busy || !input.trim()} aria-label="Send message" className="btn-primary px-4 min-w-[44px] min-h-[44px] flex items-center justify-center gap-1.5 shrink-0">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </div>
    </div>
  )
}
