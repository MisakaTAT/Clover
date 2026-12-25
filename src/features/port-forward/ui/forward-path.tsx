import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

interface ForwardPathProps {
  local: ReactNode
  localTitle?: string
  name: string
  port: number
  onOpen?: () => void
}

export function ForwardPath({ local, localTitle, name, port, onOpen }: ForwardPathProps) {
  const { t } = useTranslation()
  const host = name.includes(':') && !name.startsWith('[') ? '[' + name + ']' : name
  const titleLocal = localTitle ?? (typeof local === 'string' ? local : '')
  return (
    <span
      className="flex min-w-0 items-center gap-2 font-mono text-xs text-foreground"
      title={titleLocal + ' → ' + host + ':' + port}
    >
      {onOpen ? (
        <button
          type="button"
          className="relative shrink-0 cursor-pointer underline decoration-dotted underline-offset-4 hover:text-primary focus-visible:text-primary"
          title={t('ui.portForward.openWeb')}
          onClick={onOpen}
        >
          {local}
        </button>
      ) : (
        <span className="shrink-0">{local}</span>
      )}
      <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 items-baseline font-medium">
        <span className="truncate">{host}</span>
        <span className="shrink-0">:{port}</span>
      </span>
    </span>
  )
}
