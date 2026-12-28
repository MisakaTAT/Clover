import type { ComponentProps, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, type LucideIcon } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { cn } from '@/shared/lib/utils'
import { SearchInput } from '@/shared/components/search-input'

interface PageToolbarProps {
  children?: ReactNode
  left?: ReactNode
  right?: ReactNode
  tools?: ReactNode
  className?: string
}

export function PageToolbar({ children, left, right, tools, className }: PageToolbarProps) {
  const { t } = useTranslation()
  return (
    <div
      data-slot="page-toolbar"
      className={cn(
        '@container flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 overflow-x-auto border-b px-4 py-3 whitespace-nowrap',
        className
      )}
    >
      <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2 empty:hidden @max-xl:basis-full">
        {left}
        {children}
      </div>
      {(right || tools) && (
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          {right}
          {tools && <ButtonGroup aria-label={t('ui.common.actions')}>{tools}</ButtonGroup>}
        </div>
      )}
    </div>
  )
}

export function ToolbarSearch(props: Pick<ComponentProps<typeof SearchInput>, 'value' | 'onChange' | 'placeholder'>) {
  return <SearchInput pageSearch className="max-w-64 min-w-32 flex-1 @max-xl:max-w-none" {...props} />
}

type ToolbarButtonProps = ComponentProps<typeof Button> & {
  icon: LucideIcon
  label: string
  iconOnly?: boolean
  busy?: boolean
}

// Collapse secondary labels against the available workspace width, including when the sidebar is open.
export function ToolbarButton({
  icon: Icon,
  label,
  iconOnly,
  busy,
  className,
  children,
  ...props
}: ToolbarButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      title={label}
      aria-label={label}
      aria-busy={busy}
      size={iconOnly ? 'icon' : 'default'}
      className={cn(!iconOnly && '@max-5xl:min-w-8 @max-5xl:px-1.5', className)}
      {...props}
    >
      {busy ? <Loader2 className="animate-spin" /> : <Icon />}
      {!iconOnly && <span className="@max-5xl:hidden">{label}</span>}
      {children}
    </Button>
  )
}

export function ToolbarFilters({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5 dark:bg-black/25 dark:ring-1 dark:ring-white/[0.06] [&>button]:rounded-md [&>button]:text-muted-foreground [&>button:hover]:text-foreground [&>button[aria-pressed=true]]:bg-card [&>button[aria-pressed=true]]:text-foreground [&>button[aria-pressed=true]]:shadow-xs [&>button[aria-pressed=true]]:ring-1 [&>button[aria-pressed=true]]:ring-border/60 dark:[&>button[aria-pressed=true]]:bg-secondary dark:[&>button[aria-pressed=true]]:ring-white/10"
    >
      {children}
    </div>
  )
}
