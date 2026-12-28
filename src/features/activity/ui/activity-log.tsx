import { MISSING_VALUE } from '@/shared/lib/format'
import { translateErrorCode } from '@/shared/lib/errors'
import { copyText } from '@/shared/lib/clipboard'
import type { ReactNode } from 'react'
import { Details } from '@/shared/components/expandable'
import { useTranslation } from 'react-i18next'
import { CalendarDays, ChevronRight, CircleDot, Copy, Globe, Server, UserRound } from 'lucide-react'
import { activityStatuses, resourceTypes } from '@/features/activity/ui/activity-labels'
import { ToneBadge } from '@/shared/components'
import { cardShell } from '@/shared/styles/variants'
import { Button } from '@/shared/ui/button'
import { Card } from '@/shared/ui/card'
import { cn } from '@/shared/lib/utils'
import type { ActivityLogEntry } from '@/types/app-bindings'

type LogRowProps = {
  entry: ActivityLogEntry
  resource: string
  action: string
  environment: string
  time: string
}

function describeDetail(detail: ActivityLogEntry['detail'], translateError?: (code: string) => string) {
  if (!detail) return null
  if (!detail.startsWith('{')) return { text: translateError ? translateError(detail) : detail, json: false }
  try {
    const parsed = JSON.parse(detail)
    if (translateError && typeof parsed.error === 'string') parsed.error = translateError(parsed.error)
    return { text: JSON.stringify(parsed, null, 2), json: true }
  } catch {
    return { text: detail, json: false }
  }
}

function LogRow({ entry, resource, action, environment, time }: LogRowProps) {
  const { t } = useTranslation()
  const Icon = resourceTypes.get(entry.resource_type)?.icon ?? CircleDot
  const Scope = entry.environment_id ? Server : Globe
  const status = activityStatuses.get(entry.status)
  const detail = describeDetail(entry.detail, entry.status === 'ok' ? undefined : translateErrorCode)
  const copy = () => copyText(JSON.stringify(entry, null, 2), t('ui.activity.copied'))
  const fields: [string, ReactNode][] = [
    [t('ui.activity.time'), <span className="tabular-nums">{entry.created_at}</span>],
    [t('ui.activity.actor'), entry.actor],
    [
      t('ui.activity.environment'),
      entry.environment_id ? (
        <>
          {entry.environment_name && <span className="block">{entry.environment_name}</span>}
          <code className="text-muted-foreground">{entry.environment_id}</code>
        </>
      ) : (
        environment
      ),
    ],
    [t('ui.activity.resource'), resource],
    [t('ui.activity.action'), action],
    [t('ui.activity.resourceId'), entry.resource_id ? <code>{entry.resource_id}</code> : MISSING_VALUE],
  ]
  return (
    <Details className="group/entry open:bg-surface-subtle/50">
      <summary className="flex min-h-13 cursor-pointer list-none items-center gap-2 px-3 py-2 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @xl:gap-4 @xl:px-4 [&::-webkit-details-marker]:hidden">
        <time
          dateTime={entry.created_at}
          className="hidden shrink-0 text-xs text-muted-foreground tabular-nums @xl:block"
        >
          {time}
        </time>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/8 text-primary">
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2 text-compact">
            <span className="max-w-[55%] shrink-0 truncate font-medium">{resource}</span>
            <span className="truncate text-foreground/80">{action}</span>
            {entry.resource_id && (
              <code
                className="ml-1 hidden min-w-0 flex-1 truncate text-xs text-muted-foreground @3xl:block"
                title={entry.resource_id}
              >
                {entry.resource_id}
              </code>
            )}
          </span>
          <span className="flex items-center gap-2 truncate text-xs text-muted-foreground @3xl:hidden">
            <time dateTime={entry.created_at} className="shrink-0 tabular-nums @xl:hidden">
              {time}
            </time>
            <span className="truncate">{environment}</span>
            <span className="max-w-[35%] shrink-0 truncate">{entry.actor}</span>
          </span>
        </span>
        <span className="hidden w-[16%] items-center gap-1.5 text-xs text-muted-foreground @3xl:flex">
          <Scope className="size-3.5 shrink-0" />
          <span className="truncate" title={environment}>
            {environment}
          </span>
        </span>
        <span className="hidden w-[11%] items-center gap-1.5 text-xs text-muted-foreground @3xl:flex">
          <UserRound className="size-3.5 shrink-0" />
          <span className="truncate" title={entry.actor}>
            {entry.actor}
          </span>
        </span>
        <ToneBadge dot tone={status?.tone ?? 'muted'}>
          {status ? t(status.label) : entry.status}
        </ToneBadge>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/entry:rotate-90" />
      </summary>
      <div className="border-t border-dashed px-4 pt-2 pb-4 text-xs select-text">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-medium">
            {t('ui.activity.detail')} #{entry.id}
          </span>
          <Button size="xs" variant="ghost" onClick={copy} className="text-muted-foreground">
            <Copy /> {t('ui.common.copyJson')}
          </Button>
        </div>
        <dl className="grid gap-3 @md:grid-cols-2 @3xl:grid-cols-[1fr_1fr_1.5fr]">
          {fields.map(([label, value]) => (
            <div key={label} className="space-y-1">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
        {detail && (
          <pre
            className={cn(
              'mt-3 max-h-52 overflow-auto rounded-lg border bg-card p-3 leading-5 wrap-anywhere whitespace-pre-wrap',
              detail.json ? 'font-mono' : 'font-sans',
              entry.status === 'error' && 'text-destructive'
            )}
          >
            {detail.text}
          </pre>
        )}
      </div>
    </Details>
  )
}

interface ActivityLogProps {
  entries: ActivityLogEntry[]
  resources: ReadonlyMap<string, string>
  actions: ReadonlyMap<string, string>
  environments: ReadonlyMap<string, string>
}

export function ActivityLog({ entries, resources, actions, environments }: ActivityLogProps) {
  const { t, i18n } = useTranslation()
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' })
  const times = new Intl.DateTimeFormat(i18n.language, { timeStyle: 'medium', hourCycle: 'h23' })
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const groups = new Map<string, ActivityLogEntry[]>()
  for (const entry of entries) {
    const date = dates.format(new Date(entry.created_at))
    const group = groups.get(date)
    if (group) group.push(entry)
    else groups.set(date, [entry])
  }
  return (
    <div className="@container pb-4">
      {Array.from(groups, ([date, group]) => (
        <section key={date}>
          <h2 className="sticky top-0 z-10 flex items-center gap-2 bg-background py-3 text-xs font-medium text-muted-foreground">
            <CalendarDays className="size-3.5" />
            {date === dates.format(today) && <span className="text-foreground">{t('ui.activity.today')}</span>}
            {date === dates.format(yesterday) && <span className="text-foreground">{t('ui.activity.yesterday')}</span>}
            {date}
          </h2>
          <Card className={cn('divide-y', cardShell)}>
            {group.map((entry) => (
              <LogRow
                key={entry.id}
                entry={entry}
                time={times.format(new Date(entry.created_at))}
                resource={resources.get(entry.resource_type) ?? entry.resource_type}
                action={actions.get(entry.action) ?? entry.action}
                environment={
                  entry.environment_name ??
                  (entry.environment_id
                    ? (environments.get(entry.environment_id) ?? entry.environment_id)
                    : t('ui.activity.global'))
                }
              />
            ))}
          </Card>
        </section>
      ))}
    </div>
  )
}
