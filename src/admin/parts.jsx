// Shared building blocks for the Admin page
import { useState } from 'react'
import { card, label } from './adminBits.js'

export function Button({ children, onClick, disabled, kind = 'primary', small, style, ...rest }) {
  const base = {
    border: 'none', borderRadius: 'var(--radius-pill)', fontFamily: 'var(--font-body)',
    fontWeight: 600, cursor: disabled ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
    padding: small ? '7px 14px' : '12px 22px', fontSize: small ? '12px' : '14px',
  }
  const kinds = {
    primary: { background: disabled ? 'var(--tan)' : 'var(--clay)', color: 'var(--cream)' },
    secondary: { background: 'transparent', color: 'var(--clay)', border: '1.5px solid var(--clay)', padding: small ? '5.5px 12.5px' : '10.5px 20.5px' },
    quiet: { background: 'var(--parchment)', color: 'var(--charcoal)' },
  }
  return <button {...rest} onClick={onClick} disabled={disabled} style={{ ...base, ...kinds[kind], ...style }}>{children}</button>
}

export function Chip({ children, tone = 'neutral' }) {
  const tones = {
    neutral: { background: 'var(--parchment)', color: 'var(--charcoal)' },
    good: { background: '#EEF4E5', color: 'var(--forest)' },
    warn: { background: '#FBEBDD', color: 'var(--rust)' },
  }
  return (
    <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 'var(--radius-pill)', fontSize: '12px', fontWeight: 600, ...tones[tone] }}>
      {children}
    </span>
  )
}

export function Switch({ on, onChange, disabled, label: aria }) {
  return (
    <button role="switch" aria-checked={on} aria-label={aria} disabled={disabled} onClick={() => onChange(!on)} style={{
      width: '52px', height: '30px', borderRadius: 'var(--radius-pill)', border: 'none', padding: '3px',
      background: on ? 'var(--sage)' : 'var(--tan)', cursor: disabled ? 'not-allowed' : 'pointer',
      display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start', flexShrink: 0,
    }}>
      <span style={{ width: '24px', height: '24px', borderRadius: '50%', background: 'var(--warm-white)', boxShadow: '0 1px 3px rgba(28,26,23,0.2)' }} />
    </button>
  )
}

// Pass onClick to make a tile tappable (it opens details). selected = its details are showing.
export function Stat({ value, title, sub, accent, onClick, selected, action = 'Details' }) {
  const body = (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
        <div style={label}>{title}</div>
        {onClick && <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--clay)' }}>{selected ? 'Close' : action}</div>}
      </div>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: '30px', fontWeight: 700, color: accent ? 'var(--clay)' : 'var(--ink)', lineHeight: 1.15, marginTop: '6px' }}>{value}</div>
      {sub && <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '4px' }}>{sub}</div>}
    </>
  )
  if (!onClick) return <div style={{ ...card, padding: '16px 18px' }}>{body}</div>
  return (
    <button onClick={onClick} aria-expanded={selected} style={{
      ...card, padding: '16px 18px', textAlign: 'left', fontFamily: 'var(--font-body)', cursor: 'pointer', width: '100%',
      border: `1.5px solid ${selected ? 'var(--clay)' : 'var(--parchment)'}`,
    }}>{body}</button>
  )
}

// Pill row used for filters inside the detail cards
export function Pills({ options, value, onChange }) {
  return (
    <div className="nom-hscroll" style={{ display: 'flex', gap: '8px', overflowX: 'auto', marginBottom: '12px' }}>
      {options.map(([key, text]) => (
        <button key={key} onClick={() => onChange(key)} aria-pressed={value === key} style={{
          border: 'none', borderRadius: 'var(--radius-pill)', padding: '7px 13px', fontFamily: 'var(--font-body)',
          fontSize: '12px', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
          background: value === key ? 'var(--clay)' : 'var(--parchment)', color: value === key ? 'var(--cream)' : 'var(--charcoal)',
        }}>{text}</button>
      ))}
    </div>
  )
}

export function SectionTitle({ children, right }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', margin: '28px 0 12px' }}>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: '22px', fontWeight: 500, color: 'var(--ink)' }}>{children}</div>
      {right}
    </div>
  )
}

export function Empty({ children }) {
  return <div style={{ ...card, textAlign: 'center', color: 'var(--muted)', fontSize: '14px', padding: '28px 20px' }}>{children}</div>
}

export function ErrorNote({ children }) {
  return <div style={{ background: '#FBEBDD', color: 'var(--rust)', borderRadius: 'var(--radius-sm)', padding: '10px 14px', fontSize: '13px', marginTop: '10px' }}>{children}</div>
}

export function DetailCard({ title, summary, children }) {
  return (
    <div style={{ ...card, marginTop: '10px' }}>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: '18px', fontWeight: 500, color: 'var(--ink)' }}>{title}</div>
      {summary && <div style={{ fontSize: '13px', color: 'var(--charcoal)', margin: '4px 0 14px', lineHeight: 1.5 }}>{summary}</div>}
      {children}
    </div>
  )
}

// A tidy list that shows 15 rows, then a Show all button
export function RowList({ rows, empty }) {
  const [all, setAll] = useState(false)
  if (rows.length === 0) return <div style={{ fontSize: '13px', color: 'var(--muted)', padding: '10px 0' }}>{empty}</div>
  const shown = all ? rows : rows.slice(0, 15)
  return (
    <>
      <div>
        {shown.map((r, i) => (
          <div key={r.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '10px 0', borderTop: i ? '1px solid var(--parchment)' : 'none' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.main}</div>
              {r.sub && <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.sub}</div>}
            </div>
            {r.right && <div style={{ fontSize: '12px', color: 'var(--charcoal)', flexShrink: 0, textAlign: 'right' }}>{r.right}</div>}
          </div>
        ))}
      </div>
      {rows.length > 15 && (
        <div style={{ marginTop: '10px' }}>
          <Button kind="quiet" small onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>
        </div>
      )}
    </>
  )
}
