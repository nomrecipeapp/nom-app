// Small switch between two ways of looking at the same thing (Activity: List / Calendar)
export default function ViewSwitch({ value, options, onChange }) {
  const index = options.findIndex(([id]) => id === value)
  return (
    <div style={{ position: 'relative', display: 'flex', background: 'var(--parchment)', borderRadius: 'var(--radius-pill)', padding: '3px', marginBottom: '16px' }}>
      <span aria-hidden="true" style={{
        position: 'absolute', top: '3px', bottom: '3px', left: '3px', width: `calc((100% - 6px) / ${options.length})`,
        background: 'var(--warm-white)', borderRadius: 'var(--radius-pill)', boxShadow: '0 1px 3px rgba(28,26,23,0.12)',
        transform: `translateX(${index * 100}%)`, transition: 'transform 0.2s ease',
      }} />
      {options.map(([id, text]) => (
        <button key={id} aria-pressed={id === value} onClick={() => id !== value && onChange(id)} style={{
          position: 'relative', flex: 1, minHeight: '44px', background: 'none', border: 'none', cursor: 'pointer',
          fontFamily: 'var(--font-body)', fontSize: '13px', fontWeight: '600', color: id === value ? 'var(--ink)' : 'var(--muted)',
        }}>{text}</button>
      ))}
    </div>
  )
}
