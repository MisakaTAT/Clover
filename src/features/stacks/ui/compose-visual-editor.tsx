import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  HardDrive,
  Network,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import {
  addServiceToYaml,
  duplicateServiceInYaml,
  removeServiceFromYaml,
  removeTopResourceFromYaml,
  SERVICE_SNIPPETS,
  updateServiceInYaml,
  upsertTopResourceInYaml,
  type ComposeParseResult,
  type ComposeServiceModel,
  type ComposeTopResource,
} from '@/features/stacks/model/compose-ast'
import { FilterSelect, MonoInput } from '@/shared/components'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'

const RESTART_POLICIES = [
  { value: '', label: '—' },
  { value: 'no', label: 'no' },
  { value: 'always', label: 'always' },
  { value: 'on-failure', label: 'on-failure' },
  { value: 'unless-stopped', label: 'unless-stopped' },
]

function ServiceCard({
  service,
  allServiceNames,
  allNetworks,
  readOnly,
  onChange,
  onDuplicate,
  onRemove,
}: {
  service: ComposeServiceModel
  allServiceNames: string[]
  allNetworks: string[]
  readOnly: boolean
  onChange: (next: ComposeServiceModel) => void
  onDuplicate: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState(service.name)
  const [prevName, setPrevName] = useState(service.name)
  if (service.name !== prevName) {
    setPrevName(service.name)
    setNameDraft(service.name)
  }

  const patch = (partial: Partial<ComposeServiceModel>) => onChange({ ...service, ...partial })
  const siblings = allServiceNames.filter((n) => n !== service.name)

  function commitName() {
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === service.name || allServiceNames.includes(trimmed)) {
      setNameDraft(service.name)
      return
    }
    patch({ name: trimmed })
  }

  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center gap-2 bg-surface-subtle/60 px-3 py-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          )}
          <Box className="size-3.5 shrink-0 text-primary" />
          <span className="truncate font-mono text-sm font-semibold">{service.name}</span>
          {service.image && <span className="truncate font-mono text-xs text-muted-foreground">{service.image}</span>}
        </button>
        {service.extraKeys.length > 0 && (
          <span
            className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground sm:inline"
            title={service.extraKeys.join(', ')}
          >
            {t('ui.stacks.visual.preservedKeys', { count: service.extraKeys.length })}
          </span>
        )}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={readOnly}
          title={t('ui.stacks.visual.duplicateService')}
          aria-label={t('ui.stacks.visual.duplicateService')}
          onClick={onDuplicate}
        >
          <Copy className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={readOnly}
          title={t('ui.common.delete')}
          aria-label={t('ui.common.delete')}
          className="text-muted-foreground hover:text-destructive"
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>

      {open && (
        <fieldset disabled={readOnly} className="space-y-4 border-t p-3 text-xs">
          {/* Core identity */}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">
              <span className="text-muted-foreground">{t('ui.stacks.visual.serviceName')}</span>
              <MonoInput
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitName()
                  }
                }}
              />
            </label>
            <label className="grid gap-1 sm:col-span-2">
              <span className="text-muted-foreground">{t('ui.containers.colImage')}</span>
              <MonoInput
                placeholder="nginx:alpine"
                value={service.image}
                onChange={(e) => patch({ image: e.target.value })}
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="text-muted-foreground">{t('ui.run.restartTitle')}</span>
              <FilterSelect
                size="default"
                className="w-full"
                label={t('ui.run.restartTitle')}
                value={service.restart}
                onValueChange={(value) => patch({ restart: value })}
                options={RESTART_POLICIES}
              />
            </label>
            <label className="grid gap-1">
              <span className="text-muted-foreground">{t('ui.stacks.visual.containerName')}</span>
              <MonoInput
                placeholder={t('ui.common.default')}
                value={service.containerName}
                onChange={(e) => patch({ containerName: e.target.value })}
              />
            </label>
          </div>

          {/* Ports */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">{t('ui.containers.colPorts')}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  patch({
                    ports: [...service.ports, { hostIp: '', hostPort: '', containerPort: '', protocol: 'tcp' }],
                  })
                }
              >
                <Plus className="size-3.5" />
                {t('ui.common.add')}
              </Button>
            </div>
            {service.ports.map((port, idx) => (
              <div key={idx} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_4.5rem_auto] gap-1.5">
                <MonoInput
                  placeholder="0.0.0.0"
                  aria-label={t('ui.containers.colHostAddress')}
                  value={port.hostIp}
                  onChange={(e) =>
                    patch({
                      ports: service.ports.map((p, i) => (i === idx ? { ...p, hostIp: e.target.value } : p)),
                    })
                  }
                />
                <MonoInput
                  placeholder={t('ui.stacks.visual.hostPort')}
                  value={port.hostPort}
                  onChange={(e) =>
                    patch({
                      ports: service.ports.map((p, i) => (i === idx ? { ...p, hostPort: e.target.value } : p)),
                    })
                  }
                />
                <MonoInput
                  placeholder={t('ui.stacks.visual.containerPort')}
                  value={port.containerPort}
                  onChange={(e) =>
                    patch({
                      ports: service.ports.map((p, i) => (i === idx ? { ...p, containerPort: e.target.value } : p)),
                    })
                  }
                />
                <FilterSelect
                  size="sm"
                  className="w-full"
                  label="Protocol"
                  value={port.protocol}
                  onValueChange={(value) =>
                    patch({
                      ports: service.ports.map((p, i) =>
                        i === idx ? { ...p, protocol: value === 'udp' ? 'udp' : 'tcp' } : p
                      ),
                    })
                  }
                  options={[
                    { value: 'tcp', label: 'TCP' },
                    { value: 'udp', label: 'UDP' },
                  ]}
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('ui.common.delete')}
                  onClick={() => patch({ ports: service.ports.filter((_, i) => i !== idx) })}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>

          {/* Volumes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">{t('ui.workbench.mounts')}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => patch({ volumes: [...service.volumes, { source: '', target: '', readOnly: false }] })}
              >
                <Plus className="size-3.5" />
                {t('ui.common.add')}
              </Button>
            </div>
            {service.volumes.map((vol, idx) => (
              <div key={idx} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-1.5">
                <MonoInput
                  placeholder={t('ui.stacks.visual.volumeSource')}
                  value={vol.source}
                  onChange={(e) =>
                    patch({
                      volumes: service.volumes.map((v, i) => (i === idx ? { ...v, source: e.target.value } : v)),
                    })
                  }
                />
                <MonoInput
                  placeholder={t('ui.stacks.visual.volumeTarget')}
                  value={vol.target}
                  onChange={(e) =>
                    patch({
                      volumes: service.volumes.map((v, i) => (i === idx ? { ...v, target: e.target.value } : v)),
                    })
                  }
                />
                <label className="flex items-center gap-1 px-1 text-2xs text-muted-foreground">
                  <Checkbox
                    checked={vol.readOnly}
                    onCheckedChange={(checked) =>
                      patch({
                        volumes: service.volumes.map((v, i) => (i === idx ? { ...v, readOnly: Boolean(checked) } : v)),
                      })
                    }
                  />
                  RO
                </label>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('ui.common.delete')}
                  onClick={() => patch({ volumes: service.volumes.filter((_, i) => i !== idx) })}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>

          {/* Service Environment */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">{t('ui.run.envTitle')}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => patch({ environment: [...service.environment, { key: '', value: '' }] })}
              >
                <Plus className="size-3.5" />
                {t('ui.common.add')}
              </Button>
            </div>
            {service.environment.map((env, idx) => (
              <div key={idx} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-1.5">
                <MonoInput
                  placeholder={t('ui.stacks.key')}
                  value={env.key}
                  onChange={(e) =>
                    patch({
                      environment: service.environment.map((item, i) =>
                        i === idx ? { ...item, key: e.target.value } : item
                      ),
                    })
                  }
                />
                <MonoInput
                  placeholder={t('ui.stacks.value')}
                  value={env.value}
                  onChange={(e) =>
                    patch({
                      environment: service.environment.map((item, i) =>
                        i === idx ? { ...item, value: e.target.value } : item
                      ),
                    })
                  }
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('ui.common.delete')}
                  onClick={() => patch({ environment: service.environment.filter((_, i) => i !== idx) })}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>

          {/* Advanced collapsible section */}
          <div className="border-t pt-2">
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              <SlidersHorizontal className="size-3.5" />
              {t('ui.stacks.visual.advanced')}
              {advancedOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>

            {advancedOpen && (
              <div className="mt-3 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.run.cmdTitle')}</span>
                    <MonoInput value={service.command} onChange={(e) => patch({ command: e.target.value })} />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.run.entrypointTitle')}</span>
                    <MonoInput value={service.entrypoint} onChange={(e) => patch({ entrypoint: e.target.value })} />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.workbench.directory')}</span>
                    <MonoInput value={service.workingDir} onChange={(e) => patch({ workingDir: e.target.value })} />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.run.user')}</span>
                    <MonoInput value={service.user} onChange={(e) => patch({ user: e.target.value })} />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.workbench.hostname')}</span>
                    <MonoInput value={service.hostname} onChange={(e) => patch({ hostname: e.target.value })} />
                  </label>
                  <label className="flex items-center justify-between rounded-md border px-2.5 py-2">
                    <span className="text-muted-foreground">{t('ui.run.privileged')}</span>
                    <Switch
                      size="sm"
                      checked={service.privileged}
                      onCheckedChange={(privileged) => patch({ privileged })}
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.run.cpuQuota')}</span>
                    <MonoInput
                      placeholder="1.0"
                      value={service.cpuLimit}
                      onChange={(e) => patch({ cpuLimit: e.target.value })}
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-muted-foreground">{t('ui.run.memoryLimit')}</span>
                    <MonoInput
                      placeholder="512M"
                      value={service.memoryLimit}
                      onChange={(e) => patch({ memoryLimit: e.target.value })}
                    />
                  </label>
                </div>

                {siblings.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-muted-foreground">{t('ui.stacks.visual.dependsOn')}</span>
                    <div className="flex flex-wrap gap-2">
                      {siblings.map((name) => {
                        const checked = service.dependsOn.includes(name)
                        return (
                          <label key={name} className="flex items-center gap-1.5 rounded border px-2 py-1 font-mono">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(next) =>
                                patch({
                                  dependsOn: next
                                    ? [...service.dependsOn, name]
                                    : service.dependsOn.filter((d) => d !== name),
                                })
                              }
                            />
                            {name}
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}

                {allNetworks.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-muted-foreground">{t('ui.networks.title')}</span>
                    <div className="flex flex-wrap gap-2">
                      {allNetworks.map((net) => {
                        const checked = service.networks.includes(net)
                        return (
                          <label key={net} className="flex items-center gap-1.5 rounded border px-2 py-1 font-mono">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(next) =>
                                patch({
                                  networks: next
                                    ? [...service.networks, net]
                                    : service.networks.filter((n) => n !== net),
                                })
                              }
                            />
                            {net}
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Healthcheck */}
                <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
                  <label className="flex items-center justify-between">
                    <span className="font-medium text-foreground">{t('ui.workbench.health')}</span>
                    <Switch
                      size="sm"
                      checked={service.healthcheck.enabled}
                      onCheckedChange={(enabled) => patch({ healthcheck: { ...service.healthcheck, enabled } })}
                    />
                  </label>
                  {service.healthcheck.enabled && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="grid gap-1 sm:col-span-2">
                        <span className="text-muted-foreground">Test (CMD-SHELL)</span>
                        <MonoInput
                          placeholder="curl -f http://localhost/ || exit 1"
                          value={service.healthcheck.test}
                          onChange={(e) => patch({ healthcheck: { ...service.healthcheck, test: e.target.value } })}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-muted-foreground">Interval</span>
                        <MonoInput
                          placeholder="30s"
                          value={service.healthcheck.interval}
                          onChange={(e) => patch({ healthcheck: { ...service.healthcheck, interval: e.target.value } })}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-muted-foreground">Timeout</span>
                        <MonoInput
                          placeholder="10s"
                          value={service.healthcheck.timeout}
                          onChange={(e) => patch({ healthcheck: { ...service.healthcheck, timeout: e.target.value } })}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-muted-foreground">Retries</span>
                        <Input
                          type="number"
                          min={1}
                          placeholder="3"
                          value={service.healthcheck.retries}
                          onChange={(e) => patch({ healthcheck: { ...service.healthcheck, retries: e.target.value } })}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-muted-foreground">Start period</span>
                        <MonoInput
                          placeholder="15s"
                          value={service.healthcheck.startPeriod}
                          onChange={(e) =>
                            patch({ healthcheck: { ...service.healthcheck, startPeriod: e.target.value } })
                          }
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </fieldset>
      )}
    </section>
  )
}

function TopResourcesSection({
  section,
  title,
  items,
  readOnly,
  onUpsert,
  onRemove,
}: {
  section: 'networks' | 'volumes'
  title: string
  items: ComposeTopResource[]
  readOnly: boolean
  onUpsert: (originalName: string | null, next: ComposeTopResource) => void
  onRemove: (name: string) => void
}) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState('')
  const Icon = section === 'networks' ? Network : HardDrive

  function addItem() {
    const trimmed = adding.trim()
    if (!trimmed || items.some((i) => i.name === trimmed)) return
    onUpsert(null, { name: trimmed, external: false, driver: '' })
    setAdding('')
  }

  return (
    <section className="space-y-2 rounded-lg border bg-card p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 font-semibold text-foreground">
          <Icon className="size-3.5 text-muted-foreground" />
          {title}
          <span className="font-normal text-muted-foreground tabular-nums">({items.length})</span>
        </h4>
        <div className="flex items-center gap-1.5">
          <MonoInput
            className="h-7 w-36 text-xs"
            disabled={readOnly}
            placeholder={t('ui.common.name')}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addItem()
              }
            }}
          />
          <Button type="button" size="xs" variant="outline" disabled={readOnly || !adding.trim()} onClick={addItem}>
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>
      {items.length > 0 && (
        <div className="space-y-1.5">
          {items.map((item) => (
            <div key={item.name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2">
              <span className="truncate font-mono font-medium" title={item.name}>
                {item.name}
              </span>
              <MonoInput
                className="h-7 text-xs"
                disabled={readOnly}
                placeholder={t('ui.table.driver')}
                value={item.driver}
                onChange={(e) => onUpsert(item.name, { ...item, driver: e.target.value })}
              />
              <label className="flex items-center gap-1.5 text-muted-foreground">
                <Checkbox
                  disabled={readOnly}
                  checked={item.external}
                  onCheckedChange={(external) => onUpsert(item.name, { ...item, external: Boolean(external) })}
                />
                external
              </label>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={readOnly}
                aria-label={t('ui.common.delete')}
                onClick={() => onRemove(item.name)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function AddServiceMenu({
  disabled,
  onSelect,
}: {
  disabled?: boolean
  onSelect: (snippetKey: keyof typeof SERVICE_SNIPPETS) => void
}) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <Button type="button" size="sm" variant="outline">
            <Plus />
            {t('ui.stacks.visual.addService')}
          </Button>
        }
      />
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={() => onSelect('blank')}>{t('ui.stacks.visual.snippetBlank')}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSelect('nginx')}>Nginx</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSelect('postgres')}>PostgreSQL</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSelect('mysql')}>MySQL</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSelect('redis')}>Redis</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ComposeVisualEditor({
  yaml,
  parsed,
  readOnly = false,
  onChange,
  className,
}: {
  yaml: string
  parsed: ComposeParseResult
  readOnly?: boolean
  onChange: (nextYaml: string) => void
  className?: string
}) {
  const { t } = useTranslation()

  if (!parsed.ok || !parsed.model) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center gap-2 rounded-lg border bg-muted/20 p-6 text-center',
          className
        )}
      >
        <AlertTriangle className="size-6 text-warning-foreground" />
        <p className="text-sm font-medium">{t('ui.stacks.visual.yamlLocked')}</p>
        <p className="max-w-md font-mono text-xs text-muted-foreground">
          {parsed.error?.line ? `L${parsed.error.line}: ` : ''}
          {parsed.error?.message}
        </p>
      </div>
    )
  }

  const { services, networks, volumes } = parsed.model
  const serviceNames = services.map((s) => s.name)
  const networkNames = networks.map((n) => n.name)

  return (
    <div className={cn('space-y-3 overflow-y-auto pr-1', className)}>
      {!services.length ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/15 px-6 py-10 text-center">
          <Box className="size-7 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{t('ui.stacks.visual.emptyServices')}</p>
          <AddServiceMenu
            disabled={readOnly}
            onSelect={(key) => onChange(addServiceToYaml(yaml, SERVICE_SNIPPETS[key]()))}
          />
        </div>
      ) : (
        services.map((service) => (
          <ServiceCard
            key={service.name}
            service={service}
            allServiceNames={serviceNames}
            allNetworks={networkNames}
            readOnly={readOnly}
            onChange={(next) => onChange(updateServiceInYaml(yaml, service.name, next))}
            onDuplicate={() => onChange(duplicateServiceInYaml(yaml, service.name))}
            onRemove={() => onChange(removeServiceFromYaml(yaml, service.name))}
          />
        ))
      )}

      <div className="grid gap-3 @xl:grid-cols-2">
        <TopResourcesSection
          section="networks"
          title={t('ui.networks.title')}
          items={networks}
          readOnly={readOnly}
          onUpsert={(orig, next) => onChange(upsertTopResourceInYaml(yaml, 'networks', orig, next))}
          onRemove={(name) => onChange(removeTopResourceFromYaml(yaml, 'networks', name))}
        />
        <TopResourcesSection
          section="volumes"
          title={t('ui.workspace.tabVolumes')}
          items={volumes}
          readOnly={readOnly}
          onUpsert={(orig, next) => onChange(upsertTopResourceInYaml(yaml, 'volumes', orig, next))}
          onRemove={(name) => onChange(removeTopResourceFromYaml(yaml, 'volumes', name))}
        />
      </div>
    </div>
  )
}
