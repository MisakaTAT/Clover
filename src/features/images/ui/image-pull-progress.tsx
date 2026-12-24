import type { ImagePullViewModel } from '@/features/images/lib/image-pull-view'

interface ImagePullProgressProps {
  progress: ImagePullViewModel | null
  showPercent?: boolean
}

function LayerRow({ layer }: { layer: ImagePullViewModel['layers'][number] }) {
  const active = !layer.done && (layer.percent != null || !!layer.current)
  return (
    <div className="py-2 text-xs tabular-nums">
      <div className="flex items-center gap-2">
        <span
          className={
            'size-1.5 shrink-0 rounded-full ' +
            (layer.done ? 'bg-emerald-500' : active ? 'bg-primary' : 'bg-muted-foreground/50')
          }
        />
        <span className="shrink-0 font-mono">{layer.id}</span>
        <span className="ml-auto truncate text-muted-foreground" title={layer.status}>
          {layer.status}
        </span>
        {active && layer.percent != null && <span>{Math.round(layer.percent)}%</span>}
      </div>
      {active && (
        <div className="mt-1.5 flex items-center gap-3 pl-3.5 text-[11px] text-muted-foreground">
          {layer.percent != null && (
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary duration-300 motion-safe:transition-[width]"
                style={{ width: layer.percent + '%' }}
              />
            </div>
          )}
          {[layer.current, layer.total].filter(Boolean).join(' / ')}
        </div>
      )}
    </div>
  )
}

export function ImagePullProgressPanel({ progress, showPercent }: ImagePullProgressProps) {
  if (!progress) return null
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-center gap-2">
        <p className="truncate text-sm font-medium" title={progress.image}>
          {progress.image}
        </p>
        {showPercent && progress.percent != null && (
          <span className="text-xs text-muted-foreground">{progress.percent}%</span>
        )}
      </div>
      <p className="flex flex-wrap justify-between gap-x-3 text-xs wrap-anywhere text-muted-foreground">
        {progress.status && <span>{progress.status}</span>}
        {progress.detail && <span className="tabular-nums">{progress.detail}</span>}
      </p>
      {progress.layers.length > 0 && (
        <div className="max-h-72 divide-y overflow-y-auto">
          {progress.layers.map((layer) => (
            <LayerRow key={layer.id} layer={layer} />
          ))}
        </div>
      )}
    </div>
  )
}
