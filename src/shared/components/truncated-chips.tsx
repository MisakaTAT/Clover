const chipClassName =
  'inline-block rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground'

export function TruncatedChips({ items }: { items: string[] }) {
  const list = items.map((s) => s.trim()).filter(Boolean)
  if (list.length === 0) return <span>-</span>

  const visible = list.slice(0, 2)
  const hiddenCount = list.length - visible.length

  return (
    <div className="flex flex-wrap gap-1" title={list.join(', ')}>
      {visible.map((item, i) => (
        <span key={`${i}-${item}`} className={`${chipClassName} truncate`} style={{ maxWidth: 200 }}>
          {item}
        </span>
      ))}
      {hiddenCount > 0 ? <span className={chipClassName}>+{hiddenCount}</span> : null}
    </div>
  )
}
