import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hashKey, useQuery } from '@tanstack/react-query'
import { ListFilter, Undo2, Trash2 } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { actionLabels, activityStatuses, resourceTypes } from '@/features/activity/ui/activity-labels'
import { toneText } from '@/shared/styles/variants'
import { ActivityLog } from '@/features/activity/ui/activity-log'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { commands, type ActivityLogQuery } from '@/types/app-bindings'
import {
  LoadingState,
  ConfirmDialog,
  EmptyState,
  SearchInput,
  PageShell,
  PageContent,
  RefreshButton,
  FilterSelect,
  toast,
} from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { ListPagination } from '@/shared/components/list-pagination'
import { Tabs, TabsList, TabsTrigger } from '@/shared/components/tabs'

const pageSize = 25
const initial = { environment_id: '', resource_type: '', status: '', offset: 0 }

function matchingCodes(labels: Map<string, string>, term: string) {
  if (!term) return []
  return Array.from(labels)
    .filter(([, label]) => label.toLowerCase().includes(term))
    .map(([code]) => code)
}

export function ActivityPage() {
  const { t } = useTranslation()
  const { environments } = useEnvironmentContext()
  const [search, setSearch] = usePageSearch()
  const [filters, setFilters] = useState(initial)
  const { environment_id, resource_type, status, offset } = filters
  const [confirming, setConfirming] = useState(false)
  const [days, setDays] = useState('30')
  const actions = useMemo(() => new Map(Array.from(actionLabels, ([code, label]) => [code, t(label)])), [t])
  const resources = useMemo(() => new Map(Array.from(resourceTypes, ([code, { label }]) => [code, t(label)])), [t])
  const envMap = useMemo(() => new Map(environments.map((env) => [env.id, env.name])), [environments])
  const term = search.trim().toLowerCase()
  const criteria: Omit<ActivityLogQuery, 'offset'> = {
    environment_id: environment_id || null,
    resource_type: resource_type || null,
    status: status || null,
    search: search.trim() || null,
    matching_actions: matchingCodes(actions, term),
    matching_resources: matchingCodes(resources, term),
    limit: pageSize,
  }
  const logs = useQuery({
    queryKey: [...qk.activity(), criteria, offset],
    queryFn: async () => ({ ...(await commands.listActivityLogs({ ...criteria, offset })), offset }),
    staleTime: 0,
    placeholderData: (previous, previousQuery) =>
      previousQuery && hashKey(previousQuery.queryKey.slice(0, -1)) === hashKey([...qk.activity(), criteria])
        ? previous
        : undefined,
  })
  const displayedOffset = logs.data?.offset ?? offset
  const total = logs.data?.total ?? 0
  const filtered = Boolean(search || environment_id || resource_type || status)
  const empty = logs.isSuccess && !total && !filtered
  const filter = (key: 'environment_id' | 'resource_type' | 'status', value: string) =>
    setFilters((prev) => ({ ...prev, [key]: value, offset: 0 }))
  const page = (offset: number) => setFilters((prev) => ({ ...prev, offset }))
  if (logs.isSuccess && !logs.isPlaceholderData && offset > 0 && offset >= total) page(0)
  const reset = () => {
    setFilters(initial)
    setSearch('')
  }
  const clear = useInvalidatingMutation({
    mutationFn: (days: string) => commands.clearActivityLogs(days ? Number(days) : null),
    invalidate: [qk.activity()],
    onSuccess: () => {
      page(0)
      toast.success(t('ui.activity.cleared'))
    },
  })
  const resetButton = (
    <Button variant="outline" size="sm" onClick={reset}>
      <Undo2 />
      {t('ui.activity.reset')}
    </Button>
  )

  return (
    <PageShell>
      {!empty && (
        <div className="@container px-4 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              className="max-w-full overflow-x-auto"
              value={status}
              onValueChange={(value) => filter('status', value)}
            >
              <TabsList aria-label={t('ui.activity.status')}>
                <TabsTrigger value="">
                  <ListFilter className="size-3.5" />
                  {t('ui.activity.allStatuses')}
                </TabsTrigger>
                {Array.from(activityStatuses, ([value, { icon: Icon, label, tone }]) => (
                  <TabsTrigger key={value} value={value}>
                    <Icon className={toneText({ tone, className: 'hidden size-3.5 @xl:block' })} />
                    {t(label)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="order-3 flex w-full min-w-0 gap-2 @2xl:order-none @2xl:w-auto">
              <FilterSelect
                size="default"
                className="min-w-0 flex-1 @2xl:w-40 @2xl:flex-none [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                label={t('ui.activity.environment')}
                value={environment_id}
                onValueChange={(value) => filter('environment_id', value)}
                options={[
                  { value: '', label: t('ui.activity.allEnvs') },
                  ...environments.map(({ id, name }) => ({ value: id, label: name })),
                ]}
              />
              <FilterSelect
                size="default"
                className="min-w-0 flex-1 @2xl:w-40 @2xl:flex-none [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                label={t('ui.activity.resource')}
                value={resource_type}
                onValueChange={(value) => filter('resource_type', value)}
                options={[
                  { value: '', label: t('ui.activity.allResources') },
                  ...Array.from(resources, ([value, label]) => ({ value, label })),
                ]}
              />
            </div>
            <SearchInput
              pageSearch
              className="order-4 min-w-0 basis-full @4xl:order-none @4xl:ml-auto @4xl:max-w-80 @4xl:flex-1"
              placeholder={t('ui.activity.search')}
              value={search}
              onChange={(value) => {
                setSearch(value)
                page(0)
              }}
            />
            <div className="ml-auto flex gap-2 @4xl:ml-0">
              <RefreshButton busy={logs.isFetching} onClick={() => void logs.refetch()} />
              <Button
                variant="outline"
                size="icon"
                title={t('ui.activity.clear')}
                aria-label={t('ui.activity.clear')}
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                disabled={clear.isPending}
                onClick={() => {
                  setDays('30')
                  setConfirming(true)
                }}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        </div>
      )}
      <PageContent className="py-0" busy={logs.isPlaceholderData} key={displayedOffset}>
        {logs.error ? (
          <QueryErrorAlert className="my-4" error={logs.error} onRetry={() => logs.refetch()} />
        ) : logs.isPending ? (
          <LoadingState />
        ) : empty ? (
          <EmptyState illustration="audit" title={t('ui.nav.activity')} description={t('ui.activity.emptyBody')} />
        ) : !logs.data.items.length ? (
          <EmptyState illustration="search" title={t('ui.activity.empty')} action={resetButton} />
        ) : (
          <ActivityLog entries={logs.data.items} resources={resources} actions={actions} environments={envMap} />
        )}
      </PageContent>
      {logs.isSuccess && total > 0 && (
        <ListPagination
          label={t('ui.nav.activity')}
          previousText={t('ui.activity.prev')}
          nextText={t('ui.activity.next')}
          offset={displayedOffset}
          total={total}
          pageSize={pageSize}
          onPage={page}
        />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('ui.activity.clear')}
        description={t('ui.activity.warning')}
        destructive
        confirmText={t('ui.activity.clear')}
        onConfirm={() => clear.mutate(days)}
        extra={
          <FilterSelect
            size="default"
            className="w-full"
            label={t('ui.activity.retention')}
            value={days}
            onValueChange={setDays}
            options={[
              ...[7, 30, 90].map((days) => ({ value: String(days), label: t('ui.activity.older', { days }) })),
              { value: '', label: t('ui.activity.allLogs') },
            ]}
          />
        }
      />
    </PageShell>
  )
}
