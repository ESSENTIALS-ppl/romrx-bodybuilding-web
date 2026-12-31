import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { useProfile } from '../hooks/useProfile'
import { useSport } from '../sports/SportProvider'
import { cn } from '../lib/utils'
import { FeedbackButton } from './FeedbackButton'
import { BbReadinessHeaderContext } from '../lib/bbReadinessHeader'
import { workoutSetSync } from '../lib/workoutSetSync'
import {
  Layers,
  MessageSquare,
  Settings,
  LogOut,
  Users,
  UserCheck,
  Building2,
  GraduationCap,
  Trophy,
  Syringe,
  Scale,
  Menu,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SportConfig } from '../sports/registry'

interface NavItem {
  to: string
  icon: LucideIcon
  label: string
  end?: boolean
}

const ATHLETE_ONLY_ROUTES = [
  '/dashboard/my-body',
  '/dashboard/my-game',
  '/dashboard/my-protocol',
]

/**
 * Build the athlete nav based on the active sport's config.
 * - Section labels (My Body / My Game / My Protocol) come from sport_config.
 * - Game tab is hidden if game_label is null (e.g. General has no game).
 * - School tab is hidden if has_schools = false.
 */
function buildAthleteNav(sport: SportConfig): NavItem[] {
  const items: NavItem[] = []
  // Hidden: My Body + My Protocol are ROMRx Base-only now. Full cleanup tracked in Notion post-migration.
  // if (sport.body_label) {
  //   items.push({ to: '/dashboard/my-body', icon: Dumbbell, label: sport.body_label })
  // }
  if (sport.game_label) {
    items.push({ to: '/dashboard/my-game', icon: Layers, label: sport.game_label })
  }
  // Hidden: My Body + My Protocol are ROMRx Base-only now. Full cleanup tracked in Notion post-migration.
  // if (sport.protocol_label) {
  //   items.push({
  //     to: '/dashboard/my-protocol',
  //     icon: ClipboardList,
  //     label: sport.protocol_label,
  //   })
  // }
  // Bodybuilding-only: PRs and Body Comp tabs
  if (sport.slug === 'bodybuilding') {
    items.push({ to: '/dashboard/prs',  icon: Trophy, label: 'PRs' })
    items.push({ to: '/dashboard/body', icon: Scale,  label: 'Body Comp' })
  }
  if (sport.has_coach_portal) {
    items.push({ to: '/dashboard/my-coach', icon: UserCheck, label: 'My Coach' })
  }
  if (sport.has_schools) {
    items.push({ to: '/dashboard/my-school', icon: Building2, label: 'My School' })
  }
  items.push({ to: '/dashboard/chat', icon: MessageSquare, label: 'ROMBot' })
  items.push({ to: '/dashboard/settings', icon: Settings, label: 'Settings' })
  return items
}

function buildCoachNav(sport: SportConfig): NavItem[] {
  const items: NavItem[] = [
    { to: '/dashboard/coach', icon: Users, label: 'My Team', end: true },
    { to: '/dashboard/coach-coaching', icon: GraduationCap, label: 'My Coaching' },
    { to: '/dashboard/coach-competitions', icon: Trophy, label: 'My Competitions' },
    { to: '/dashboard/coach-injury', icon: Syringe, label: 'My Injury' },
  ]
  if (sport.has_schools) {
    items.push({ to: '/dashboard/coach-school', icon: Building2, label: 'My School' })
  }
  items.push({ to: '/dashboard/chat', icon: MessageSquare, label: 'ROMBot' })
  items.push({ to: '/dashboard/settings', icon: Settings, label: 'Settings' })
  return items
}

/** Map sport theme_accent → Tailwind classes for active nav pill + brand text. */
function getThemeClasses(accent: string) {
  // Tailwind needs literal class names to be picked up by the JIT, so we
  // enumerate the supported accents here. Add new ones as new sports launch.
  switch (accent) {
    case 'crimson':
      return {
        brand: 'text-crimson',
        border: 'border-crimson-light',
        activeBg: 'bg-crimson text-white',
        hover: 'hover:bg-crimson-light hover:text-crimson',
      }
    case 'miami':
      return {
        brand: 'text-miami',
        border: 'border-miami-light',
        activeBg: 'bg-miami text-white',
        hover: 'hover:bg-miami-light hover:text-miami',
      }
    case 'slate':
      return {
        brand: 'text-slate-700',
        border: 'border-slate-200',
        activeBg: 'bg-slate-700 text-white',
        hover: 'hover:bg-slate-100 hover:text-slate-800',
      }
    case 'teal':
    default:
      return {
        brand: 'text-teal',
        border: 'border-teal-light',
        activeBg: 'bg-teal text-white',
        hover: 'hover:bg-teal-light hover:text-teal',
      }
  }
}

export function Layout() {
  const { user, signOut } = useAuth()
  const { profile } = useProfile(user?.id)
  const { activeSport } = useSport()
  const navigate = useNavigate()
  const location = useLocation()
  const isCoach = profile?.portal_role === 'coach'

  const nav = useMemo(
    () => (isCoach ? buildCoachNav(activeSport) : buildAthleteNav(activeSport)),
    [isCoach, activeSport],
  )

  // theme accent map kept available for future tinting but the BB build is
  // fully Miami Vice dark mode - active nav uses the literal miami palette.
  void getThemeClasses

  // Redirect coaches away from athlete-only pages
  useEffect(() => {
    if (!isCoach) return
    if (ATHLETE_ONLY_ROUTES.some((r) => location.pathname.startsWith(r))) {
      navigate('/dashboard/coach', { replace: true })
    }
  }, [isCoach, location.pathname, navigate])

  // Sync sets saved offline from any signed-in screen.
  useEffect(() => {
    if (!user?.id) return
    return workoutSetSync.startAutoSync(user.id)
  }, [user?.id])

  const [menuLocation, setMenuLocation] = useState<string | null>(null)
  const menuOpen = menuLocation === location.key
  const setMenuOpen = (open: boolean) => setMenuLocation(open ? location.key : null)
  const headerRef = useRef<HTMLElement>(null)
  const [readinessHeaderTarget, setReadinessHeaderTarget] = useState<HTMLDivElement | null>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const desktop = window.matchMedia('(min-width: 768px)')
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuLocation(null)
        menuButtonRef.current?.focus()
      }
    }
    const onPointerDown = (event: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setMenuLocation(null)
      }
    }
    const onBreakpoint = () => {
      if (desktop.matches) setMenuLocation(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    desktop.addEventListener('change', onBreakpoint)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
      desktop.removeEventListener('change', onBreakpoint)
    }
  }, [menuOpen])

  const handleSignOut = async () => {
    setMenuOpen(false)
    await signOut()
    navigate('/')
  }

  return (
    <div className="min-h-screen flex flex-col bg-miami-bg text-miami-text">
      {/* Top nav - Miami Vice ink */}
      <header ref={headerRef} className="sticky top-0 z-[45] bg-miami-ink border-b border-white/10">
        <div className="max-w-5xl mx-auto px-4 flex flex-nowrap items-center justify-between h-[63px] md:h-auto md:min-h-[63px] md:py-2 gap-2">
          <span className="font-display tracking-wider md:mr-4 text-xl md:text-lg text-miami-text whitespace-nowrap shrink-0">
            ROMRx <span className="text-miami">+Bodybuilding</span>
          </span>
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-expanded={menuOpen}
            aria-controls="signed-in-navigation"
            aria-label="Open navigation menu"
            className="md:hidden ml-auto w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 inline-flex items-center justify-center rounded-xl border border-white/15 text-miami-text hover:bg-white/5 transition-colors"
          >
            {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
          </button>
          <nav
            id="signed-in-navigation"
            aria-label="Primary"
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('a')) setMenuOpen(false)
            }}
            className={cn(
              'absolute inset-x-0 top-full flex-col gap-1 p-3 max-h-[calc(100dvh-64px)] overflow-y-auto bg-miami-ink border-b border-white/10 shadow-xl',
              'md:static md:flex md:flex-row md:flex-nowrap md:items-center md:justify-end md:flex-1 md:min-w-0 md:p-0 md:max-h-none md:overflow-visible md:bg-transparent md:border-0 md:shadow-none',
              menuOpen ? 'flex' : 'hidden',
            )}
          >
            {nav.map(({ to, icon: Icon, label, end: isEnd }) => {
              const linkClass = (isActive: boolean) =>
                cn(
                  'flex items-center gap-3 md:gap-1.5 px-4 md:px-2.5 lg:px-3 py-2 min-h-[48px] md:min-h-[44px] rounded-xl md:rounded-full text-base md:text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:-outline-offset-2',
                  isActive
                    ? 'bg-[#C81255] text-white'
                    : 'text-miami-text/80 hover:bg-white/5 hover:text-white',
                )
              return (
                <NavLink
                  key={to}
                  to={to}
                  end={isEnd}
                  className={({ isActive }) => linkClass(isActive)}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </NavLink>
              )
            })}
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-2 md:mt-0 md:ml-1 flex items-center gap-3 px-4 md:px-0 py-2 md:p-2.5 min-w-[44px] min-h-[48px] md:min-h-[44px] md:justify-center rounded-xl md:rounded-full border-t border-miami-violet/20 md:border-0 text-base text-miami-text/80 hover:bg-red-500/10 hover:text-red-300 transition-colors whitespace-nowrap shrink-0 focus-visible:-outline-offset-2"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={16} aria-hidden="true" />
              <span className="md:hidden">Sign out</span>
            </button>
          </nav>
          <div ref={setReadinessHeaderTarget} className="contents" />
        </div>
      </header>

      {/* Page content */}
      <main className="flex-1 min-w-0 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <BbReadinessHeaderContext.Provider value={readinessHeaderTarget}>
          <Outlet />
        </BbReadinessHeaderContext.Provider>
      </main>

      {/* In-flow footer keeps Feedback clear of page content and ROMBot controls. */}
      <footer className="border-t border-white/10 bg-miami-bg pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-5xl mx-auto px-4 py-3 flex justify-end">
          <FeedbackButton />
        </div>
      </footer>
    </div>
  )
}
