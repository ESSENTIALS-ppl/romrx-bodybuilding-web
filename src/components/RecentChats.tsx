import { useState } from 'react'
import { History } from 'lucide-react'
import { visibleChatContent, visibleChatTitle } from '../lib/chatBackground'
import { SUPABASE_URL, SUPABASE_ANON } from '../lib/supabase'

// FG-06: recent ROMBot chats. One account-wide history (FG-38), same list in Base, BJJ and BB.
// Each row shows the chat's date and the user's first message (ai_conversations.title). No new screen text.
// Built on Avery's rombot-conversations function (action list / get, owner-only, read-only). STAGED by Avery, not deployed yet.
const URL_ = `${SUPABASE_URL}/functions/v1/rombot-conversations`

interface Row { id: string; title: string | null; updated_at: string }
export interface OpenedChat { id: string; messages: { role: 'user' | 'assistant'; content: string; created_at?: string | null }[] }

export function RecentChats({ accessToken, onOpen }: { accessToken?: string; onOpen: (c: OpenedChat) => void }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Row[]>([])

  async function call(body: Record<string, unknown>) {
    const res = await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}`, apikey: SUPABASE_ANON },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error('request failed')
    return res.json()
  }

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && accessToken) {
      try { setRows((await call({ action: 'list', limit: 20 })).conversations ?? []) } catch { setRows([]) }
    }
  }

  async function pick(id: string) {
    try {
      const data = await call({ action: 'get', conversation_id: id })
      const messages = ((data.messages ?? []) as { role: string; content: string; created_at?: string | null }[])
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => ({ role: m.role as 'user' | 'assistant', content: m.role === 'user' ? visibleChatContent(m.content) : m.content, created_at: m.created_at }))
        .filter(m => !(m.role === 'user' && m.content === ''))
      if (messages.length > 0) { onOpen({ id, messages }); setOpen(false) }
    } catch { /* leave the list open */ }
  }

  return (
    <div className="relative">
      <button onClick={toggle} aria-label="Recent chats" className="w-11 h-11 inline-flex items-center justify-center rounded-xl hover:bg-white/5 text-miami-text/75 transition-colors" data-testid="recent-chats-button">
        <History size={15} />
      </button>
      {open && rows.length > 0 && (
        <ul className="absolute right-0 mt-1 w-72 max-w-[calc(100vw-2rem)] max-h-80 overflow-y-auto rounded-xl border border-white/15 bg-miami-ink text-miami-text shadow-lg z-20" data-testid="recent-chats-list">
          {rows.map(r => (
            <li key={r.id}>
              <button onClick={() => pick(r.id)} className="w-full min-h-[44px] text-left px-3 py-2 text-sm hover:bg-white/5">
                <span className="opacity-60 mr-2">{new Date(r.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                <span>{visibleChatTitle(r.title)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
