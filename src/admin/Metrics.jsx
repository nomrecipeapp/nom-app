// Metrics tab: a dashboard you can click around in. Pick dates, then tap any number, bar or row
// and everything else narrows to those people (tap it again to clear). Tap a name for their timeline.
// Counts are people, since Nom is small enough that names say more than percents.
// Data: admin_engagement() in supabase/sql/2026-12-24-admin-engagement.sql
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import { TZ, shortDate, ago, personName, plural, card, label, inputStyle } from './adminBits.js'
import { Button, Chip, Pills, ErrorNote, Switch } from './parts.jsx'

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

// ── Lists ──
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

const lastLine = (u) => u.last_kind ? `Last: ${KINDS[u.last_kind][0].toLowerCase().replace('nom', 'Nom').replace('cookbook', 'Cookbook').replace(/\bai\b/, 'AI')}, ${ago(u.last_seen)}` : 'No activity yet'

// One person: who they are and everything they did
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

// Slides over the page
function Panel({ title, onClose, children }) {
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
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '14px' }}>
          <Button kind="quiet" small onClick={onClose}>Close</Button>
        </div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: 600, color: 'var(--ink)', lineHeight: 1.2 }}>{title}</div>
        <div style={{ height: '8px' }} />
        {children}
      </div>
    </div>
  )
}

// ── Dashboard pieces ──
const css = `
  .nm-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 12px; align-items: stretch; }
  .nm-2 { grid-column: span 2; } .nm-4 { grid-column: span 4; } .nm-5 { grid-column: span 5; }
  .nm-7 { grid-column: span 7; } .nm-8 { grid-column: span 8; }
  .nm-scroll { overflow: auto; max-height: 760px; }
  @media (max-width: 900px) {
    .nm-4, .nm-5, .nm-7, .nm-8 { grid-column: span 12; }
    .nm-2 { grid-column: span 6; }
    .nm-scroll { max-height: 480px; }
  }
`

function Card({ title, note, right, size, children, flush }) {
  return (
    <section className={size} style={{ ...card, borderRadius: 'var(--radius-sm)', padding: flush ? '16px 0 12px' : '16px 18px', minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px 12px', padding: flush ? '0 18px' : 0, marginBottom: '10px' }}>
        <h2 style={{ fontFamily: 'var(--font-body)', fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>{title}</h2>
        {right}
      </div>
      {children}
      {note && <div style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: 1.5, marginTop: '10px', padding: flush ? '0 18px' : 0 }}>{note}</div>}
    </section>
  )
}

// Selected things keep full color and everything beside them fades, like Tableau
const fade = (selected, anySelected) => anySelected && !selected ? 0.4 : 1

function Kpi({ title, value, sub, selected, dimmed, onClick }) {
  return (
    <button className="nm-2" aria-pressed={selected} onClick={onClick} style={{
      ...card, borderRadius: 'var(--radius-sm)', padding: '14px 16px', textAlign: 'left', fontFamily: 'var(--font-body)', cursor: 'pointer',
      display: 'flex', flexDirection: 'column', justifyContent: 'flex-start',
      border: `1.5px solid ${selected ? 'var(--clay)' : 'var(--parchment)'}`, opacity: dimmed ? 0.4 : 1,
    }}>
      <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--charcoal)' }}>{title}</span>
      <span style={{ fontFamily: 'var(--font-display)', fontSize: '34px', fontWeight: 700, color: 'var(--ink)', lineHeight: 1.2 }}>{value}</span>
      <span style={{ fontSize: '12px', color: 'var(--muted)' }}>{sub}</span>
    </button>
  )
}

// One bar in a bar list: name, bar, number of people. `extra` is a small second button (who didn't).
function Bar({ name, count, max, detail, selected, dimmed, onClick, extra }) {
  return (
    <div style={{ opacity: dimmed ? 0.4 : 1 }}>
      <button aria-pressed={selected} onClick={onClick} style={{
        display: 'grid', gridTemplateColumns: 'minmax(0, 42%) 1fr 28px', alignItems: 'center', gap: '10px', width: '100%', minHeight: '36px',
        padding: '4px 6px', margin: '0 -6px', boxSizing: 'content-box', border: 'none', borderRadius: '8px', cursor: 'pointer', textAlign: 'left',
        background: selected ? 'var(--parchment)' : 'none', fontFamily: 'var(--font-body)', fontSize: '13px', color: 'var(--ink)',
      }}>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontWeight: 600, lineHeight: 1.3 }}>{name}</span>
          {detail && <span style={{ display: 'block', fontSize: '11px', color: 'var(--muted)', lineHeight: 1.3 }}>{detail}</span>}
        </span>
        <span style={{ display: 'block', height: '16px' }}>
          <span style={{ display: 'block', height: '100%', width: `${max ? (count / max) * 100 : 0}%`, minWidth: count ? '3px' : 0, background: 'var(--clay)', borderRadius: '0 4px 4px 0' }} />
        </span>
        <b style={{ textAlign: 'right', fontSize: '15px' }}>{count}</b>
      </button>
      {extra && (
        <button aria-pressed={extra.selected} onClick={extra.onClick} style={{
          minHeight: '28px', padding: '2px 8px', margin: '0 0 4px -8px', border: 'none', borderRadius: '8px', cursor: 'pointer', fontFamily: 'var(--font-body)', fontSize: '12px',
          fontWeight: 600, color: 'var(--rust)', background: extra.selected ? 'var(--parchment)' : 'none',
        }}>{extra.text}</button>
      )}
    </div>
  )
}

// Active people per day (or week). Dark = did something, light = only looked.
function ActiveChart({ events, from, to, isPicked, anyPicked, onPick }) {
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
  const H = 190
  const key = (color, text) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: color }} />{text}
    </span>
  )
  return (
    <Card size="nm-8" title={`Active people per ${weekly ? 'week' : 'day'}`} right={
      <span style={{ display: 'flex', gap: '14px', fontSize: '12px', color: 'var(--charcoal)' }}>{key('var(--clay)', 'Did something')}{key('var(--ember)', 'Only looked')}</span>
    }>
      <div style={{ display: 'flex', gap: '8px' }}>
        <div style={{ height: `${H}px`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', fontSize: '11px', color: 'var(--muted)', textAlign: 'right' }}>
          <span style={{ lineHeight: 1 }}>{max}</span><span style={{ lineHeight: 1 }}>0</span>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: '2px', height: `${H}px`, borderTop: '1px solid var(--parchment)', borderBottom: '1px solid var(--tan)' }}>
            {bars.map(b => {
              const when = rangeLabel(b.start, b.end)
              const text = `${when}: ${people(b.all.size)} active, ${b.did.size} did something`
              const did = (b.did.size / max) * (H - 2)
              const looked = ((b.all.size - b.did.size) / max) * (H - 2)
              return (
                <button key={b.start} aria-label={text} title={text} aria-pressed={isPicked(b.start)} onClick={() => onPick(b, when)} style={{
                  flex: 1, minWidth: 0, height: '100%', padding: 0, border: 'none', background: 'none', cursor: 'pointer', opacity: fade(isPicked(b.start), anyPicked),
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
    </Card>
  )
}

// Everyone side by side: darker cells = more. Tap a column to sort, or a name for their timeline.
function PeopleTable({ users, byPerson, onPerson }) {
  const [sort, setSort] = useState(0)
  const rows = useMemo(() => users
    .map(user => ({ user, values: COLUMNS.map(([, count]) => count(byPerson.get(user.id) || [])) }))
    .sort((a, b) => b.values[sort] - a.values[sort] || b.values[0] - a.values[0] || personName(a.user).localeCompare(personName(b.user))),
  [users, byPerson, sort])
  const max = COLUMNS.map((_, i) => Math.max(1, ...rows.map(r => r.values[i])))
  const sticky = { position: 'sticky', left: 0, background: 'var(--warm-white)', textAlign: 'left', zIndex: 1 }
  const top = { position: 'sticky', top: 0, background: 'var(--warm-white)', zIndex: 2 }
  const button = { background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-body)', width: '100%' }
  if (rows.length === 0) return <div style={{ padding: '0 18px' }}><Nothing>Nobody matches.</Nothing></div>
  return (
    <div className="nm-scroll">
      <table style={{ borderCollapse: 'separate', borderSpacing: '2px', width: '100%', minWidth: '600px', fontSize: '13px' }}>
        <thead>
          <tr>
            <th scope="col" style={{ ...sticky, ...top, zIndex: 3, paddingLeft: '16px', fontSize: '11px', color: 'var(--muted)', width: '150px' }}>Name</th>
            {COLUMNS.map(([title], i) => (
              <th key={title} scope="col" aria-sort={sort === i ? 'descending' : 'none'} style={{ ...top, padding: 0 }}>
                <button onClick={() => setSort(i)} style={{ ...button, minHeight: '36px', padding: '0 4px', fontSize: '11px', fontWeight: 700, color: sort === i ? 'var(--clay)' : 'var(--muted)', textDecoration: sort === i ? 'underline' : 'none', textUnderlineOffset: '4px' }}>{title}</button>
              </th>
            ))}
            <th scope="col" style={{ ...top, fontSize: '11px', color: 'var(--muted)', paddingRight: '16px', textAlign: 'right' }}>Last seen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ user, values }) => (
            <tr key={user.id}>
              <th scope="row" style={{ ...sticky, padding: 0 }}>
                <button onClick={() => onPerson(user.id)} style={{ ...button, minHeight: '36px', padding: '4px 6px 4px 16px', textAlign: 'left', fontSize: '13px', fontWeight: 600, color: 'var(--ink)', lineHeight: 1.25 }}>{personName(user)}</button>
              </th>
              {values.map((v, i) => (
                <td key={i} style={{ position: 'relative', textAlign: 'center', fontWeight: v ? 700 : 400, color: v ? 'var(--ink)' : 'var(--tan)' }}>
                  {v > 0 && <span aria-hidden="true" style={{ position: 'absolute', inset: 0, borderRadius: '4px', background: 'var(--ember)', opacity: 0.15 + 0.75 * (v / max[i]) }} />}
                  <span style={{ position: 'relative' }}>{v}</span>
                </td>
              ))}
              <td style={{ textAlign: 'right', fontSize: '12px', color: 'var(--charcoal)', paddingRight: '16px', whiteSpace: 'nowrap' }}>{ago(user.last_seen)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const ofKind = (list, kinds) => kinds ? list.filter(e => kinds.includes(e.k)) : list
const peopleIn = list => new Set(list.map(e => e.u))

// ── The tab ──
export default function Metrics({ refreshedAt }) {
  const [preset, setPreset] = useState('30')
  const [range, setRange] = useState(() => presetRange('30'))
  const [draft, setDraft] = useState(range)
  const [showTests, setShowTests] = useState(false)
  const [loaded, setLoaded] = useState(null) // { data, range, now }
  const [error, setError] = useState(null)
  // What's tapped: { card, key, title, ids (Set of people), match (which events it's about) }
  const [filter, setFilter] = useState(null)
  const [tableView, setTableView] = useState('people')
  const [personId, setPersonId] = useState(null)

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

  const closePerson = useCallback(() => setPersonId(null), [])
  const loading = loaded?.range !== range && !error

  function show(next) { setError(null); setFilter(null); setRange(next) }
  function choose(key) {
    setPreset(key)
    if (key === 'custom') setDraft(isAll ? presetRange('30') : range)
    else show(presetRange(key))
  }

  const m = useMemo(() => {
    if (!loaded) return null
    const { data, range: r } = loaded
    const users = data.users.filter(u => showTests || !u.internal)
    const usersById = new Map(users.map(u => [u.id, u]))
    const known = data.events.filter(e => usersById.has(e.u))
    const from = r.from === FIRST_DAY && users.length ? users.reduce((min, u) => dayOf(u.joined_at) < min ? dayOf(u.joined_at) : min, r.to) : r.from
    return {
      users, usersById, from, to: r.to,
      events: known.filter(e => dayOf(e.at) >= r.from), before: known.filter(e => dayOf(e.at) < r.from),
      since: data.opens_since ? dayOf(data.opens_since) : null, screensSince: data.screens_since,
    }
  }, [loaded, showTests])

  // The same numbers twice: everyone, and only the people in the current filter.
  // The card you tapped keeps showing everyone, so you can tap a different part of it.
  const views = useMemo(() => {
    if (!m) return null
    const all = { users: m.users, events: m.events, before: m.before }
    if (!filter) return { all, filtered: all }
    const has = id => filter.ids.has(id)
    return { all, filtered: { users: m.users.filter(u => has(u.id)), events: m.events.filter(e => has(e.u)), before: m.before.filter(e => has(e.u)) } }
  }, [m, filter])

  const toolbar = (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '4px 16px', margin: '20px 0 0' }}>
      <div style={{ minWidth: 0, maxWidth: '100%' }}><Pills value={preset} onChange={choose} options={PRESETS} /></div>
      <span style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--muted)', marginBottom: '12px' }}>
        Include test accounts <Switch on={showTests} onChange={on => { setFilter(null); setShowTests(on) }} label="Include me and test accounts" />
      </span>
      {preset === 'custom' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', marginBottom: '12px', width: '100%' }}>
          {[['from', 'From'], ['to', 'To']].map(([k, text]) => (
            <label key={k} style={{ fontSize: '12px', color: 'var(--muted)', flex: '1 1 130px', maxWidth: '190px' }}>{text}
              <input type="date" min={FIRST_DAY} max={dayOf(new Date())} value={draft[k]} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))} style={{ ...inputStyle, marginTop: '4px', minWidth: 0 }} />
            </label>
          ))}
          <Button disabled={!draft.from || !draft.to || draft.from > draft.to} onClick={() => show({ ...draft })}>Show</Button>
        </div>
      )}
    </div>
  )
  if (error) return <>{toolbar}<ErrorNote>{error}</ErrorNote></>
  if (!m) return <>{toolbar}<div style={{ textAlign: 'center', color: 'var(--muted)', padding: '40px 0' }}>Loading...</div></>

  const { usersById, from, to, since, screensSince } = m
  const { all, filtered } = views
  const shownRange = isAll ? 'All time' : rangeLabel(from, to)
  const viewFor = name => filter?.card === name ? all : filtered

  // Props for anything tappable: tap to filter to these people, tap again to clear
  function tappable(cardName, key, title, ids, match = null) {
    const selected = filter?.card === cardName && filter.key === key
    return {
      selected, dimmed: filter?.card === cardName && !selected,
      onClick: () => setFilter(selected ? null : { card: cardName, key, title, ids: new Set(ids), match }),
    }
  }
  const idsOf = list => list.map(u => u.id)

  // ── Top numbers. The comparison is skipped when opens weren't being recorded back then. ──
  const k = viewFor('kpi')
  const tracked = since && prevFrom >= since
  function kpi(title, kinds, { platform, times, needsTracking } = {}) {
    const match = e => (!kinds || kinds.includes(e.k)) && (!platform || e.x === platform)
    const now = k.events.filter(match)
    const ids = peopleIn(now)
    const value = times ? now.length : ids.size
    const old = k.before.filter(match)
    const was = times ? old.length : peopleIn(old).size
    const parts = times ? [`by ${people(ids.size)}`] : [times === undefined && !kinds ? `of ${k.users.length} members` : ids.size === 1 ? 'person' : 'people']
    if (!isAll && (!needsTracking || tracked)) parts.push(value === was ? 'same as before' : `${value > was ? 'up' : 'down'} from ${was}`)
    return <Kpi key={title} title={title} value={value} sub={parts.join(' · ')} {...tappable('kpi', title, title, ids, match)} />
  }
  const joined = k.users.filter(u => dayOf(u.joined_at) >= from && dayOf(u.joined_at) <= to)

  // ── What they did ──
  const b = viewFor('breakdown')
  const breakdown = BREAKDOWN.map(([title, kinds]) => [title, kinds.map(kind => {
    const list = ofKind(b.events, [kind])
    return { kind, list, ids: peopleIn(list) }
  })])
  const breakdownMax = Math.max(1, ...breakdown.flatMap(([, rows]) => rows.map(r => r.ids.size)))

  // ── How many different days each active person showed up ──
  const daysByUser = new Map()
  viewFor('often').events.forEach(e => {
    if (!daysByUser.has(e.u)) daysByUser.set(e.u, new Set())
    daysByUser.get(e.u).add(dayOf(e.at))
  })
  const often = [['1 day', 1, 1], ['2 to 3 days', 2, 3], ['4 to 7 days', 4, 7], ['8 or more days', 8, Infinity]]
    .map(([name, min, max]) => ({ name, ids: [...daysByUser].filter(([, d]) => d.size >= min && d.size <= max).map(([id]) => id) }))
  const oftenMax = Math.max(1, ...often.map(o => o.ids.length))

  // ── How far they got: each step only counts people who made the one before it ──
  const funnelUsers = viewFor('funnel').users
  const steps = [
    ['Joined', () => true], ['Finished setup', u => u.onboarded], ['Saved a recipe', u => u.recipes > 0],
    ['Logged a cook', u => u.cooks > 0], ['Cooked again', u => u.cooks > 1],
  ].reduce((list, [name, test]) => {
    const prev = list.length ? list[list.length - 1].made : funnelUsers
    return [...list, { name, made: prev.filter(test), stopped: prev.filter(u => !test(u)) }]
  }, [])

  // ── Where they are today (doesn't depend on the dates) ──
  const isActive = u => u.last_seen && loaded.now - new Date(u.last_seen).getTime() < QUIET_DAYS * DAY
  const todayUsers = viewFor('today').users
  const quiet = todayUsers.filter(u => !isActive(u))
  const groups = [
    ['Active', `in the last ${QUIET_DAYS} days`, todayUsers.filter(isActive)],
    ['Quiet, cooked before', 'best to win back', quiet.filter(u => u.cooks > 0)],
    ['Quiet, never cooked', 'has recipes waiting', quiet.filter(u => !u.cooks && u.recipes > 0)],
    ['Quiet, never saved', 'never really started', quiet.filter(u => !u.cooks && !u.recipes)],
  ]
  const groupMax = Math.max(1, ...groups.map(g => g[2].length))

  // ── Of people who joined long enough ago, who did anything in week N ──
  const comebackUsers = viewFor('comeback').users
  const comebacks = [1, 2, 4, 8].map(week => {
    const old = comebackUsers.filter(u => loaded.now - new Date(u.joined_at).getTime() >= (week + 1) * 7 * DAY)
    return { week, old, back: old.filter(u => u.weeks.includes(week)), gone: old.filter(u => !u.weeks.includes(week)) }
  })
  const comebackMax = Math.max(1, ...comebacks.map(c => c.old.length))

  const chart = viewFor('chart')
  const byPerson = new Map()
  filtered.events.forEach(e => byPerson.has(e.u) ? byPerson.get(e.u).push(e) : byPerson.set(e.u, [e]))
  const timeline = filter?.match ? filtered.events.filter(filter.match) : filtered.events
  const person = personId && usersById.get(personId)

  return (
    <>
      <style>{css}</style>
      {toolbar}

      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 12px', minHeight: '44px', marginBottom: '6px', fontSize: '13px', color: 'var(--charcoal)' }}>
        <b style={{ whiteSpace: 'nowrap' }}>{loading ? 'Loading...' : shownRange}</b>
        <span style={{ color: 'var(--muted)' }}>{filter ? `Showing only: ${filter.title}` : 'Tap anything to filter the whole page to those people.'}</span>
      </div>

      <div className="nm-grid" style={{ opacity: loading ? 0.5 : 1 }}>
        {kpi('Active', null, { needsTracking: true })}
        {kpi('Did something', DOING)}
        {kpi('In the app', ['open'], { platform: 'app', needsTracking: true })}
        {kpi('On the website', ['open'], { platform: 'web', needsTracking: true })}
        {kpi('Cooks logged', ['cook'], { times: true })}
        <Kpi title="New members" value={joined.length} sub={`${joined.filter(u => u.cooks > 0).length} have cooked`} {...tappable('kpi', 'new', 'New members', idsOf(joined))} />

        <ActiveChart events={chart.events} from={from} to={to} anyPicked={filter?.card === 'chart'} isPicked={start => filter?.card === 'chart' && filter.key === start}
          onPick={(bar, when) => tappable('chart', bar.start, `Active ${when}`, bar.all, e => { const d = dayOf(e.at); return d >= bar.start && d <= bar.end }).onClick()} />

        <Card size="nm-4" title="How many days they showed up" note={`People active ${isAll ? 'so far' : 'in these dates'}, by number of different days.`}>
          {often.map(o => <Bar key={o.name} name={o.name} count={o.ids.length} max={oftenMax} {...tappable('often', o.name, `Active on ${o.name}`, o.ids)} />)}
        </Card>

        <Card size="nm-5" title="What they did" note={<>Bars count people. {screensSince ? '' : 'Cookbook, search and friend profiles start recording with app version 1.0.5. '}AI imports include tries that were never saved.</>}>
          {breakdown.map(([title, rows], g) => (
            <div key={title} style={{ marginTop: g ? '12px' : 0 }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', marginBottom: '2px' }}>{title}</div>
              {rows.map(({ kind, list, ids }) => (
                <Bar key={kind} name={KINDS[kind][0]} count={ids.size} max={breakdownMax}
                  detail={SCREENS.includes(kind) && !screensSince ? 'from 1.0.5' : list.length ? `${list.length} ${list.length === 1 ? 'time' : 'times'}` : null}
                  {...tappable('breakdown', kind, KINDS[kind][0], ids, e => e.k === kind)} />
              ))}
            </div>
          ))}
        </Card>

        <Card size="nm-7" flush title={`${filter ? filter.title : 'Everyone'}: ${people(filtered.users.length)}`} right={<CopyEmails key={filter?.title} list={filtered.users} />}
          note={tableView === 'people' ? 'Darker means more. Tap a column to sort, or a name for their timeline.' : null}>
          <div style={{ padding: '0 18px' }}>
            <Pills value={tableView} onChange={setTableView} options={[['people', 'People'], ['timeline', `Timeline (${timeline.length})`]]} />
          </div>
          {tableView === 'people'
            ? <PeopleTable users={filtered.users} byPerson={byPerson} onPerson={setPersonId} />
            : <div className="nm-scroll" style={{ padding: '0 18px' }}><EventList events={timeline} usersById={usersById} onPerson={setPersonId} /></div>}
        </Card>

        <Card size="nm-4" title="How far they got" note="All time, not just these dates.">
          {steps.map((s, i) => (
            <Bar key={s.name} name={s.name} count={s.made.length} max={funnelUsers.length} detail={i ? `${percent(s.made.length, funnelUsers.length)}%` : null}
              {...tappable('funnel', s.name, s.name, idsOf(s.made))}
              extra={s.stopped.length > 0 && { text: `${s.stopped.length} stopped before this`, ...tappable('funnel', `${s.name}-stopped`, `Stopped before: ${s.name.toLowerCase()}`, idsOf(s.stopped)) }} />
          ))}
        </Card>

        <Card size="nm-4" title="Where they are today" note="Active means opened Nom, opened a recipe or did something.">
          {groups.map(([name, detail, list]) => <Bar key={name} name={name} detail={detail} count={list.length} max={groupMax} {...tappable('today', name, name, idsOf(list))} />)}
        </Card>

        <Card size="nm-4" title="Do they come back?" note="Only counts people who joined long enough ago. Week 1 is days 7 to 13.">
          {comebacks.map(({ week, old, back, gone }) => (
            <Bar key={week} name={`Week ${week}`} detail={old.length ? `of ${old.length} · ${percent(back.length, old.length)}%` : 'nobody yet'} count={back.length} max={comebackMax}
              {...tappable('comeback', week, `Came back in week ${week}`, idsOf(back))}
              extra={gone.length > 0 && { text: `${gone.length} didn't`, ...tappable('comeback', `${week}-gone`, `Didn't come back in week ${week}`, idsOf(gone)) }} />
          ))}
        </Card>
      </div>

      <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '12px', lineHeight: 1.5 }}>
        {since ? `App and recipe opens have been recorded since ${dayLabel(since)}.` : 'App opens start recording as people use Nom.'} Before that, only each person's latest opens are known, so older days look quieter than they were.
      </div>

      {/* Stays on screen while you scroll, so you always know a filter is on */}
      {filter && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(var(--safe-bottom) + 20px)', zIndex: 10, display: 'flex', justifyContent: 'center', padding: '0 20px', pointerEvents: 'none' }}>
          <Button onClick={() => setFilter(null)} aria-label={`Clear filter: ${filter.title}`} style={{ pointerEvents: 'auto', boxShadow: '0 6px 20px rgba(28,26,23,0.25)', whiteSpace: 'normal' }}>{filter.title} ({filter.ids.size}) · Clear</Button>
        </div>
      )}

      {person && (
        <Panel title={personName(person)} onClose={closePerson}>
          <PersonPanel key={person.id} user={person} events={m.events} rangeText={shownRange} />
        </Panel>
      )}
    </>
  )
}
