import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import type { Environment } from '@/features/environments/model/environment-schema'
import { AutomationPage } from '@/features/automation/ui/automation-page'
import { toast } from '@/shared/components/toast'

it('keeps manual and scheduled runs scoped to their rows across navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const jobs = ['manual', 'scheduled', 'other'].map((id) => ({
    id,
    name: id,
    job_type: 'docker_prune',
    environment_id: 'prod',
    enabled: true,
    running: id === 'scheduled',
    interval_secs: 3600,
    config_json: '{}',
    created_at: '',
    updated_at: '',
  }))
  client.setQueryData(qk.jobs(), jobs)
  vi.spyOn(commands, 'listScheduledJobs').mockResolvedValue(jobs)
  let finish!: () => void
  const run = vi.spyOn(commands, 'runScheduledJobNow').mockImplementation(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return { status: 'ok', output: 'done', last_run_at: '', next_run_at: null }
  })
  const render = async (key: string) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <AutomationPage key={key} />
        </QueryClientProvider>
      )
    })
  const enabled = () =>
    Array.from(node.querySelectorAll('[role=switch]'), (item) => !item.hasAttribute('data-disabled'))
  try {
    await render('initial')
    expect(enabled()).toEqual([true, false, true])
    await act(async () =>
      node.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('ui.automation.run') + '"]')!.click()
    )
    const dialog = document.querySelector('[role=alertdialog]')!
    expect(dialog.textContent).toContain('prod')
    expect(dialog.textContent).toContain(i18n.t('ui.automation.pruneNote'))
    expect(run).not.toHaveBeenCalled()
    await act(async () =>
      Array.from(dialog.querySelectorAll('button'))
        .find((b) => b.textContent === i18n.t('ui.automation.docker_prune'))!
        .click()
    )
    expect(run).toHaveBeenCalledWith('manual')
    await render('return')
    expect(enabled()).toEqual([false, false, true])
    expect(node.querySelectorAll('[aria-busy=true]')).toHaveLength(2)
    await act(async () => {
      finish()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(enabled()).toEqual([true, false, true])
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('runs and edits maintenance jobs, tests channels and keeps a blank endpoint private', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const job = {
    id: 'job',
    name: 'Maintenance',
    job_type: 'activity_cleanup',
    enabled: true,
    running: false,
    environment_id: null,
    interval_secs: 900,
    config_json: '{"retention_days":10}',
    last_output: 'Removed 7',
    last_run_at: '2026-01-01',
    next_run_at: null,
    last_status: 'ok',
    created_at: '',
    updated_at: '',
  }
  const channel = {
    id: 'ch',
    name: 'Team',
    provider: 'slack',
    events: ['image_update'],
    enabled: true,
    created_at: '',
    updated_at: '',
  }
  client.setQueryData(qk.jobs(), [job])
  client.setQueryData(qk.channels(), [channel])
  vi.spyOn(commands, 'listScheduledJobs').mockResolvedValue([job])
  vi.spyOn(commands, 'listNotificationChannels').mockResolvedValue([channel])
  const bindings = vi.spyOn(commands, 'listGitStackBindings').mockImplementation(async (envId) => [
    {
      stack_name: envId === 'prod' ? 'web' : 'api',
      binding: {
        stack_id: envId + '-stack',
        branch: 'main',
        repository_id: 'repo',
        repository_name: 'Compose',
        repository_url: 'https://example.org/compose.git',
        compose_path: 'compose.yml',
      },
    },
  ])
  const run = vi
    .spyOn(commands, 'runScheduledJobNow')
    .mockResolvedValue({ status: 'ok', output: 'done', last_run_at: '', next_run_at: null })
  const update = vi.spyOn(commands, 'updateScheduledJob').mockResolvedValue(job)
  const test = vi.spyOn(commands, 'testNotificationChannel').mockResolvedValue(null)
  const edit = vi.spyOn(commands, 'updateNotificationChannel').mockResolvedValue(channel)
  const click = async (label: string) => {
    const button = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === label || b.getAttribute('aria-label') === label
    )
    expect(button, label).toBeDefined()
    await act(async () => {
      button!.click()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <EnvironmentContext.Provider
            value={{
              environments: [
                { id: 'prod', name: 'Production' } as Environment,
                { id: 'dev', name: 'Development' } as Environment,
              ],
              health: new Map(),
            }}
          >
            <AutomationPage />
          </EnvironmentContext.Provider>
        </QueryClientProvider>
      )
    )
    expect(node.querySelector('time')?.dateTime).toBe(job.last_run_at)
    expect(node.textContent).toContain(i18n.t('ui.automation.last'))
    expect(node.textContent).toContain(i18n.t('ui.automation.ok'))
    const output = node.querySelector('details')!
    expect(output.open).toBe(false)
    expect(output.querySelector('summary')?.textContent).toContain(job.last_output)
    output.querySelector('summary')!.click()
    expect(output.open).toBe(true)
    expect(output.querySelector('pre')?.textContent).toBe(job.last_output)
    await click(i18n.t('ui.automation.run'))
    const dialog = document.querySelector('[role=alertdialog]')!
    expect(dialog.textContent).toContain(i18n.t('ui.automation.all'))
    expect(dialog.textContent).toContain(i18n.t('ui.automation.cleanupNote', { days: 10 }))
    expect(run).not.toHaveBeenCalled()
    await click(i18n.t('ui.automation.activity_cleanup'))
    expect(run).toHaveBeenCalledWith('job')
    await click(i18n.t('ui.common.edit'))
    const type = await openFilter(i18n.t('ui.automation.type'))
    expect(type.options).toHaveLength(4)
    await type.choose(i18n.t('ui.automation.activity_cleanup'))
    const interval = await openFilter(i18n.t('ui.automation.interval'))
    expect(interval.options).toHaveLength(4)
    await interval.choose('15m')
    await click(i18n.t('ui.common.save'))
    expect(update).toHaveBeenCalledWith(
      'job',
      expect.objectContaining({
        config_json: job.config_json,
        interval_secs: 900,
        environment_id: null,
        job_type: job.job_type,
      })
    )
    await click(i18n.t('ui.common.edit'))
    await (await openFilter(i18n.t('ui.automation.type'))).choose(i18n.t('ui.automation.git_sync'))
    expect(document.querySelector('form')!.checkValidity()).toBe(false)
    expect(bindings).not.toHaveBeenCalled()
    await (await openFilter(i18n.t('ui.nav.environments'))).choose('Production')
    expect(bindings).toHaveBeenCalledWith('prod')
    const stacks = await openFilter(i18n.t('ui.automation.stack'))
    expect(stacks.options.map((item) => item.textContent)).toEqual([i18n.t('ui.automation.allGitStacks'), 'web (main)'])
    await stacks.choose('web (main)')
    expect(new FormData(document.querySelector('form')!).get('stack_id')).toBe('prod-stack')
    await (await openFilter(i18n.t('ui.nav.environments'))).choose('Development')
    expect(bindings).toHaveBeenCalledWith('dev')
    const dev = await openFilter(i18n.t('ui.automation.stack'))
    expect(dev.trigger.textContent).toContain(i18n.t('ui.automation.allGitStacks'))
    expect(new FormData(document.querySelector('form')!).get('stack_id')).toBe('')
    expect(dev.options.map((item) => item.textContent)).toEqual([i18n.t('ui.automation.allGitStacks'), 'api (main)'])
    await dev.choose('api (main)')
    await (await openFilter(i18n.t('ui.automation.interval'))).choose('6h')
    await click(i18n.t('ui.common.save'))
    expect(update).toHaveBeenLastCalledWith(
      'job',
      expect.objectContaining({
        environment_id: 'dev',
        interval_secs: 21600,
        job_type: 'git_sync',
        config_json: '{"stack_id":"dev-stack"}',
      })
    )
    await click(i18n.t('ui.common.edit'))
    await (await openFilter(i18n.t('ui.automation.type'))).choose(i18n.t('ui.automation.git_sync'))
    await (await openFilter(i18n.t('ui.nav.environments'))).choose('Production')
    await click(i18n.t('ui.common.save'))
    expect(update).toHaveBeenLastCalledWith('job', expect.objectContaining({ job_type: 'git_sync', config_json: '{}' }))

    const imageJob = {
      ...job,
      job_type: 'image_update_check',
      environment_id: 'prod',
      config_json: '{"images":["db:1","web:2"]}',
      last_status: 'partial',
      last_output: JSON.stringify({
        kind: 'image_update_check',
        total: 2,
        updates: 1,
        current: 0,
        failed: 1,
        skipped: 0,
        available: ['web:2'],
        errors: [['db:1', 'image.invalid_reference']],
        omitted: 0,
      }),
    }
    vi.mocked(commands.listScheduledJobs).mockResolvedValue([imageJob])
    await act(async () => {
      client.setQueryData(qk.jobs(), [imageJob])
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(node.textContent).toContain(i18n.t('ui.tasks.partial'))
    expect(node.querySelector('pre')?.textContent).toContain('web:2')
    expect(node.querySelector('pre')?.textContent).toContain(
      'db:1 · ' + i18n.t('backend.errors.image.invalid_reference.message')
    )
    const warning = vi.spyOn(toast, 'warning').mockReturnValue(1)
    run.mockResolvedValueOnce({ status: 'partial', output: imageJob.last_output, last_run_at: '', next_run_at: null })
    await click(i18n.t('ui.automation.run'))
    expect(warning).toHaveBeenCalledWith(
      job.name + ' · ' + i18n.t('ui.tasks.partial'),
      expect.objectContaining({
        description: i18n.t('ui.automation.imageSummary', { total: 2, updates: 1, current: 0, failed: 1, skipped: 0 }),
      })
    )
    await click(i18n.t('ui.common.edit'))
    const images = document.querySelector<HTMLTextAreaElement>('textarea[name=images]')!
    expect(images.value).toBe('db:1\nweb:2')
    images.value = ' db:1, web:2, \n registry:5000/api:latest \n'
    await click(i18n.t('ui.common.save'))
    expect(update).toHaveBeenLastCalledWith(
      'job',
      expect.objectContaining({
        job_type: 'image_update_check',
        config_json: '{"images":["db:1","web:2","registry:5000/api:latest"]}',
      })
    )
    await click(i18n.t('ui.common.edit'))
    document.querySelector<HTMLTextAreaElement>('textarea[name=images]')!.value = ' , \n '
    await click(i18n.t('ui.common.save'))
    expect(update).toHaveBeenLastCalledWith(
      'job',
      expect.objectContaining({ job_type: 'image_update_check', config_json: '{}' })
    )
    await click(i18n.t('ui.automation.channels'))
    expect(node.querySelector('h2')?.textContent).toBe(channel.name)
    expect(node.querySelector('ul li')?.textContent).toBe(i18n.t('ui.automation.image_update'))
    await click(i18n.t('ui.automation.test'))
    expect(test).toHaveBeenCalledWith('ch')
    await click(i18n.t('ui.common.edit'))
    const provider = await openFilter(i18n.t('ui.automation.provider'))
    expect(provider.options).toHaveLength(7)
    await provider.choose('Slack')
    expect(document.querySelectorAll('[name=events]')).toHaveLength(6)
    expect(document.querySelector<HTMLInputElement>('[name=endpoint]')?.value).toBe('')
    await click(i18n.t('ui.common.save'))
    expect(edit).toHaveBeenCalledWith('ch', {
      name: 'Team',
      provider: 'slack',
      endpoint: null,
      enabled: true,
      events: ['image_update'],
    })
    await act(async () => {
      node.querySelector<HTMLElement>('[role=switch]')!.click()
    })
    expect(edit).toHaveBeenLastCalledWith('ch', expect.objectContaining({ enabled: false, endpoint: null }))
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
