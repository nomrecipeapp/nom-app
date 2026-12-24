// Cook calendar: a month at a time, with the days you cooked filled in. Tap a filled day
// to see what you made. Self-contained, so it can sit in its own tab, inside Activity, or on
// a friend's profile: it only needs a userId, and the database decides which cooks can be seen.
//
//   initialDay    'YYYY-MM-DD' to open on (for example, coming Back from a cook)
//   onSelectCook  (cook, day) when a cook is tapped
//   empty         shown instead of the calendar if they've never logged a cook
import { useState, useEffect } from 'react'
import { supabase } from './supabase'
import { IconChevronLeft, IconChevronRight } from './icons'
import { LoadError } from './ui'
import { RecipeThumbnailSmall } from './ProfileParts'
import { verdictOptions } from './recipeStyle'
import { tap } from './haptics'
import { dayKey, todayKey, monthOf, shiftMonth, monthRange } from './cookDates'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const fromKey = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d || 1) }
const longDay = key => fromKey(key).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

function groupByDay(cooks) {
  const days = {}
  for (const cook of cooks) (days[dayKey(cook.cooked_at)] ||= []).push(cook)
  return days
}

export default function CookCalendar({ userId, initialDay = null, onSelectCook, empty = null }) {
  const [month, setMonth] = useState(() => monthOf(initialDay || todayKey()))
  const [picked, setPicked] = useState(initialDay)
  const [months, setMonths] = useState({}) // { '2026-12': { '2026-12-20': [cooks] } }, kept so flipping back is instant
  const [firstMonth, setFirstMonth] = useState(undefined) // undefined = loading, null = never cooked
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  // Their very first cook: how far back the arrows go
  useEffect(() => {
    let stale = false
    supabase.from('cooks').select('cooked_at').eq('user_id', userId)
      .order('cooked_at', { ascending: true }).limit(1)
      .then(({ data, error }) => {
        if (stale) return
        if (error) setFailed(true)
        else setFirstMonth(data.length ? monthOf(dayKey(data[0].cooked_at)) : null)
      })
    return () => { stale = true }
  }, [userId, attempt])

  const loaded = !!months[month]
  useEffect(() => {
    if (loaded) return
    let stale = false
    const { from, to } = monthRange(month)
    supabase.from('cooks').select('*, recipes(*)').eq('user_id', userId)
      .gte('cooked_at', from).lt('cooked_at', to).order('cooked_at', { ascending: true })
      .then(({ data, error }) => {
        if (stale) return
        if (error) setFailed(true)
        else setMonths(m => ({ ...m, [month]: groupByDay(data.filter(c => c.recipes)) }))
      })
    return () => { stale = true }
  }, [userId, month, loaded, attempt])

  if (failed) return <LoadError compact title="Couldn't load your calendar" onRetry={() => { setFailed(false); setAttempt(n => n + 1) }} />
  if (firstMonth === null) return empty

  const today = todayKey()
  const days = months[month] || {}
  const cookedDays = Object.keys(days).sort()
  // Open each month on its latest cooked day, until they pick another
  const selected = days[picked] ? picked : cookedDays[cookedDays.length - 1]
  const cookCount = cookedDays.reduce((n, k) => n + days[k].length, 0)

  const first = fromKey(month)
  const monthName = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const cells = [
    ...Array(first.getDay()).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ]

  const canGoBack = !!firstMonth && month > firstMonth
  const canGoForward = month < monthOf(today)
  const go = by => { tap(); setMonth(shiftMonth(month, by)); setPicked(null) }
  const arrow = enabled => ({
    width: '44px', height: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'none', border: 'none', color: 'var(--clay)', cursor: enabled ? 'pointer' : 'default',
    opacity: enabled ? 1 : 0.25,
  })

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
        <button aria-label="Previous month" disabled={!canGoBack} onClick={() => go(-1)} style={arrow(canGoBack)}><IconChevronLeft size={20} strokeWidth={2.2} /></button>
        <div aria-live="polite" style={{ textAlign: 'center' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: '18px', fontWeight: '600', color: 'var(--ink)', lineHeight: 1.3 }}>{monthName}</div>
          <div style={{ fontSize: '12px', color: 'var(--muted)' }}>
            {!loaded ? 'Loading...' : cookCount === 0 ? 'No cooks logged' : `${cookCount} ${cookCount === 1 ? 'cook' : 'cooks'}`}
          </div>
        </div>
        <button aria-label="Next month" disabled={!canGoForward} onClick={() => go(1)} style={arrow(canGoForward)}><IconChevronRight size={20} strokeWidth={2.2} /></button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: '4px', justifyItems: 'center' }}>
        {WEEKDAYS.map(d => (
          <div key={d} aria-hidden="true" style={{ fontSize: '11px', fontWeight: '600', color: 'var(--muted)', padding: '4px 0' }}>{d[0]}</div>
        ))}
        {cells.map((key, i) => {
          if (!key) return <div key={`blank-${i}`} />
          const count = days[key]?.length || 0
          const number = Number(key.slice(8))
          const base = {
            width: '44px', height: '44px', maxWidth: '100%', borderRadius: '50%', padding: 0, position: 'relative',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'var(--font-body)', fontSize: '14px', background: 'none',
            border: key === today ? '1.5px solid var(--tan)' : '1.5px solid transparent',
          }
          if (count === 0) return (
            <div key={key} style={{ ...base, color: key > today ? 'var(--tan)' : 'var(--muted)' }}>{number}</div>
          )
          const on = key === selected
          return (
            <button key={key} aria-pressed={on}
              aria-label={`${longDay(key)}, ${count} ${count === 1 ? 'cook' : 'cooks'}`}
              onClick={() => { tap(); setPicked(key) }}
              style={{
                ...base, cursor: 'pointer', fontWeight: '700',
                background: on ? 'var(--clay)' : 'var(--parchment)',
                color: on ? 'var(--cream)' : 'var(--rust)',
                borderColor: on ? 'var(--clay)' : key === today ? 'var(--clay)' : 'var(--ember)',
              }}>
              {number}
              {count > 1 && (
                <span aria-hidden="true" style={{ position: 'absolute', bottom: '5px', display: 'flex', gap: '2px' }}>
                  {Array.from({ length: Math.min(count, 3) }, (_, j) => (
                    <span key={j} style={{ width: '4px', height: '4px', borderRadius: '50%', background: 'currentColor' }} />
                  ))}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {selected && (
        <div style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px solid var(--parchment)' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: '16px', fontWeight: '600', color: 'var(--ink)', marginBottom: '6px' }}>{longDay(selected)}</div>
          {days[selected].map(cook => {
            const v = verdictOptions.find(o => o.value === cook.verdict)
            return (
              <button key={cook.id} onClick={() => onSelectCook && onSelectCook(cook, selected)} style={{
                display: 'flex', alignItems: 'center', gap: '12px', width: '100%', minHeight: '52px', padding: '8px 0',
                background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'var(--font-body)',
              }}>
                <RecipeThumbnailSmall recipe={cook.photo_urls?.[0] ? { ...cook.recipes, image_url: cook.photo_urls[0] } : cook.recipes} />
                <span style={{ flex: 1, minWidth: 0, fontSize: '14px', fontWeight: '500', color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cook.recipes.title}</span>
                {v && <span style={{ flexShrink: 0, background: v.bg, border: `1px solid ${v.border}`, borderRadius: 'var(--radius-pill)', padding: '3px 9px', fontSize: '11px', fontWeight: '600', color: v.color }}>{v.label}</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
