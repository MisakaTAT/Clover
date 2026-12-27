import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import {
  commands,
  type GitRepositorySummary,
  type GitStackBinding,
  type GitSyncResult,
  type StackSummary,
} from '@/types/app-bindings'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import type { Environment } from '@/features/environments/model/environment-schema'
import { GitOPSPage } from '@/features/gitops/ui/gitops-page'
import { CreateGitStackDialog } from '@/features/stacks/ui/create-git-stack-dialog'
import { GitSyncBar } from '@/features/stacks/ui/git-sync-bar'

vi.mock('@/features/stacks/ui/stack-diff', () => ({
  default: ({ original, modified }: { original: string; modified: string }) => (
    <div>
      {original} → {modified}
    </div>
  ),
}))

const repo: GitRepositorySummary = {
  id: 'r1',
  name: 'team',
  url: 'https://example.org/stack.git',
  default_branch: 'release',
  auth_type: 'https_token',
  has_passphrase: false,
  username: 'user',
  created_at: '',
  updated_at: '',
}
const binding: GitStackBinding = {
  stack_id: 's1',
  repository_id: 'r1',
  repository_name: 'team',
  repository_url: repo.url,
  branch: 'release',
  compose_path: 'compose.yml',
  env_path: null,
  auto_sync_interval_secs: null,
  last_commit_sha: '1234567890abcdef',
  last_sync_at: '2026-01-01T00:00:00Z',
  last_sync_status: 'synced',
  last_sync_error: null,
}
const client = createQueryClient()
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  root = createRoot(node)
  client.setQueryData(qk.gitRepositories(), [repo])
  vi.spyOn(commands, 'listGitRepositories').mockResolvedValue([repo])
})
afterEach(() => {
  act(() => root.unmount())
  client.clear()
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function render(page: ReactNode) {
  act(() => root.render(<QueryClientProvider client={client}>{page}</QueryClientProvider>))
}
function button(label: string, scope: ParentNode = document) {
  const el = Array.from(scope.querySelectorAll('button')).find(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label
  )
  expect(el, label).toBeDefined()
  return el!
}
async function click(label: string, scope?: ParentNode) {
  await act(async () => {
    button(label, scope).click()
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}
async function chooseAction(label: string, stack?: string) {
  await click(i18n.t('ui.common.moreActions') + (stack ? ' · ' + stack : ''))
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(
    (el) => el.textContent === label
  )
  expect(item, label).toBeDefined()
  await act(async () => item!.click())
}
function change(selector: string, value: string) {
  const el = document.querySelector<HTMLInputElement>(selector)!
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('creates, tests, edits without exposing credentials and confirms removal', async () => {
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const create = vi
    .spyOn(commands, 'createGitRepository')
    .mockRejectedValueOnce({ kind: 'validation', code: 'gitops.secret_required' })
    .mockResolvedValue(repo)
  const edit = vi.spyOn(commands, 'updateGitRepository').mockResolvedValue(repo)
  const test = vi.spyOn(commands, 'testGitRepository').mockResolvedValue({ reachable: true, branches: ['release'] })
  const remove = vi.spyOn(commands, 'deleteGitRepository').mockResolvedValue(null)
  render(<GitOPSPage />)
  expect(document.body.textContent).toContain(repo.url)
  await click(repo.name)
  await click(i18n.t('ui.gitops.add'))
  change('[name=name]', 'web')
  change('[name=url]', repo.url)
  await (await openFilter(i18n.t('ui.gitops.auth'))).choose(i18n.t('ui.gitops.https_token'))
  await click(i18n.t('ui.common.save'))
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ secret: null, auth_type: 'https_token' }))
  expect(error).toHaveBeenCalledWith(i18n.t('backend.errors.gitops.secret_required.message'), expect.anything())
  change('[name=secret]', 'value')
  await click(i18n.t('ui.common.save'))
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'web', secret: 'value', auth_type: 'https_token' })
  )
  await chooseAction(i18n.t('ui.gitops.test'))
  expect(test).toHaveBeenCalledWith('r1')
  const message = i18n.t('ui.gitops.connected_one', { count: 1 })
  expect(success).toHaveBeenCalledWith(message, { description: repo.name })
  expect(document.querySelector('header')?.textContent).not.toContain(message)
  await chooseAction(i18n.t('ui.gitops.edit'))
  expect(document.querySelector<HTMLInputElement>('[name=secret]')?.value).toBe('')
  await click(i18n.t('ui.common.save'))
  expect(edit).toHaveBeenCalledWith('r1', expect.objectContaining({ secret: null }))
  await chooseAction(i18n.t('ui.common.delete'))
  expect(remove).not.toHaveBeenCalled()
  await click(i18n.t('ui.common.delete'), document.querySelector('[role=alertdialog]')!)
  expect(remove).toHaveBeenCalledWith('r1')
})

it('fills an SSH key selected on this device and preserves whitespace in its masked passphrase', async () => {
  vi.spyOn(commands, 'pickGitPrivateKey').mockResolvedValue('fixture-key')
  const create = vi.spyOn(commands, 'createGitRepository').mockResolvedValue(repo)
  render(<GitOPSPage />)
  await click(repo.name)
  await click(i18n.t('ui.gitops.add'))
  change('[name=name]', 'web')
  change('[name=url]', 'git@example.org:repo.git')
  await (await openFilter(i18n.t('ui.gitops.auth'))).choose(i18n.t('ui.gitops.ssh_key'))
  await click(i18n.t('ui.gitops.pickKey'))
  expect(document.querySelector<HTMLTextAreaElement>('[name=secret]')?.value).toBe('fixture-key')
  const phrase = document.querySelector<HTMLInputElement>('[name=passphrase]')!
  expect(phrase.type).toBe('password')
  change('[name=passphrase]', ' space ')
  await click(i18n.t('ui.stacks.show'))
  expect(phrase.type).toBe('text')
  await click(i18n.t('ui.common.save'))
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ secret: 'fixture-key', passphrase: ' space ' }))
})

it('offers to clear a saved passphrase only while reusing the existing SSH key', async () => {
  const ssh = { ...repo, auth_type: 'ssh_key' as const, url: 'git@example.org:repo.git', has_passphrase: true }
  client.setQueryData(qk.gitRepositories(), [ssh])
  vi.mocked(commands.listGitRepositories).mockResolvedValue([ssh])
  const edit = vi.spyOn(commands, 'updateGitRepository').mockResolvedValue(ssh)
  vi.spyOn(commands, 'pickGitPrivateKey').mockResolvedValue('new-key')
  render(<GitOPSPage />)
  await chooseAction(i18n.t('ui.gitops.edit'))
  const clear = () => document.querySelector<HTMLElement>('[role=dialog] [role=checkbox]')
  const hint = () => document.querySelector<HTMLInputElement>('[name=passphrase]')?.placeholder
  expect(hint()).toBe(i18n.t('ui.env.keepPassphrase'))
  change('[name=secret]', 'pasted-key')
  expect(clear()).toBeNull()
  expect(hint()).toBe(i18n.t('ui.env.passphraseHint'))
  change('[name=secret]', '')
  act(() => clear()!.click())
  await click(i18n.t('ui.common.save'))
  expect(edit).toHaveBeenCalledWith(
    ssh.id,
    expect.objectContaining({ secret: null, passphrase: null, clear_passphrase: true })
  )
  await chooseAction(i18n.t('ui.gitops.edit'))
  await click(i18n.t('ui.gitops.pickKey'))
  expect(clear()).toBeNull()
  expect(hint()).toBe(i18n.t('ui.env.passphraseHint'))
  await click(i18n.t('ui.common.save'))
  expect(edit).toHaveBeenCalledWith(
    ssh.id,
    expect.objectContaining({ secret: 'new-key', passphrase: null, clear_passphrase: false })
  )
})

it('selects the default branch, validates paths and submits Git stack settings', async () => {
  const create = vi.spyOn(commands, 'createGitStack').mockResolvedValue({ id: 's1' } as StackSummary)
  const close = vi.fn()
  render(<CreateGitStackDialog envId="dev" onClose={close} />)
  await (await openFilter(i18n.t('ui.gitops.repository'))).choose(repo.name)
  expect(document.querySelector<HTMLInputElement>('[name=branch]')?.value).toBe('release')
  change('input[required]:not([name])', 'web')
  change('[name=compose_path]', '../bad')
  expect(button(i18n.t('ui.common.create')).disabled).toBe(true)
  change('[name=compose_path]', 'prod/compose.yml')
  change('[name=env_path]', 'prod/.env')
  await (await openFilter(i18n.t('ui.gitops.interval'))).choose(i18n.t('ui.gitops.minutes', { minutes: 5 }))
  act(() => document.querySelector<HTMLElement>('[role=switch]')!.click())
  await click(i18n.t('ui.gitops.createDeploy'))
  expect(create).toHaveBeenCalledWith('dev', {
    name: 'web',
    repository_id: 'r1',
    branch: 'release',
    compose_path: 'prod/compose.yml',
    env_path: 'prod/.env',
    auto_sync_interval_secs: 300,
    deploy_now: true,
    working_dir: null,
    env_vars: [],
  })
  expect(close).toHaveBeenCalled()
})

it('syncs, forces redeployment, edits polling', async () => {
  client.setQueryData(qk.gitBinding('dev', 's1'), binding)
  vi.spyOn(commands, 'getGitStackBinding').mockResolvedValue(binding)
  const update = vi.spyOn(commands, 'updateGitStackBinding').mockResolvedValue(binding)
  const sync = vi.spyOn(commands, 'syncGitStack').mockResolvedValue({
    changed: false,
    deployed: false,
    op_id: null,
    stack_id: 's1',
    current_commit: 'abc',
    previous_commit: 'abc',
    synced_at: '',
  })
  render(<GitSyncBar envId="dev" stackId="s1" stackName="Web" />)
  expect(document.body.textContent).toContain('12345678')
  await click(i18n.t('ui.gitops.sync'))
  await click(i18n.t('ui.gitops.force'))
  const dialog = document.querySelector('[role=alertdialog]')!
  expect(dialog.textContent).toContain(
    i18n.t('ui.gitops.confirmForce', { env: 'dev', stack: 'Web', branch: binding.branch })
  )
  expect(sync).toHaveBeenCalledTimes(1)
  await click(i18n.t('ui.gitops.force'), dialog)
  expect(sync.mock.calls).toEqual([
    ['dev', 's1', false],
    ['dev', 's1', true],
  ])
  await click(i18n.t('ui.gitops.settings'))
  await (await openFilter(i18n.t('ui.gitops.interval'))).choose(i18n.t('ui.gitops.minutes', { minutes: 15 }))
  await click(i18n.t('ui.common.save'))
  expect(update).toHaveBeenCalledWith('dev', 's1', expect.objectContaining({ auto_sync_interval_secs: 900 }))
})

it('omits the Compose panel for env-only changes and shows empty history', async () => {
  client.setQueryData(qk.gitBinding('dev', 's1'), binding)
  vi.spyOn(commands, 'getGitStackBinding').mockResolvedValue(binding)
  vi.spyOn(commands, 'previewGitStackSync').mockResolvedValue({
    current_commit: binding.last_commit_sha,
    remote_commit: '2'.repeat(40),
    commit_message: 'Update .env',
    commit_author: 'Dev',
    commit_time: '',
    has_changes: true,
    env_changed: true,
    local_compose_yaml: 'identical',
    remote_compose_yaml: 'identical',
  })
  vi.spyOn(commands, 'listGitStackCommits').mockResolvedValue([])
  render(<GitSyncBar envId="dev" stackId="s1" stackName="Web" />)
  await click(i18n.t('ui.gitops.check'))
  const preview = document.querySelector('[role=dialog]')!
  expect(preview.textContent).toContain(i18n.t('ui.gitops.envChanged'))
  expect(preview.textContent).not.toContain('identical')
  expect(button(i18n.t('ui.gitops.sync'), preview).disabled).toBe(false)
  await click(i18n.t('ui.common.cancel'), preview)
  await click(i18n.t('ui.gitops.history'))
  expect(document.body.textContent).toContain(i18n.t('ui.gitops.noCommits'))
})

it.each([true, false])(
  'compares Compose, rolls back with pause=%s and refreshes detail before detaching',
  async (pause) => {
    const current = '1'.repeat(40)
    const sha = '2'.repeat(40)
    const linked = { ...binding, last_commit_sha: current, auto_sync_interval_secs: 300 }
    client.setQueryData(qk.gitBinding('dev', 's1'), linked)
    vi.spyOn(commands, 'getGitStackBinding').mockResolvedValue(linked)
    vi.spyOn(commands, 'previewGitStackSync').mockResolvedValue({
      current_commit: current,
      remote_commit: sha,
      commit_message: 'Upgrade',
      commit_author: 'Dev',
      commit_time: '',
      has_changes: true,
      env_changed: true,
      local_compose_yaml: 'before',
      remote_compose_yaml: 'after',
    })
    const history = vi.spyOn(commands, 'listGitStackCommits').mockResolvedValue(
      [current, sha].map((value) => ({
        sha: value,
        short_sha: value.slice(0, 8),
        message: 'Version',
        author: 'Dev',
        committed_at: '',
      }))
    )
    const result = {
      changed: true,
      deployed: true,
      op_id: 'op',
      stack_id: 's1',
      current_commit: sha,
      previous_commit: current,
      synced_at: '',
    }
    const sync = vi.spyOn(commands, 'syncGitStack').mockResolvedValue(result)
    const rollback = vi.spyOn(commands, 'rollbackGitStack').mockResolvedValue(result)
    const detach = vi.spyOn(commands, 'detachGitStackBinding').mockResolvedValue(null)
    render(<GitSyncBar envId="dev" stackId="s1" stackName="Web" />)
    await click(i18n.t('ui.gitops.check'))
    const preview = document.querySelector('[role=dialog]')!
    expect(preview.textContent).toContain('Upgrade')
    expect(preview.textContent).toContain('before → after')
    expect(preview.textContent).toContain(i18n.t('ui.gitops.envChanged'))
    expect(sync).not.toHaveBeenCalled()
    await click(i18n.t('ui.gitops.sync'), preview)
    expect(sync).toHaveBeenCalledWith('dev', 's1', false)
    await click(i18n.t('ui.gitops.history'))
    expect(history).toHaveBeenCalledWith('dev', 's1', 30)
    expect(document.querySelector('[role=dialog] li')?.textContent).toContain(i18n.t('ui.gitops.current'))
    await click(i18n.t('ui.gitops.rollback'))
    expect(rollback).not.toHaveBeenCalled()
    const confirm = document.querySelector('[role=alertdialog]')!
    const checkbox = confirm.querySelector<HTMLElement>('[role=checkbox]')!
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    if (!pause) act(() => checkbox.click())
    render(<GitSyncBar envId="dev" stackId="s1" stackName="Web" disabled />)
    expect(button(i18n.t('ui.gitops.rollback'), confirm).disabled).toBe(true)
    render(<GitSyncBar envId="dev" stackId="s1" stackName="Web" />)
    await click(i18n.t('ui.gitops.rollback'), confirm)
    expect(rollback).toHaveBeenCalledWith('dev', 's1', sha, pause)
    await click(i18n.t('ui.gitops.settings'))
    await click(i18n.t('ui.gitops.detach'))
    expect(detach).not.toHaveBeenCalled()
    let finishRefresh!: () => void
    const refreshing = new Promise<void>((resolve) => {
      finishRefresh = resolve
    })
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockReturnValueOnce(refreshing)
    const remove = vi.spyOn(client, 'removeQueries')
    await click(i18n.t('ui.gitops.detach'), document.querySelector('[role=alertdialog]')!)
    expect(detach).toHaveBeenCalledWith('dev', 's1')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.stackDetail('dev', 's1'), exact: true })
    expect(remove).not.toHaveBeenCalled()
    await act(async () => finishRefresh())
    expect(remove).toHaveBeenCalledWith({ queryKey: qk.gitBinding('dev', 's1') })
  }
)

const environments = [
  { id: 'dev', name: 'Development', capabilities: { host_shell: true } },
  { id: 'prod', name: 'Production', capabilities: { host_shell: true } },
] as Environment[]

function renderWorkspace() {
  render(
    <EnvironmentContext.Provider value={{ environments, active: environments[0], health: new Map() }}>
      <GitOPSPage />
    </EnvironmentContext.Provider>
  )
}

it('updates the linked stacks automatically without running a sync', async () => {
  vi.useFakeTimers()
  try {
    vi.spyOn(commands, 'listGitStackBindings')
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ stack_name: 'Web', binding }])
    const sync = vi.spyOn(commands, 'syncGitStack')
    renderWorkspace()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(document.body.textContent).toContain(i18n.t('ui.gitops.noLinkedStacks'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000)
    })
    expect(document.querySelector('a[href="/env/dev/stacks/s1"]')?.textContent).toContain('Web')
    expect(sync).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('shows only the active repository and environment and refreshes its stack after sync', async () => {
  const entries = [
    { stack_name: 'Web', binding },
    { stack_name: 'Unrelated', binding: { ...binding, stack_id: 's2', repository_id: 'other' } },
  ]
  const list = vi
    .spyOn(commands, 'listGitStackBindings')
    .mockImplementation(async (id) => (id === 'prod' ? entries : []))
  const sync = vi.spyOn(commands, 'syncGitStack').mockResolvedValue({
    changed: false,
    deployed: false,
    op_id: null,
    stack_id: 's1',
    current_commit: 'abc',
    previous_commit: 'abc',
    synced_at: '',
  })
  client.setQueryData(qk.gitBindings('dev'), [])
  client.setQueryData(qk.gitBindings('prod'), entries)
  renderWorkspace()
  expect(document.querySelector('header')?.textContent).not.toContain(i18n.t('ui.nav.gitops'))
  expect(document.querySelector('header [role=group]')?.textContent).toContain(repo.name)
  expect(document.body.textContent).toContain(i18n.t('ui.gitops.noLinkedStacks'))
  await (await openFilter(i18n.t('ui.nav.environments'))).choose('Production')
  expect(list).toHaveBeenCalledWith('prod')
  expect(document.querySelector('section h2')?.textContent).toBe(i18n.t('ui.gitops.linked'))
  expect(document.querySelector('a[href="/env/prod/stacks/s1"]')?.textContent).toContain('Web')
  const cells = document.querySelectorAll('tbody tr:first-child td')
  expect(cells).toHaveLength(8)
  expect(cells[0].textContent).toBe('Web')
  expect(cells[1].textContent).toContain(i18n.t('ui.gitops.synced'))
  expect(cells[2].querySelector('time')?.dateTime).toBe(binding.last_sync_at)
  expect(cells[3].textContent).toBe(i18n.t('ui.gitops.manual'))
  expect(cells[4].textContent).toBe('release')
  expect(cells[5].textContent).toBe('12345678')
  expect(cells[6].textContent).toBe('compose.yml')
  expect(document.body.textContent).not.toContain('Unrelated')
  expect(sync).not.toHaveBeenCalled()
  list.mockClear()
  const syncButton = button(i18n.t('ui.gitops.sync') + ' · Web')
  expect(syncButton.title).toBe(i18n.t('ui.gitops.sync'))
  expect(syncButton.textContent).toBe('')
  await click(i18n.t('ui.gitops.sync') + ' · Web')
  expect(sync.mock.calls).toEqual([['prod', 's1', false]])
  expect(list).toHaveBeenCalledWith('prod')
  await chooseAction(i18n.t('ui.gitops.settings'), 'Web')
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('Production / Web')
  expect(document.querySelector<HTMLInputElement>('[name=compose_path]')?.value).toBe('compose.yml')
})

it('filters repositories and opens deployment with the matching repository, branch and environment', async () => {
  const other = { ...repo, id: 'r2', name: 'infra', default_branch: 'feature/edge', url: 'https://example.org/ops.git' }
  client.setQueryData(qk.gitRepositories(), [repo, other])
  client.setQueryData(qk.gitBindings('dev'), [])
  vi.mocked(commands.listGitRepositories).mockResolvedValue([repo, other])
  vi.spyOn(commands, 'listGitStackBindings').mockResolvedValue([])
  client.setQueryData(qk.gitBindings('prod'), [])
  renderWorkspace()
  await (await openFilter(i18n.t('ui.nav.environments'))).choose('Production')
  await click(repo.name)
  change('[name=repo-search]', 'missing')
  expect(document.body.textContent).toContain(i18n.t('ui.common.noMatch'))
  change('[name=repo-search]', 'EDGE')
  expect(document.body.textContent).toContain(repo.url)
  const options = document.querySelectorAll<HTMLElement>('[role=option]')
  expect(options).toHaveLength(1)
  expect(options[0].textContent).toContain(other.name)
  await act(async () => options[0].click())
  expect(document.body.textContent).toContain(other.url)
  expect(document.body.textContent).not.toContain(repo.url)
  await click(i18n.t('ui.gitops.createStack'))
  const dialog = document.querySelector('[role=dialog]')!
  expect(dialog.textContent).toContain('Production')
  expect(dialog.textContent).toContain('infra')
  expect(dialog.querySelector<HTMLInputElement>('[name=branch]')?.value).toBe('feature/edge')
  const create = vi.spyOn(commands, 'createGitStack').mockResolvedValue({ id: 's3', name: 'edge' } as StackSummary)
  change('input[required]:not([name])', 'edge')
  await click(i18n.t('ui.common.create'), dialog)
  expect(create).toHaveBeenCalledWith(
    'prod',
    expect.objectContaining({ repository_id: 'r2', deploy_now: false, branch: 'feature/edge' })
  )
  expect(location.pathname).toBe('/')
  expect(document.querySelector('[role=dialog]')).toBeNull()
})

it('cancels repository search without changing the current repository or its actions', async () => {
  const other = { ...repo, id: 'r2', name: 'infra', url: 'https://example.org/ops.git' }
  client.setQueryData(qk.gitRepositories(), [repo, other])
  vi.mocked(commands.listGitRepositories).mockResolvedValue([repo, other])
  const test = vi.spyOn(commands, 'testGitRepository').mockResolvedValue({ reachable: true, branches: ['release'] })
  render(<GitOPSPage />)
  await click(repo.name)
  change('[name=repo-search]', 'ops.git')
  expect(document.querySelector('[role=option]')?.textContent).toContain(other.name)
  await act(async () => {
    document
      .querySelector('[name=repo-search]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(button(repo.name).getAttribute('aria-expanded')).toBe('false')
  await chooseAction(i18n.t('ui.gitops.test'))
  expect(test).toHaveBeenCalledWith(repo.id)
})

it('does not request bindings without an environment and offers environment management', () => {
  const list = vi.spyOn(commands, 'listGitStackBindings')
  render(<GitOPSPage />)
  expect(list).not.toHaveBeenCalled()
  expect(document.querySelector('a[href="/environments"]')).toBeTruthy()
})

it('can add the first repository without an environment', async () => {
  client.setQueryData(qk.gitRepositories(), [])
  vi.mocked(commands.listGitRepositories).mockResolvedValue([])
  render(<GitOPSPage />)
  expect(document.body.textContent).toContain(i18n.t('ui.gitops.empty'))
  await click(i18n.t('ui.gitops.add'))
  expect(document.querySelector('[name=url]')).toBeTruthy()
})

it('reloads persisted failure details when a manual sync fails', async () => {
  const entries = [{ stack_name: 'Web', binding }]
  client.setQueryData(qk.gitBindings('dev'), entries)
  const list = vi.spyOn(commands, 'listGitStackBindings').mockResolvedValue(entries)
  const sync = vi.spyOn(commands, 'syncGitStack').mockRejectedValue(new Error('sync failed'))
  renderWorkspace()
  list.mockResolvedValue([
    { stack_name: 'Web', binding: { ...binding, last_sync_status: 'error', last_sync_error: 'gitops.path_invalid' } },
  ])
  await click(i18n.t('ui.gitops.sync') + ' · Web')
  expect(document.body.textContent).toContain(i18n.t('ui.gitops.error'))
  expect(document.querySelector('tbody tr')?.textContent).not.toContain(
    i18n.t('backend.errors.gitops.path_invalid.message')
  )
  await click(i18n.t('ui.gitops.error') + ' · Web')
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    i18n.t('backend.errors.gitops.path_invalid.message')
  )
  await click(i18n.t('ui.gitops.error') + ' · Web')
  await click(i18n.t('ui.gitops.retrySync') + ' · Web')
  expect(sync.mock.calls).toEqual([
    ['dev', 's1', false],
    ['dev', 's1', false],
  ])
})

it('shows a warning when the remote is reachable but its default branch is missing', async () => {
  const warning = vi.spyOn(toast, 'warning')
  vi.spyOn(commands, 'testGitRepository').mockResolvedValue({ reachable: true, branches: ['main'] })
  render(<GitOPSPage />)
  await chooseAction(i18n.t('ui.gitops.test'))
  const message = i18n.t('ui.gitops.missingBranch', { branch: repo.default_branch })
  expect(warning).toHaveBeenCalledWith(message, { description: repo.name })
  expect(document.querySelector('header')?.textContent).not.toContain(message)
})

it('reports repository connection failures through the shared error toast', async () => {
  const error = vi.spyOn(toast, 'error')
  vi.spyOn(commands, 'testGitRepository').mockRejectedValue({ code: 'gitops.remote_failed', kind: 'internal' })
  render(<GitOPSPage />)
  await chooseAction(i18n.t('ui.gitops.test'))
  const message = i18n.t('backend.errors.gitops.remote_failed.message')
  expect(error).toHaveBeenCalledWith(message, expect.any(Object))
  expect(document.querySelector('header')?.textContent).not.toContain(message)
})

it('keeps the selected environment visible without offering stack actions when host shell is unavailable', () => {
  const env = { ...environments[0], capabilities: { ...environments[0].capabilities, host_shell: false } }
  const list = vi.spyOn(commands, 'listGitStackBindings')
  render(
    <EnvironmentContext.Provider value={{ environments: [env], active: env, health: new Map() }}>
      <GitOPSPage />
    </EnvironmentContext.Provider>
  )
  expect(document.body.textContent).toContain(env.name)
  expect(document.body.textContent).toContain(i18n.t('ui.stacks.unsupported'))
  expect(document.body.textContent).not.toContain(i18n.t('ui.gitops.createStack'))
  expect(list).not.toHaveBeenCalled()
})

it('confirms forced deployment with the exact environment, stack and branch', async () => {
  const entries = [{ stack_name: 'Web', binding }]
  client.setQueryData(qk.gitBindings('dev'), entries)
  vi.spyOn(commands, 'listGitStackBindings').mockResolvedValue(entries)
  const sync = vi.spyOn(commands, 'syncGitStack').mockResolvedValue({
    changed: false,
    deployed: true,
    op_id: 'op',
    stack_id: 's1',
    current_commit: 'abc',
    previous_commit: 'abc',
    synced_at: '',
  })
  renderWorkspace()
  await chooseAction(i18n.t('ui.gitops.force'), 'Web')
  const dialog = document.querySelector('[role=alertdialog]')!
  expect(dialog.textContent).toContain(
    i18n.t('ui.gitops.confirmForce', { stack: 'Web', env: 'Development', branch: 'release' })
  )
  expect(sync).not.toHaveBeenCalled()
  await click(i18n.t('ui.gitops.force'), dialog)
  expect(sync.mock.calls).toEqual([['dev', 's1', true]])
})

it('keeps pending sync scoped to its environment across navigation', async () => {
  const entries = [{ stack_name: 'Web', binding }]
  for (const id of ['dev', 'prod']) client.setQueryData(qk.gitBindings(id), entries)
  vi.spyOn(commands, 'listGitStackBindings').mockResolvedValue(entries)
  let finish!: (result: GitSyncResult) => void
  const pending = new Promise<GitSyncResult>((resolve) => {
    finish = resolve
  })
  vi.spyOn(commands, 'syncGitStack').mockReturnValue(pending)
  renderWorkspace()
  await click(i18n.t('ui.gitops.sync') + ' · Web')
  expect(button(i18n.t('ui.gitops.syncing') + ' · Web').disabled).toBe(true)
  await (await openFilter(i18n.t('ui.nav.environments'))).choose('Production')
  expect(button(i18n.t('ui.gitops.sync') + ' · Web').disabled).toBe(false)
  await (await openFilter(i18n.t('ui.nav.environments'))).choose('Development')
  expect(button(i18n.t('ui.gitops.syncing') + ' · Web').disabled).toBe(true)
  await act(async () => {
    finish({
      changed: false,
      deployed: false,
      op_id: null,
      stack_id: 's1',
      current_commit: 'abc',
      previous_commit: 'abc',
      synced_at: '',
    })
    await new Promise((resolve) => setTimeout(resolve, 15))
  })
  expect(button(i18n.t('ui.gitops.sync') + ' · Web').disabled).toBe(false)
})
