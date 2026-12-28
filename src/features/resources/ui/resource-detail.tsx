import { MISSING_VALUE } from '@/shared/lib/format'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/table'
import { SearchInput } from '@/shared/components/search-input'

export function ResourceSummary({
  resource,
  attributes,
  children,
}: {
  resource: { name: string; driver: string; scope: string; created_at: string }
  attributes?: ReactNode
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const hasMeta = Boolean(resource.driver || resource.scope || attributes)
  return (
    <div className="space-y-2.5 text-xs">
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-base leading-snug font-semibold wrap-anywhere select-text">{resource.name}</h3>
          {resource.created_at && (
            <span title={t('ui.common.created')} className="shrink-0 pt-0.5 text-muted-foreground tabular-nums">
              {resource.created_at}
            </span>
          )}
        </div>
        {hasMeta && (
          <div className="flex flex-wrap items-center gap-1.5">
            {resource.driver && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/45 px-2 py-0.5">
                <span className="text-muted-foreground">{t('ui.table.driver')}</span>
                <span className="font-medium text-foreground">{resource.driver}</span>
              </span>
            )}
            {resource.scope && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/45 px-2 py-0.5">
                <span className="text-muted-foreground">{t('ui.table.scope')}</span>
                <span className="font-medium text-foreground">{resource.scope}</span>
              </span>
            )}
            {attributes}
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

export function ContainerLink({ envId, id, name }: { envId: string; id: string; name: string }) {
  const [location, navigate] = useLocation()
  const params = usePageParams()
  if (!id) return name || MISSING_VALUE
  return (
    <button
      type="button"
      className={
        name
          ? 'block w-full cursor-pointer truncate text-left font-medium text-primary hover:underline'
          : 'block w-full cursor-pointer truncate text-left font-mono font-medium text-primary hover:underline'
      }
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
        <h3 className="mr-auto text-sm font-semibold">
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
