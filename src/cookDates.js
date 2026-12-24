// Dates for cooks: "which day did you make this?", always in the phone's own time zone.
// A day key is 'YYYY-MM-DD' (what <input type="date"> uses); a month key is 'YYYY-MM'.

const pad = n => String(n).padStart(2, '0')

export function dayKey(date) {
  const d = new Date(date)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const todayKey = () => dayKey(new Date())
export const monthOf = key => key.slice(0, 7)

export function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number)
  return monthOf(dayKey(new Date(y, m - 1 + by, 1)))
}

// When a month starts and ends, for asking the database for that month's cooks
export function monthRange(month) {
  const [y, m] = month.split('-').map(Number)
  return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 1).toISOString() }
}

// What to save as cooked_at for a picked day, or undefined to leave it alone:
// a new cook made today uses the database's "now", and an edit that keeps the same day
// keeps its exact time. Other days are saved at noon, so they stay on the right day.
export function cookedAtFor(key, original) {
  if (!key || key === (original ? dayKey(original) : todayKey())) return undefined
  const now = new Date()
  if (key >= todayKey()) return now.toISOString()
  const [y, m, d] = key.split('-').map(Number)
  // Seconds from the clock keep two cooks on the same day in the order they were logged
  return new Date(y, m - 1, d, 12, 0, now.getSeconds(), now.getMilliseconds()).toISOString()
}
