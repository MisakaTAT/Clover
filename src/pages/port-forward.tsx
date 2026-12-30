import { DialogPresence } from '@/shared/components/dialog-presence'
import { Expandable } from '@/shared/components/expandable'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { Plus, Undo2, X } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/shared/components/tabs'
import {
  LoadingState,
  PageShell,
  PageContent,
  ConfirmDialog,
  SearchInput,
  FilterSelect,
  EmptyState,
} from '@/shared/components'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { getErrorMessage } from '@/shared/lib/errors'
import { batchToast } from '@/shared/lib/batch-state'
import { APP_PATHS } from '@/shared/lib/app-router'
import { useSshEnvironments } from '@/features/environments/api/use-environments'
import { useForwardAction, useForwardTraffic, usePortForwards } from '@/features/port-forward/api/use-port-forwards'
import {
  filters,
  filterLabels,
  matchesStatus,
  groupForwards,
  selectVisible,
  type ForwardDraft,
  type ForwardFilter,
  localAddress,
} from '@/features/port-forward/model/forward-state'
import { endpoint } from '@/shared/lib/endpoint'
import { ForwardSpeedsContext } from '@/features/port-forward/model/forward-traffic-context'
import { ForwardDialog } from '@/features/port-forward/ui/forward-dialog'
import { ForwardGroup, BulkActions } from '@/features/port-forward/ui/forward-group'
import { ForwardTraffic } from '@/features/port-forward/ui/forward-traffic'
import type { ForwardAction, PortForward } from '@/types/app-bindings'

const EMPTY_RULES: PortForward[] = []

function ForwardTrafficProvider({
  rules,
  updatedAt,
  children,
}: {
  rules: PortForward[]
  updatedAt: number
  children: ReactNode
}) {
  const speeds = useForwardTraffic(rules, updatedAt)
  return <ForwardSpeedsContext.Provider value={speeds}>{children}</ForwardSpeedsContext.Provider>
}

function targetAddress(rule: PortForward) {
  const host = rule.remote_host || rule.container_name || rule.container_id.slice(0, 12)
  return endpoint(host, rule.container_port)
}

export default function PortForwardPage() {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const query = usePortForwards()
  const ssh = useSshEnvironments()
  const rules = query.data ?? EMPTY_RULES
  const environments = useMemo(() => ssh.data ?? [], [ssh.data])
  const { mutate, isPending: busy } = useForwardAction()
  const [search, setSearch] = usePageSearch()
  const [env, setEnv] = useState('')
  const [filter, setFilter] = useState<ForwardFilter>('all')
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const toggleGroup = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  useEffect(() => {
    setCollapsed((current) => (current.size ? new Set<string>() : current))
  }, [filter, env, search])
  const [draft, setDraft] = useState<ForwardDraft>()
  const [selection, setSelection] = useState(new Set<string>())
  const [removing, setRemoving] = useState<PortForward[]>([])
  const create = () => setDraft({ environment_id: environments.some((e) => e.id === env) ? env : undefined })
  useCreateIntent(create)
  const reset = useCallback(
    (q = '') => {
      setFilter('all')
      setEnv('')
      setSearch(q)
      setCollapsed(new Set())
      setSelection(new Set())
    },
    [setSearch]
  )
  const needle = search.trim().toLowerCase()
  const matched = useMemo(
    () =>
      rules.filter((r) => {
        if (env && r.environment_id !== env) return false
        if (!needle) return true
        const host = environments.find((e) => e.id === r.environment_id)
        return [
          r.id,
          r.container_name,
          targetAddress(r),
          r.container_id,
          r.container_port,
          r.bind_address,
          localAddress(r),
          r.target && endpoint(r.target.host, r.target.port),
          r.bound_port || r.local_port,
          r.target?.host,
          r.target?.port,
          host?.name,
          host?.host,
          r.last_error && getErrorMessage(r.last_error.error),
        ].some((value) => value != null && String(value).toLowerCase().includes(needle))
      }),
    [rules, env, needle, environments]
  )
  const visible = useMemo(() => matched.filter((r) => matchesStatus(r, filter)), [matched, filter])
  const groups = useMemo(() => groupForwards(visible, environments), [visible, environments])
  const selected = useMemo(() => selectVisible(visible, selection), [visible, selection])
  const active = useMemo(() => visible.filter((r) => r.bound_port), [visible])
  const toggle = useCallback(
    (rows: PortForward[], checked: boolean) => {
      const next = new Set(selected.map((r) => r.id))
      for (const row of rows) {
        if (checked) next.add(row.id)
        else next.delete(row.id)
      }
      setSelection(next)
    },
    [selected]
  )
  const apply = useCallback(
    (action: ForwardAction, rows: PortForward[]) => {
      if (!rows.length || busy) return
      mutate(
        { ids: rows.map((r) => r.id), action },
        {
          onSuccess: (results) => {
            const failed = results.filter((o) => o.error)
            const skipped = results.filter((o) => o.skipped).length
            const success = results.length - failed.length - skipped
            setSelection(new Set(failed.map((o) => o.id)))
            const summary = t('ui.portForward.result', { success, failed: failed.length, skipped })
            const notify = batchToast(success, failed.length, skipped)
            if (failed.length) {
              const targets = new Map(rows.map((row) => [row.id, targetAddress(row)]))
              notify(summary, {
                description: (
                  <ul className="max-h-40 space-y-1 overflow-auto">
                    {failed.map(({ id, error }) => (
                      <li key={id} className="flex flex-wrap items-baseline gap-x-2 wrap-anywhere">
                        <code>{targets.get(id) ?? id}</code>
                        <span>{getErrorMessage(error)}</span>
                      </li>
                    ))}
                  </ul>
                ),
                action: { label: t('ui.portForward.locate'), onClick: () => reset(failed[0].id) },
              })
            } else if (results.length === 1 && !skipped) {
              notify(
                t(
                  action === 'delete'
                    ? 'ui.portForward.deleted'
                    : action === 'stop'
                      ? 'ui.portForward.stopDone'
                      : 'ui.portForward.listenDone'
                )
              )
            } else notify(summary)
          },
        }
      )
    },
    [busy, mutate, reset, t]
  )
  const run = useCallback(
    (action: ForwardAction, rows: PortForward[]) => {
      if (action === 'delete') setRemoving(rows)
      else apply(action, rows)
    },
    [apply]
  )
  const controls = useMemo(
    () => ({ busy, run, toggle, selected: selection, edit: setDraft }),
    [busy, run, toggle, selection]
  )
  const error = query.error ?? ssh.error
  const loading = query.isPending || ssh.isPending
  const createButton = (
    <Button disabled={busy} onClick={create}>
      <Plus />
      {t('ui.portForward.create')}
    </Button>
  )
  return (
    <PageShell>
      {rules.length > 0 && !error && !loading && (
        <div className="@container px-4 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              value={filter}
              onValueChange={(value) => {
                setFilter(value as ForwardFilter)
                setSelection(new Set())
              }}
              className="max-w-[calc(100%-2.5rem)] overflow-x-auto"
            >
              <TabsList aria-label={t('ui.activity.status')}>
                {filters.map((f) => (
                  <TabsTrigger key={f} value={f}>
                    {t(filterLabels[f])}
                    <span className="text-2xs text-muted-foreground tabular-nums">
                      {matched.filter((r) => matchesStatus(r, f)).length}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="order-3 flex w-full min-w-0 gap-2 @3xl:order-none @3xl:ml-auto @3xl:w-auto @3xl:max-w-108 @3xl:flex-1">
              <FilterSelect
                size="default"
                label={t('ui.portForward.environment')}
                className="w-32 min-w-0 @md:w-42 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                value={env}
                onValueChange={(id) => {
                  setEnv(id)
                  setSelection(new Set())
                }}
                options={[
                  { value: '', label: t('ui.activity.allEnvs') },
                  ...environments.map((e) => ({ value: e.id, label: e.name })),
                ]}
              />
              <SearchInput
                pageSearch
                className="min-w-0 flex-1"
                value={search}
                placeholder={t('ui.pageSearch.forwards')}
                onChange={(q) => {
                  setSearch(q)
                  setSelection(new Set())
                }}
              />
            </div>
            <div className="ml-auto @3xl:ml-0">
              <Button
                disabled={busy}
                aria-label={t('ui.portForward.create')}
                title={t('ui.portForward.create')}
                className="@max-md:size-8 @max-md:px-0"
                onClick={create}
              >
                <Plus />
                <span className="hidden @md:inline">{t('ui.portForward.create')}</span>
              </Button>
            </div>
          </div>
          <Expandable open={selected.length > 0}>
            <div className="mt-3 flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 px-2 py-1">
              <span className="mr-auto pl-1 text-xs font-medium tabular-nums">
                {t('ui.portForward.selected', { count: selected.length })}
              </span>
              <BulkActions busy={busy} rules={selected} run={run} />
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('ui.common.cancel')}
                onClick={() => setSelection(new Set())}
              >
                <X />
              </Button>
            </div>
          </Expandable>
        </div>
      )}
      <PageContent className="@container">
        {error ? (
          <EmptyState
            title={getErrorMessage(error)}
            action={
              <Button
                variant="outline"
                onClick={() => {
                  void query.refetch()
                  void ssh.refetch()
                }}
              >
                {t('ui.common.retry')}
              </Button>
            }
          />
        ) : loading ? (
          <LoadingState />
        ) : !environments.length ? (
          <EmptyState
            illustration="forwarding"
            title={t('ui.portForward.needSsh')}
            description={t('ui.portForward.sshHint')}
            action={
              <Button onClick={() => navigate(APP_PATHS.environments + '?new=ssh')}>
                <Plus />
                {t('ui.portForward.addEnv')}
              </Button>
            }
          />
        ) : !rules.length ? (
          <EmptyState
            illustration="forwarding"
            title={t('ui.portForward.emptyTitle')}
            description={t('ui.portForward.emptyBody')}
            action={createButton}
          />
        ) : !visible.length ? (
          <EmptyState
            illustration="search"
            title={t('ui.common.noMatch')}
            action={
              <Button variant="outline" onClick={() => reset()}>
                <Undo2 />
                {t('ui.activity.reset')}
              </Button>
            }
          />
        ) : (
          <ForwardTrafficProvider rules={rules} updatedAt={query.dataUpdatedAt}>
            <div className="space-y-3">
              {active.length > 0 && <ForwardTraffic active={active} key={active.map((rule) => rule.id).join(',')} />}
              {groups.map((group) => (
                <ForwardGroup
                  key={group.id}
                  group={group}
                  controls={controls}
                  collapsed={collapsed.has(group.id)}
                  onToggle={toggleGroup}
                />
              ))}
            </div>
          </ForwardTrafficProvider>
        )}
      </PageContent>
      <DialogPresence>
        {draft && environments.length > 0 && (
          <ForwardDialog initial={draft} onClose={() => setDraft(undefined)} onLocate={(id) => reset(id)} />
        )}
      </DialogPresence>
      <ConfirmDialog
        open={removing.length > 0}
        onOpenChange={(open) => {
          if (!open) setRemoving([])
        }}
        destructive
        title={t('ui.portForward.deleteTitle', { count: removing.length })}
        description={
          <span className="-mr-3 block max-h-48 divide-y overflow-y-auto overscroll-contain pr-3 text-left text-xs">
            <span className="flex justify-between pb-1">
              <span>{t('ui.portForward.remote')}</span>
              <span>{t('ui.portForward.local')}</span>
            </span>
            {removing.map((r) => {
              const port = r.bound_port || r.local_port
              return (
                <span
                  key={r.id}
                  className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 font-mono wrap-anywhere"
                >
                  <span className="text-foreground">{targetAddress(r)}</span>
                  <span className="ml-auto">
                    {port ? (
                      endpoint(r.bind_address, port)
                    ) : (
                      <>
                        {endpoint(r.bind_address, '')}
                        <span className="font-sans">{t('ui.portForward.auto')}</span>
                      </>
                    )}
                  </span>
                </span>
              )
            })}
          </span>
        }
        confirmText={t('ui.common.delete')}
        onConfirm={() => apply('delete', selectVisible(visible, new Set(removing.map((r) => r.id))))}
      />
    </PageShell>
  )
}
