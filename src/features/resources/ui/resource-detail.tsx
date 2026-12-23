import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/table'
import { Button } from '@/shared/ui/button'
import { SearchInput } from '@/shared/components/search-input'

export function ResourceSummary({
  resource,
  attributes,
  children,
}: {
  resource: { name: string; driver: string; scope: string; created_at: string }
  attributes?: string
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold wrap-anywhere select-text">{resource.name}</h3>
        {resource.driver && (
          <span>
            <span className="text-muted-foreground">{t('ui.table.driver')}</span> {resource.driver}
          </span>
        )}
        {resource.scope && (
          <span>
            <span className="text-muted-foreground">{t('ui.table.scope')}</span> {resource.scope}
          </span>
        )}
        {attributes && <span className="text-muted-foreground">{attributes}</span>}
        <span title={t('ui.common.created')} className="ml-auto text-muted-foreground">
          {resource.created_at}
        </span>
      </div>
      {children}
    </div>
  )
}

export function DetailError({ message, retry }: { message: string; retry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-2 text-sm">
      <p className="wrap-anywhere text-muted-foreground">{message}</p>
      <Button size="sm" variant="outline" onClick={retry}>
        {t('ui.common.retry')}
      </Button>
    </div>
  )
}

export function ContainerLink({ envId, id, name }: { envId: string; id: string; name: string }) {
  const [location, navigate] = useLocation()
  const params = usePageParams()
  if (!id) return name || '—'
  return (
    <button
      type="button"
      className="block w-full cursor-pointer truncate text-left font-medium text-blue-600 hover:underline dark:text-blue-400"
      title={[name, id].filter(Boolean).join(' · ')}
      onClick={() => navigate(linkedDetailPath(envId, 'containers', id, location, params))}
    >
      {name || id.slice(0, 12)}
    </button>
  )
}

export function AttachmentTable<T>({
  title,
  rows,
  searchText,
  actions,
  headers,
  renderRow,
}: {
  title: string
  rows: T[]
  searchText: (row: T) => string
  actions?: ReactNode
  headers: ReactNode[]
  renderRow: (row: T) => ReactNode
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const visible = q ? rows.filter((row) => searchText(row).toLowerCase().includes(q)) : rows
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-medium">
          {title} <span className="ml-1 text-xs text-muted-foreground tabular-nums">{rows.length}</span>
        </h3>
        {(rows.length > 6 || search) && <SearchInput className="w-44" value={search} onChange={setSearch} />}
        {actions}
      </div>
      <Table aria-label={title} containerClassName="max-h-64 rounded-lg border" className="text-xs select-text">
        <TableHeader className="sticky top-0 z-10 bg-surface-subtle">
          <TableRow>
            <TableHead className="min-w-40">{t('ui.workspace.tabContainers')}</TableHead>
            {headers}
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.length ? (
            visible.map(renderRow)
          ) : (
            <TableRow>
              <TableCell
                colSpan={1 + headers.filter(Boolean).length}
                className="h-16 text-center text-muted-foreground"
              >
                {q ? t('ui.common.noMatch') : t('ui.common.none')}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  )
}
