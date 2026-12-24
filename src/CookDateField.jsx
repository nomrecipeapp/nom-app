// "When did you make it?" on Log a Cook, Edit Cook and Add recipe.
// value is a 'YYYY-MM-DD' day, or '' for today.
import { todayKey } from './cookDates'

export default function CookDateField({ value, onChange }) {
  const today = todayKey()
  return (
    <div>
      <label htmlFor="cook-date" style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: 'var(--charcoal)', marginBottom: '6px', letterSpacing: '0.04em' }}>When did you make it?</label>
      <input id="cook-date" type="date" max={today} value={value || today}
        onChange={e => {
          const picked = e.target.value
          // Cleared, today or a future day all mean today
          onChange(!picked || picked >= today ? '' : picked)
        }}
        style={{
          display: 'block', width: '100%', minWidth: 0, minHeight: '44px', padding: '10px 14px', boxSizing: 'border-box',
          WebkitAppearance: 'none', appearance: 'none', textAlign: 'left',
          border: '1.5px solid var(--tan)', borderRadius: 'var(--radius-md)', background: 'var(--cream)',
          fontFamily: 'var(--font-body)', fontSize: '16px', color: 'var(--ink)', outline: 'none',
        }} />
    </div>
  )
}
