import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ContextSidebar } from '@/layouts/sider/context-sidebar'
import { DomainRail } from '@/layouts/sider/domain-rail'
import { hasContextSidebar } from '@/shared/lib/navigation'
import { cn } from '@/shared/lib/utils'

interface SiderProps {
  collapsed?: boolean
  onToggle?: () => void
  onClose?: () => void
}

export default function Sider({ collapsed, onToggle, onClose }: SiderProps) {
  const { t } = useTranslation()
  const [location, navigate] = useLocation()
  const hideContext = !hasContextSidebar(location) || Boolean(collapsed)
  const go = (path: string) => {
    onClose?.()
    navigate(path)
  }
  return (
    <nav aria-label={t('ui.nav.navigation')} className={onClose ? 'flex min-w-0' : 'hidden shrink-0 lg:flex'}>
      <DomainRail onNavigate={go} onToggleSidebar={onToggle} onClose={onClose} />
      {onClose ? (
        <ContextSidebar onNavigate={go} onClose={onClose} />
      ) : (
        <div
          aria-hidden={hideContext || undefined}
          inert={hideContext || undefined}
          className={cn(
            'shrink-0 overflow-hidden transition-[width,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            hideContext ? 'pointer-events-none w-0 opacity-0' : 'w-[220px] opacity-100'
          )}
        >
          <div
            className={cn(
              'h-full w-[220px] transition-transform duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
              hideContext ? '-translate-x-2.5' : 'translate-x-0'
            )}
          >
            <ContextSidebar onNavigate={go} />
          </div>
        </div>
      )}
    </nav>
  )
}
