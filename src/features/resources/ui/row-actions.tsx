import { Menu } from '@base-ui/react/menu'
import { LoaderCircle, MoreHorizontal } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/shared/lib/utils'
import { buttonVariants } from '@/shared/ui/button'

const actionClass = buttonVariants({ variant: 'ghost', size: 'icon-sm' })

export function RowAction({ className, title, ...props }: ComponentProps<'button'> & { title: string }) {
  return (
    <button
      type="button"
      data-slot="button"
      title={title}
      aria-label={title}
      className={cn(actionClass, className)}
      {...props}
    />
  )
}

export function RowMenuTrigger({ id, busy, title }: { id: string; busy?: boolean; title?: string }) {
  const { t } = useTranslation()
  const label = t('ui.common.moreActions')
  return (
    <Menu.Trigger
      payload={id}
      data-slot="dropdown-menu-trigger"
      className={actionClass}
      title={title ?? label}
      aria-label={label}
    >
      {busy ? <LoaderCircle className="animate-spin text-primary" /> : <MoreHorizontal />}
    </Menu.Trigger>
  )
}

interface RowMenuProps<T> {
  children: ReactNode
  data: T[]
  getRowId: (item: T) => string
  renderActions: (item: T) => ReactNode
}

// All row triggers share one menu. Resolve the current record after sorting or a background refresh.
export function RowMenu<T>({ children, data, getRowId, renderActions }: RowMenuProps<T>) {
  return (
    <Menu.Root<string>>
      {({ payload }) => {
        const target = payload === undefined ? undefined : data.find((item) => getRowId(item) === payload)
        return (
          <>
            {children}
            {target !== undefined && renderActions(target)}
          </>
        )
      }}
    </Menu.Root>
  )
}
