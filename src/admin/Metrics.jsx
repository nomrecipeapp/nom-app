// Metrics tab: pick dates, see who opened Nom and what they did. Every number opens
// the people behind it, and every person opens their own timeline.
// Data: admin_engagement() in supabase/sql/2026-12-24-admin-engagement.sql
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import { TZ, shortDate, ago, personName, plural, card, label, inputStyle } from './adminBits.js'
import { Button, Chip, Stat, Pills, SectionTitle, ErrorNote, Switch } from './parts.jsx'

const DAY = 86400000
const FIRST_DAY = '2026-01-01' // before Nom's first sign-up
const QUIET_DAYS = 30

// ── What people do ──
const KINDS = {
  open: ['Opened Nom', 'visit'], view: ['Opened a recipe', 'recipe open'],
  cookbook: ['Looked at their Cookbook', 'Cookbook visit'], find: ['Used search', 'search visit'], friendpage: ["Looked at a friend's profile", 'friend profile visit'],
  save: ['Added a recipe', 'recipe added'], friendsave: ['Saved from a friend', 'save from a friend'],
  import: ['Used AI import', 'AI import'], bulk: ['Bulk imported', 'bulk import'],
  cook: ['Logged a cook', 'cook'], tag: ['Tagged a friend', 'tag'],
  like: ['Liked a post', 'like'], comment: ['Commented', 'comment'], follow: ['Followed someone', 'follow'], share: ['Shared a link', 'share'],
}
const SCREENS = ['cookbook', 'find', 'friendpage'] // recorded by the app from 1.0.5
const LOOKING = ['open', 'view', ...SCREENS] // opened something, but didn't add anything
const DOING = Object.keys(KINDS).filter(k => !LOOKING.includes(k))
const ADDING = ['save', 'friendsave', 'bulk']
const SOCIAL = ['like', 'comment', 'follow', 'tag', 'share']

// The breakdown card, in order: [title, kinds]
const BREAKDOWN = [
  ['Showing up', ['open']],
  ['Looking around', ['cookbook', 'view', 'find', 'friendpage']],
  ['Adding recipes', ['save', 'friendsave', 'bulk', 'import']],
  ['Cooking', ['cook', 'tag']],
  ['Being social', ['like', 'comment', 'follow', 'share']],
]
const KIND_NOTES = {
  import: 'Links and photos read by AI, including tries that were never saved', cook: 'By the day they made it',
  bulk: 'Each batch counts once', share: 'Only the latest share of each recipe or cook is known',
}

// Columns for the person by person table: [title, count from their events]
const countOf = (...kinds) => list => list.filter(e => kinds.includes(e.k)).length
const daysOf = list => new Set(list.map(e => dayOf(e.at))).size
const COLUMNS = [
  ['Days active', daysOf], ['Cookbook', countOf('cookbook')], ['Recipes opened', countOf('view')],
  ['Added', countOf(...ADDING)], ['Cooks', countOf('cook')], ['Social', countOf(...SOCIAL)],
]

// ── Days. Keys are 'YYYY-MM-DD' in Chicago time, same as the rest of Admin. ──
const keyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
const dayOf = (d) => keyFormat.format(new Date(d))
const addDays = (key, n) => new Date(Date.parse(`${key}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY)
const dayLabel = (key, opts = { month: 'short', day: 'numeric' }) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
const rangeLabel = (a, b) => a === b ? dayLabel(a, { weekday: 'short', month: 'short', day: 'numeric' }) : `${dayLabel(a)} to ${dayLabel(b)}`
const timeLabel = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ })
const people = (n) => n === 1 ? '1 person' : `${n} people`
const percent = (n, of) => of ? Math.round((n / of) * 100) : 0

const PRESETS = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All time'], ['custom', 'Pick dates']]
function presetRange(key) {
  const to = dayOf(new Date())
  if (key === 'today') return { from: to, to }
  if (key === 'all') return { from: FIRST_DAY, to }
  return { from: addDays(to, 1 - Number(key)), to }
}

// "3 cooks · 2 saves", from a list of events
function summarize(events) {
  const counts = {}
  events.forEach(e => { counts[e.k] = (counts[e.k] || 0) + 1 })
  return [...DOING, ...LOOKING].filter(k => counts[k]).map(k => k === 'save' ? `${plural(counts[k], 'recipe')} added` : k === 'friendsave' ? `${plural(counts[k], 'save')} from friends` : plural(counts[k], KINDS[k][1])).join(' · ')
}
function eventText(e) {
  if (e.k === 'bulk') return `Bulk imported ${plural(e.n, 'recipe')}`
  if (e.k === 'open') return e.x === 'app' ? 'Opened Nom in the app' : e.x === 'web' ? 'Opened Nom on the website' : 'Opened Nom'
  if ( e.k === 'import' || !e.x) return KINDS[e.k][0]
  return `${{ view: 'Opened', save: 'Added', friendsave: 'Saved from a friend:', cook: 'Cooked', tag: 'Cooked with', like: 'Liked', comment: 'Commented on', follow: 'Followed', share: 'Shared' }[e.k]} ${e.x}`
}

async function fetchEngagement(from, to, userId) {
  const { data, error } = await supabase.rpc('admin_engagement', { p_from: from, p_to: to, ...(userId ? { p_user: userId } : {}) })
  if (!error) return data
  if (error.code === 'PGRST202') throw new Error('Run supabase/sql/2026-12-24-admin-engagement.sql in the Supabase SQL Editor first, then tap Refresh.')
  throw new Error(error.message)
}

// ── Rows ──
function Row({ main, sub, right, onClick, first }) {
  const inner = (
    <>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: 'var(--ink)', overflowWrap: 'anywhere' }}>{main}</span>
        {sub && <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)', marginTop: '2px' }}>{sub}</span>}
      </span>
      {right && <span style={{ fontSize: '12px', color: 'var(--charcoal)', flexShrink: 0, textAlign: 'right' }}>{right}</span>}
    </>
  )
  const style = {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', width: '100%', minHeight: '44px',
    padding: '10px 0', background: 'none', border: 'none', borderTop: first ? 'none' : '1px solid var(--parchment)',
    fontFamily: 'var(--font-body)', textAlign: 'left',
  }
  return onClick
    ? <button onClick={onClick} style={{ ...style, cursor: 'pointer' }}>{inner}</button>
    : <div style={style}>{inner}</div>
}

function Nothing({ children }) {
  return <div style={{ fontSize: '13px', color: 'var(--muted)', padding: '14px 0' }}>{children}</div>
}

function CopyEmails({ list }) {
  const [state, setState] = useState('')
  const emails = list.filter(u => !u.internal && u.email).map(u => u.email)
  if (emails.length === 0) return null
  async function copy() {
    try { await navigator.clipboard.writeText(emails.join(', ')); setState('Copied') } catch { setState("Couldn't copy") }
    setTimeout(() => setState(''), 2000)
  }
  return <Button kind="quiet" small onClick={copy}>{state || `Copy ${plural(emails.length, 'email')}`}</Button>
}

// ── Panel contents ──
const EVENT_PAGE = 100

function EventList({ events, usersById, onPerson }) {
  const [limit, setLimit] = useState(EVENT_PAGE)
  if (events.length === 0) return <Nothing>Nothing in these dates.</Nothing>
  const shown = events.slice(0, limit)
  return (
    <>
      {shown.map((e, i) => {
        const day = dayOf(e.at)
        const newDay = i === 0 || dayOf(shown[i - 1].at) !== day
        const who = usersById && usersById.get(e.u)
        return (
          <div key={i}>
            {newDay && <div style={{ ...label, margin: i ? '18px 0 2px' : '4px 0 2px' }}>{dayLabel(day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</div>}
            <Row first={newDay} main={who ? personName(who) : eventText(e)} sub={who ? eventText(e) : null}
              right={timeLabel(e.at)} onClick={who ? () => onPerson(who.id) : null} />
          </div>
        )
      })}
      {events.length > limit && <div style={{ marginTop: '12px' }}><Button kind="quiet" small onClick={() => setLimit(l => l + EVENT_PAGE)}>Show more ({events.length - limit} left)</Button></div>}
    </>
  )
}

// People behind a number: by person, or everything that happened
function EventsPanel({ events, usersById, onPerson }) {
  const [view, setView] = useState('people')
  const rows = useMemo(() => {
    const byUser = new Map()
    events.forEach(e => byUser.has(e.u) ? byUser.get(e.u).push(e) : byUser.set(e.u, [e]))
    return [...byUser].map(([id, list]) => ({ user: usersById.get(id), list })).sort((a, b) => b.list.length - a.list.length)
  }, [events, usersById])
  return (
    <>
      <Pills value={view} onChange={setView} options={[['people', `People (${rows.length})`], ['events', `Everything (${events.length})`]]} />
      {view === 'events' ? <EventList events={events} usersById={usersById} onPerson={onPerson} />
        : rows.length === 0 ? <Nothing>Nobody in these dates.</Nothing>
          : rows.map(({ user, list }, i) => (
            <Row key={user.id} first={i === 0} main={personName(user)} sub={summarize(list)} right={ago(list[0].at)} onClick={() => onPerson(user.id)} />
          ))}
    </>
  )
}

const lastLine = (u) => u.last_kind ? `Last: ${KINDS[u.last_kind][0].toLowerCase().replace('nom', 'Nom').replace('cookbook', 'Cookbook').replace(/\bai\b/, 'AI')}, ${ago(u.last_seen)}` : 'No activity yet'

// A plain list of people, in one or more groups
function GroupPanel({ groups, onPerson }) {
  const [picked, setPicked] = useState(groups[0].name)
  const group = groups.find(g => g.name === picked) || groups[0]
  return (
    <>
      {groups.length > 1 && <Pills value={group.name} onChange={setPicked} options={groups.map(g => [g.name, `${g.name} (${g.list.length})`])} />}
      <CopyEmails key={group.name} list={group.list} />
      <div style={{ marginTop: '8px' }}>
        {group.list.length === 0 ? <Nothing>Nobody here.</Nothing> : group.list.map((u, i) => (
          <Row key={u.id} first={i === 0} main={personName(u)} sub={`${plural(u.recipes, 'recipe')}, ${plural(u.cooks, 'cook')} · ${lastLine(u)}`} right={`Joined ${shortDate(u.joined_at)}`} onClick={() => onPerson(u.id)} />
        ))}
      </div>
    </>
  )
}

function PersonPanel({ user, events, rangeText }) {
  const [view, setView] = useState('range')
  const [allTime, setAllTime] = useState(null)
  const [error, setError] = useState(null)
  async function pick(next) {
    setView(next)
    if (next !== 'all' || allTime) return
    setError(null)
    try { setAllTime((await fetchEngagement(FIRST_DAY, dayOf(new Date()), user.id)).events) } catch (e) { setError(e.message) }
  }
  const mine = useMemo(() => events.filter(e => e.u === user.id), [events, user.id])
  const shown = view === 'all' ? allTime : mine
  return (
    <>
      <div style={{ fontSize: '13px', color: 'var(--muted)', lineHeight: 1.6, overflowWrap: 'anywhere' }}>
        {user.username ? `@${user.username} · ` : ''}{user.email}<br />Joined {shortDate(user.joined_at)} · {lastLine(user)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '12px 0 18px' }}>
        <Chip>{plural(user.recipes, 'recipe')}</Chip>
        <Chip>{plural(user.cooks, 'cook')}</Chip>
        <Chip tone={user.has_push ? 'good' : 'neutral'}>{user.has_push ? 'Notifications on' : 'No notifications'}</Chip>
        {!user.onboarded && <Chip tone="warn">Didn't finish setup</Chip>}
      </div>
      <Pills value={view} onChange={pick} options={[['range', rangeText], ['all', 'All time']]} />
      {error ? <ErrorNote>{error}</ErrorNote> : !shown ? <Nothing>Loading...</Nothing> : (
        <>
          {shown.length > 0 && <div style={{ fontSize: '13px', color: 'var(--charcoal)', marginBottom: '12px' }}>{summarize(shown)}</div>}
          <EventList key={view} events={shown} />
        </>
      )}
    </>
  )
}

// Slides over the page. Each tap adds a level, so Back returns to the list you came from.
function Panel({ title, sub, canGoBack, onBack, onClose, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = e => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    ref.current?.focus()
    return () => { document.body.style.overflow = before; document.removeEventListener('keydown', onKey) }
  }, [onClose])
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 20, background: 'rgba(28,26,23,0.35)', display: 'flex', justifyContent: 'flex-end' }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()} style={{
        width: '100%', maxWidth: '460px', height: '100%', overflowY: 'auto', background: 'var(--warm-white)', outline: 'none',
        padding: 'calc(var(--safe-top) + 16px) 20px calc(var(--safe-bottom) + 40px)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '14px' }}>
          {canGoBack ? <Button kind="quiet" small onClick={onBack}>Back</Button> : <span />}
          <Button kind="quiet" small onClick={onClose}>Close</Button>
        </div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: 600, color: 'var(--ink)', lineHeight: 1.2 }}>{title}</div>
        {sub && <div style={{ fontSize: '13px', color: 'var(--muted)', margin: '4px 0 16px', lineHeight: 1.5 }}>{sub}</div>}
        {!sub && <div style={{ height: '8px' }} />}
        {children}
      </div>
    </div>
  )
}

// ── Active people chart. Dark = did something, light = only looked. Tap a bar for names. ──
function ActiveChart({ events, from, to, onPick }) {
  const weekly = daysBetween(from, to) > 45
  const bars = useMemo(() => {
    const step = weekly ? 7 : 1
    const count = Math.floor(daysBetween(from, to) / step) + 1
    const list = Array.from({ length: count }, (_, i) => {
      const start = addDays(from, i * step)
      const end = addDays(start, step - 1)
      return { start, end: end > to ? to : end, all: new Set(), did: new Set() }
    })
    events.forEach(e => {
      const bar = list[Math.floor(daysBetween(from, dayOf(e.at)) / step)]
      if (!bar) return
      bar.all.add(e.u)
      if (!LOOKING.includes(e.k)) bar.did.add(e.u)
    })
    return list
  }, [events, from, to, weekly])
  const max = Math.max(...bars.map(b => b.all.size), 1)
  const H = 130
  const key = (color, text) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: color }} />{text}
    </span>
  )
  return (
    <div style={{ ...card, marginTop: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px 16px' }}>
        <div style={label}>Active people per {weekly ? 'week' : 'day'}</div>
        <div style={{ display: 'flex', gap: '14px', fontSize: '12px', color: 'var(--charcoal)' }}>
          {key('var(--clay)', 'Did something')}{key('var(--ember)', 'Only looked')}
        </div>
      </div>
      <div style={{ display: 'flex', gap: '8px', marginTop: '14px' }}>
        <div style={{ height: `${H}px`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', fontSize: '11px', color: 'var(--muted)', textAlign: 'right' }}>
          <span style={{ lineHeight: 1 }}>{max}</span><span style={{ lineHeight: 1 }}>0</span>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: '2px', height: `${H}px`, borderTop: '1px solid var(--parchment)', borderBottom: '1px solid var(--tan)' }}>
            {bars.map(b => {
              const text = `${rangeLabel(b.start, b.end)}: ${people(b.all.size)} active, ${b.did.size} did something`
              const did = (b.did.size / max) * (H - 2)
              const looked = ((b.all.size - b.did.size) / max) * (H - 2)
              return (
                <button key={b.start} aria-label={text} title={text} onClick={() => onPick(b.start, b.end)} style={{
                  flex: 1, minWidth: 0, height: '100%', padding: 0, border: 'none', background: 'none', cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: did && looked ? '2px' : 0,
                }}>
                  {looked > 0 && <span style={{ width: '100%', maxWidth: '24px', height: `${Math.max(2, looked - (did ? 2 : 0))}px`, background: 'var(--ember)', borderRadius: '4px 4px 0 0' }} />}
                  {did > 0 && <span style={{ width: '100%', maxWidth: '24px', height: `${did}px`, background: 'var(--clay)', borderRadius: looked ? 0 : '4px 4px 0 0' }} />}
                </button>
              )
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--muted)', marginTop: '4px' }}>
            <span>{dayLabel(from)}</span>{from !== to && <span>{dayLabel(to)}</span>}
          </div>
        </div>
      </div>
      <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '8px' }}>Tap a bar to see who.</div>
    </div>
  )
}

// A row with a bar behind the count, for the journey, groups and comeback cards
function BarRow({ name, count, of, note, onClick, first }) {
  return (
    <button onClick={onClick} style={{ display: 'block', width: '100%', padding: '10px 0', background: 'none', border: 'none', borderTop: first ? 'none' : '1px solid var(--parchment)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-body)' }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '14px', color: 'var(--ink)' }}>
        <span style={{ fontWeight: 600 }}>{name}</span>
        <span style={{ whiteSpace: 'nowrap' }}><b>{count}</b><span style={{ color: 'var(--muted)', fontSize: '12px' }}> {of ? `of ${of} · ${percent(count, of)}%` : ''}</span></span>
      </span>
      <span style={{ display: 'block', height: '8px', background: 'var(--parchment)', borderRadius: '4px', marginTop: '7px' }}>
        <span style={{ display: 'block', height: '100%', width: `${percent(count, of)}%`, background: 'var(--clay)', borderRadius: '4px' }} />
      </span>
      {note && <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)', marginTop: '5px' }}>{note}</span>}
    </button>
  )
}

// Everyone side by side. Tap a column to sort, or a name for their timeline.
function PeopleTable({ users, byPerson, onPerson }) {
  const [sort, setSort] = useState(0)
  const [all, setAll] = useState(false)
  const rows = useMemo(() => users
    .map(user => ({ user, values: COLUMNS.map(([, count]) => count(byPerson.get(user.id) || [])) }))
    .sort((a, b) => b.values[sort] - a.values[sort] || b.values[0] - a.values[0] || personName(a.user).localeCompare(personName(b.user))),
  [users, byPerson, sort])
  const shown = all ? rows : rows.slice(0, 15)
  const sticky = { position: 'sticky', left: 0, background: 'var(--warm-white)', textAlign: 'left' }
  const button = { background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-body)', width: '100%', minHeight: '44px' }
  return (
    <div style={{ ...card, padding: '8px 0 14px' }}>
      <div className="nom-hscroll" style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: '560px', fontSize: '13px' }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...sticky, ...label, paddingLeft: '20px', width: '130px' }}>Name</th>
              {COLUMNS.map(([title], i) => (
                <th key={title} scope="col" aria-sort={sort === i ? 'descending' : 'none'} style={{ padding: 0 }}>
                  <button onClick={() => setSort(i)} style={{ ...button, padding: '0 6px', fontSize: '11px', fontWeight: 700, color: sort === i ? 'var(--clay)' : 'var(--muted)', textDecoration: sort === i ? 'underline' : 'none', textUnderlineOffset: '4px' }}>{title}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ user, values }) => (
              <tr key={user.id} style={{ borderTop: '1px solid var(--parchment)' }}>
                <th scope="row" style={{ ...sticky, padding: 0 }}>
                  <button onClick={() => onPerson(user.id)} style={{ ...button, padding: '0 8px 0 20px', textAlign: 'left', fontSize: '14px', fontWeight: 600, color: 'var(--ink)' }}>{personName(user)}</button>
                </th>
                {values.map((v, i) => <td key={i} style={{ textAlign: 'center', fontWeight: v ? 600 : 400, color: v ? 'var(--ink)' : 'var(--tan)' }}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 15 && <div style={{ padding: '12px 20px 0' }}><Button kind="quiet" small onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button></div>}
    </div>
  )
}

// ── The tab ──
export default function Metrics({ refreshedAt }) {
  const [preset, setPreset] = useState('30')
  const [range, setRange] = useState(() => presetRange('30'))
  const [draft, setDraft] = useState(range)
  const [showTests, setShowTests] = useState(false)
  const [loaded, setLoaded] = useState(null) // { data, range, now }
  const [error, setError] = useState(null)
  const [cohort, setCohort] = useState('all')
  const [stack, setStack] = useState([]) // open panels, newest last

  const isAll = range.from === FIRST_DAY
  // Also load the same number of days before, to compare against
  const prevFrom = isAll ? range.from : addDays(range.from, -(daysBetween(range.from, range.to) + 1))

  useEffect(() => {
    let stale = false
    fetchEngagement(prevFrom, range.to)
      .then(data => { if (!stale) { setLoaded({ data, range, now: Date.now() }); setError(null) } })
      .catch(e => { if (!stale) setError(e.message) })
    return () => { stale = true }
  }, [prevFrom, range, refreshedAt])

  const closePanel = useCallback(() => setStack([]), [])
  const loading = loaded?.range !== range && !error

  function choose(key) {
    setPreset(key)
    if (key === 'custom') { setDraft(range.from === FIRST_DAY ? presetRange('30') : range); return }
    setError(null)
    setRange(presetRange(key))
  }

  const m = useMemo(() => {
    if (!loaded) return null
    const { data, range: r } = loaded
    const users = data.users.filter(u => showTests || !u.internal)
    const usersById = new Map(users.map(u => [u.id, u]))
    const known = data.events.filter(e => usersById.has(e.u))
    const from = r.from === FIRST_DAY && users.length ? users.reduce((min, u) => dayOf(u.joined_at) < min ? dayOf(u.joined_at) : min, r.to) : r.from
    const events = known.filter(e => dayOf(e.at) >= r.from)
    const before = known.filter(e => dayOf(e.at) < r.from)
    return { users, usersById, events, before, from, to: r.to, since: data.opens_since ? dayOf(data.opens_since) : null, screensSince: data.screens_since ? dayOf(data.screens_since) : null, hiddenCount: data.users.length - data.users.filter(u => !u.internal).length }
  }, [loaded, showTests])

  const controls = (
    <>
      <SectionTitle>Metrics</SectionTitle>
      <Pills value={preset} onChange={choose} options={PRESETS} />
      {preset === 'custom' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', marginBottom: '12px' }}>
          {[['from', 'From'], ['to', 'To']].map(([k, text]) => (
            <label key={k} style={{ fontSize: '12px', color: 'var(--muted)', flex: '1 1 130px', maxWidth: '190px' }}>{text}
              <input type="date" min={FIRST_DAY} max={dayOf(new Date())} value={draft[k]} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))} style={{ ...inputStyle, marginTop: '4px', minWidth: 0 }} />
            </label>
          ))}
          <Button disabled={!draft.from || !draft.to || draft.from > draft.to} onClick={() => { setError(null); setRange({ ...draft }) }}>Show</Button>
        </div>
      )}
    </>
  )
  if (error) return <>{controls}<ErrorNote>{error}</ErrorNote></>
  if (!m) return <>{controls}<div style={{ textAlign: 'center', color: 'var(--muted)', padding: '40px 0' }}>Loading...</div></>

  const { users, usersById, events, before, from, to, since, screensSince } = m
  const shownRange = isAll ? 'All time' : rangeLabel(from, to)
  const open = panel => setStack([panel])
  const push = panel => setStack(s => [...s, panel])
  const openPerson = id => push({ person: id })
  const ofKind = (list, kinds) => kinds ? list.filter(e => kinds.includes(e.k)) : list
  const countPeople = list => new Set(list.map(e => e.u)).size

  // Tiles. The "before" comparison is skipped when opens weren't being recorded back then.
  const tracked = since && prevFrom >= since
  function tile(title, kinds, { byPeople = false, what, needsTracking = false, platform }) {
    const match = list => platform ? ofKind(list, kinds).filter(e => e.x === platform) : ofKind(list, kinds)
    const now = match(events)
    const then = match(before)
    const value = byPeople ? countPeople(now) : now.length
    const was = byPeople ? countPeople(then) : then.length
    const parts = [byPeople ? `${percent(value, users.length)}% of ${users.length} members` : `by ${people(countPeople(now))}`]
    if (!isAll && (!needsTracking || tracked)) parts.push(value === was ? `same as before` : `${value > was ? 'up' : 'down'} from ${was}`)
    return <Stat key={title} title={title} value={value} sub={parts.join(' · ')} action="View"
      onClick={() => open({ title, sub: `${shownRange}. ${what}`, events: now })} />
  }
  const joined = users.filter(u => dayOf(u.joined_at) >= from && dayOf(u.joined_at) <= to)

  // How many different days each active person showed up in these dates
  const byPerson = new Map()
  events.forEach(e => byPerson.has(e.u) ? byPerson.get(e.u).push(e) : byPerson.set(e.u, [e]))
  const showedUp = [...byPerson].map(([id, list]) => ({ user: usersById.get(id), days: daysOf(list) }))
  const frequency = [['1 day', 1, 1], ['2 to 3 days', 2, 3], ['4 to 7 days', 4, 7], ['8 or more days', 8, Infinity]]
    .map(([name, min, max]) => ({ name, list: showedUp.filter(p => p.days >= min && p.days <= max).sort((a, b) => b.days - a.days).map(p => p.user) }))

  // Journey: each step only counts people who made the one before it
  const base = cohort === 'joined' ? joined : users
  const steps = [
    ['Joined', () => true], ['Finished setup', u => u.onboarded], ['Saved a recipe', u => u.recipes > 0],
    ['Logged a cook', u => u.cooks > 0], ['Cooked again', u => u.cooks > 1],
  ].reduce((list, [name, test]) => {
    const prev = list.length ? list[list.length - 1].made : base
    return [...list, { name, made: prev.filter(test), stopped: prev.filter(u => !test(u)) }]
  }, [])

  // Where everyone is today (doesn't depend on the dates)
  const isActive = u => u.last_seen && loaded.now - new Date(u.last_seen).getTime() < QUIET_DAYS * DAY
  const quiet = users.filter(u => !isActive(u))
  const groups = [
    { name: `Active in the last ${QUIET_DAYS} days`, list: users.filter(isActive), note: 'Opened Nom, opened a recipe or did something' },
    { name: 'Quiet, cooked before', list: quiet.filter(u => u.cooks > 0), note: 'They got it once. The best people to win back' },
    { name: 'Quiet, saved but never cooked', list: quiet.filter(u => !u.cooks && u.recipes > 0), note: 'Have recipes waiting' },
    { name: 'Quiet, never saved anything', list: quiet.filter(u => !u.cooks && !u.recipes), note: 'Never really started' },
  ]

  // Comebacks: of people who joined long enough ago, who did anything in week N
  const comebacks = [1, 2, 4, 8].map(week => {
    const old = users.filter(u => loaded.now - new Date(u.joined_at).getTime() >= (week + 1) * 7 * DAY)
    return { week, old, back: old.filter(u => u.weeks.includes(week)) }
  })

  const top = stack[stack.length - 1]
  const person = top?.person && usersById.get(top.person)

  return (
    <>
      {controls}
      <div style={{ opacity: loading ? 0.5 : 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '10px', fontSize: '13px', color: 'var(--charcoal)' }}>
          <span style={{ whiteSpace: 'nowrap' }}>{loading ? 'Loading...' : shownRange}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--muted)' }}>Include test accounts <Switch on={showTests} onChange={setShowTests} label="Include me and test accounts" /></span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '10px' }}>
          {tile('Active', null, { byPeople: true, needsTracking: true, what: 'Opened Nom, opened a recipe, or did anything else.' })}
          {tile('Did something', DOING, { byPeople: true, what: 'Added, cooked, imported, liked, commented, followed, tagged or shared.' })}
          {tile('In the app', ['open'], { byPeople: true, needsTracking: true, platform: 'app', what: 'Opened Nom on their iPhone.' })}
          {tile('Website', ['open'], { byPeople: true, needsTracking: true, platform: 'web', what: 'Signed-in members only. Visitors to the homepage without an account are not counted.' })}
          {tile('Cooks', ['cook'], { what: 'By the day they made it.' })}
          <Stat title="New members" value={joined.length} sub={`${joined.filter(u => u.cooks > 0).length} have cooked`} action="View"
            onClick={() => open({ title: 'New members', sub: shownRange, groups: [{ name: 'Joined', list: joined }] })} />
        </div>

        <ActiveChart events={events} from={from} to={to} onPick={(a, b) =>
          open({ title: 'Active', sub: rangeLabel(a, b), events: events.filter(e => { const d = dayOf(e.at); return d >= a && d <= b }) })} />
        <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '8px', lineHeight: 1.5 }}>
          {since ? `App and recipe opens have been recorded since ${dayLabel(since)}.` : 'App opens start recording as people use Nom.'} Before that, only each person's latest opens are known, so older days look quieter than they were.
        </div>

        <SectionTitle>Engagement breakdown</SectionTitle>
        <div style={card}>
          {BREAKDOWN.map(([title, kinds], g) => (
            <div key={title} style={{ marginTop: g ? '22px' : 0 }}>
              <div style={label}>{title}</div>
              {kinds.map((k, i) => {
                const list = ofKind(events, [k])
                const notStarted = SCREENS.includes(k) && !screensSince
                const times = `${list.length} ${list.length === 1 ? 'time' : 'times'}`
                const note = notStarted ? 'Starts recording with app version 1.0.5' : [list.length > 0 && times, KIND_NOTES[k]].filter(Boolean).join(' · ')
                return <BarRow key={k} first={i === 0} name={KINDS[k][0]} count={countPeople(list)} of={users.length} note={note}
                  onClick={() => open({ title: KINDS[k][0], sub: `${shownRange}. ${KIND_NOTES[k] ? `${KIND_NOTES[k]}.` : LOOKING.includes(k) ? 'Counted once per day.' : ''}`, events: list })} />
              })}
            </div>
          ))}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '8px' }}>The big number is people, out of all your members. Tap a row to see who.</div>

        <SectionTitle>How often they show up</SectionTitle>
        <div style={card}>
          {frequency.map((f, i) => (
            <BarRow key={f.name} first={i === 0} name={f.name} count={f.list.length} of={showedUp.length}
              onClick={() => open({ title: `Active on ${f.name}`, sub: `${shownRange}. Of the ${people(showedUp.length)} active in these dates.`, groups: [{ name: f.name, list: f.list }] })} />
          ))}
        </div>

        <SectionTitle>Person by person</SectionTitle>
        <PeopleTable users={users} byPerson={byPerson} onPerson={openPerson} />

        <SectionTitle>How far people get</SectionTitle>
        <Pills value={cohort} onChange={setCohort} options={[['all', `Everyone (${users.length})`], ['joined', `Joined in these dates (${joined.length})`]]} />
        <div style={card}>
          {steps.map((s, i) => (
            <BarRow key={s.name} first={i === 0} name={s.name} count={s.made.length} of={base.length}
              note={i > 0 && s.stopped.length > 0 ? `${people(s.stopped.length)} stopped before this` : null}
              onClick={() => open({ title: s.name, sub: 'All time, not just these dates.', groups: i === 0 ? [{ name: 'Joined', list: s.made }] : [{ name: 'Made it', list: s.made }, { name: 'Stopped before this', list: s.stopped }] })} />
          ))}
        </div>

        <SectionTitle>Where everyone is today</SectionTitle>
        <div style={card}>
          {groups.map((g, i) => (
            <BarRow key={g.name} first={i === 0} name={g.name} count={g.list.length} of={users.length} note={g.note}
              onClick={() => open({ title: g.name, sub: g.note, groups: [g] })} />
          ))}
        </div>

        <SectionTitle>Do they come back?</SectionTitle>
        <div style={card}>
          {comebacks.map(({ week, old, back }, i) => (
            <BarRow key={week} first={i === 0} name={`Week ${week} after joining`} count={back.length} of={old.length} note={old.length === 0 ? 'Nobody joined long enough ago yet' : null}
              onClick={() => open({ title: `Came back in week ${week}`, sub: `Of the ${people(old.length)} who joined long enough ago. ${week === 1 ? 'Week 1 is days 7 to 13.' : ''}`, groups: [{ name: 'Came back', list: back }, { name: "Didn't", list: old.filter(u => !back.includes(u)) }] })} />
          ))}
        </div>
      </div>

      {top && (
        <Panel title={person ? personName(person) : top.title} sub={person ? null : top.sub} canGoBack={stack.length > 1} onBack={() => setStack(s => s.slice(0, -1))} onClose={closePanel}>
          {person ? <PersonPanel key={person.id} user={person} events={events} rangeText={shownRange} />
            : top.events ? <EventsPanel events={top.events} usersById={usersById} onPerson={openPerson} />
              : <GroupPanel groups={top.groups} onPerson={openPerson} />}
        </Panel>
      )}
    </>
  )
}
