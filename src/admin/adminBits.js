// Formatting and shared styles for the Admin page (design system tokens only, no hover states)
export const TZ = 'America/Chicago'

// ── Formatting ──
export const money = (n, digits = 2) => `$${Number(n || 0).toFixed(digits)}`
export const smallMoney = (n) => {
  const v = Number(n || 0)
  if (v === 0) return '$0'
  return v < 0.1 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`
}
export const shortDate = (d) => d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ }) : ''
export function ago(d) {
  if (!d) return 'never'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86400000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return shortDate(d)
}
export const isToday = (d) => d && shortDate(d) === shortDate(new Date())

export const personName = (u) => u.full_name || u.username || u.email || 'No name yet'
export const DAY = 86400000
export const within = (d, days) => d && Date.now() - new Date(d).getTime() < days * DAY
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
export const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }

export const card = {
  background: 'var(--warm-white)', border: '1px solid var(--parchment)',
  borderRadius: 'var(--radius-md)', padding: '18px 20px',
}
export const label = { fontSize: '11px', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)' }
export const inputStyle = {
  width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-sm)',
  border: '1.5px solid var(--tan)', background: 'var(--cream)', color: 'var(--ink)',
  fontFamily: 'var(--font-body)', fontSize: '15px', outline: 'none',
}
