import { useTranslation } from 'react-i18next'
import { ArrowUpRight, ChevronRight, Focus, X } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import type { TopologyGraph, TopologyNode } from '@/types/app-bindings'
import { resources } from '@/features/topology/ui/resources'

interface Props {
  node: TopologyNode
  graph: TopologyGraph
  focused: boolean
  onFocus: () => void
  onOpen: () => void
  onSelect: (id: string) => void
  onClose: () => void
}

export function NodeDetails({ node, graph, focused, onFocus, onOpen, onSelect, onClose }: Props) {
  const { t } = useTranslation()
  const [, title, Icon, color] = resources[node.kind]
  const links = new Map<string, string>()
  for (const e of graph.edges) {
    if (e.source === node.id) links.set(e.target, e.label)
    if (e.target === node.id) links.set(e.source, e.label)
  }
  const connected = graph.nodes.filter((n) => links.has(n.id))
  return (
    <aside
      aria-label={node.label}
      className="flex min-h-0 w-72 max-w-[46%] shrink-0 flex-col border-l bg-background text-xs motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in-0 @max-xl:max-h-[48%] @max-xl:w-full @max-xl:max-w-none @max-xl:border-t @max-xl:border-l-0 @max-xl:motion-safe:slide-in-from-bottom-2 @xl:absolute @xl:inset-y-0 @xl:right-0 @xl:z-10 @xl:shadow-lg @xl:motion-safe:slide-in-from-right-2"
    >
      <div className="min-h-0 overflow-y-auto">
        <div className="space-y-2 border-b px-4 py-3 select-text">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Icon size={16} color={color} />
            {t(title)}
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1 ml-auto"
              aria-label={t('ui.common.close')}
              onClick={onClose}
            >
              <X />
            </Button>
          </div>
          <h3 className="text-sm font-semibold wrap-anywhere">{node.label || node.resource_id}</h3>
          {(node.status || node.subtitle) && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 wrap-anywhere text-muted-foreground">
              {node.subtitle && (
                <span className={node.kind === 'container' ? 'font-mono' : undefined}>{node.subtitle}</span>
              )}
              {node.status && <span className="font-medium text-foreground">{node.status}</span>}
            </div>
          )}
          {node.resource_id !== node.label && (
            <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{node.resource_id}</p>
          )}
        </div>
        <h4 className="px-4 pt-4 pb-2 font-semibold">
          {t('ui.topology.connections')}{' '}
          <span className="ml-1 text-muted-foreground tabular-nums">{connected.length}</span>
        </h4>
        <div className="px-2 pb-3">
          {connected.map((n) => {
            const [, label, ResourceIcon, tone] = resources[n.kind]
            return (
              <button
                key={n.id}
                type="button"
                title={t(label) + ' · ' + n.label}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-muted"
                onClick={() => onSelect(n.id)}
              >
                <ResourceIcon size={15} color={tone} className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{n.label}</span>
                  {links.get(n.id) && (
                    <span className="mt-1 block font-mono text-2xs wrap-anywhere text-muted-foreground">
                      {links.get(n.id)}
                    </span>
                  )}
                </span>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
            )
          })}
        </div>
      </div>
      <div className="mt-auto flex h-9 shrink-0 items-center gap-2 border-t px-3">
        {connected.length > 0 && (
          <Button className="flex-1" variant="outline" size="xs" aria-pressed={focused} onClick={onFocus}>
            <Focus />
            {t(focused ? 'ui.topology.unfocus' : 'ui.topology.focus')}
          </Button>
        )}
        <Button size="xs" className="flex-1" onClick={onOpen}>
          {t('ui.common.details')}
          <ArrowUpRight />
        </Button>
      </div>
    </aside>
  )
}
