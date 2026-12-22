import { act, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Boxes } from 'lucide-react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { Details } from '@/shared/components/expandable'
import {
  DataTable,
  EmptyState,
  EntityHero,
  FilterSelect,
  PageContent,
  PageShell,
  PageToolbar,
  ToolbarButton,
  ToolbarSearch,
  RefreshButton,
  StatCard,
  ToneBadge,
} from '@/shared/components'

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

function render(content: ReactNode) {
  act(() => root.render(content))
}

it('places search, filters and actions in a single toolbar above scrolling content', () => {
  render(
    <PageShell>
      <PageToolbar left="Search" right={<button>Refresh</button>}>
        Filters
      </PageToolbar>
      <PageContent innerClassName="grid">Results</PageContent>
    </PageShell>
  )
  const shell = host.firstElementChild!
  expect(shell.classList.contains('h-full')).toBe(true)
  expect(shell.children).toHaveLength(2)
  const [toolbar, content] = shell.children
  expect(toolbar.textContent).toBe('SearchFiltersRefresh')
  expect(toolbar.classList.contains('overflow-x-auto')).toBe(true)
  expect(content.className).toContain('overflow-y-auto')
  expect(content.className).toContain('px-4')
  expect(content.className).toContain('py-4')
  expect(content.querySelector('.grid')?.textContent).toBe('Results')
})

it('groups toolbar utilities separately and keeps icon actions named and interactive', () => {
  const toggle = vi.fn()
  const refresh = vi.fn()
  render(
    <PageToolbar
      right={<button>Create</button>}
      tools={
        <>
          <ToolbarButton iconOnly icon={Boxes} label="Show resources" aria-pressed onClick={toggle} />
          <RefreshButton busy onClick={refresh} />
        </>
      }
    >
      <ToolbarSearch placeholder="Find resources" value="" onChange={vi.fn()} />
    </PageToolbar>
  )
  expect(host.querySelector('input[data-page-search]')?.getAttribute('aria-label')).toBe('Find resources')
  const tools = host.querySelector('[role=group]')!
  const buttons = tools.querySelectorAll('button')
  expect(buttons).toHaveLength(2)
  expect(buttons[0].title).toBe('Show resources')
  expect(buttons[0].getAttribute('aria-label')).toBe('Show resources')
  expect(buttons[0].getAttribute('aria-pressed')).toBe('true')
  act(() => buttons[0].click())
  expect(toggle).toHaveBeenCalledOnce()
  expect(buttons[1].disabled).toBe(true)
  act(() => buttons[1].click())
  expect(refresh).not.toHaveBeenCalled()
})

it('centers one accessible loader outside the content wrapper until the page is ready', () => {
  function Results({ loading }: { loading: boolean }) {
    return (
      <PageContent loading={loading} innerClassName="space-y-4">
        <p>Results</p>
      </PageContent>
    )
  }
  render(<Results loading />)
  const loader = host.querySelector('[data-slot=loading-state]')!
  expect(loader.parentElement).toBe(host.firstElementChild)
  expect(loader.classList.contains('place-items-center')).toBe(true)
  expect(loader.querySelectorAll('[role=status]')).toHaveLength(1)
  expect(loader.querySelector('[role=status]')?.getAttribute('aria-label')).toBe(i18n.t('ui.common.loading'))
  expect(host.textContent).toBe('')
  render(<Results loading={false} />)
  expect(host.querySelector('[role=status]')).toBeNull()
  expect(host.querySelector('.space-y-4')?.textContent).toBe('Results')
})

it('keeps a loading filter disabled and replaces its placeholder with a compact loader', () => {
  render(<FilterSelect loading value="" options={[]} onValueChange={vi.fn()} placeholder="Choose a state" />)
  const trigger = host.querySelector('button')!
  expect(trigger.disabled).toBe(true)
  expect(trigger.querySelector('[role=status]')?.classList.contains('size-4')).toBe(true)
  expect(trigger.getAttribute('aria-busy')).toBe('true')
  expect(trigger.textContent).not.toContain('Choose a state')
})

it('leaves scrolling to full-bleed children and allows independent padding and scroll overrides', () => {
  render(<PageContent bleed>Canvas</PageContent>)
  const content = host.firstElementChild!
  expect(content.className).toContain('flex-col')
  expect(content.className).toContain('overflow-hidden')
  expect(content.className).not.toContain('px-')
  expect(content.className).not.toContain('py-')
  render(<PageContent padded={false}>Results</PageContent>)
  expect(content.className).toContain('overflow-y-auto')
  expect(content.className).not.toContain('px-')
  render(<PageContent scrollable={false}>Preview</PageContent>)
  expect(content.className).toContain('overflow-hidden')
  expect(content.className).toContain('px-4')
})

it('shows human labels and round-trips the empty All option through the Base UI popup', async () => {
  const change = vi.fn()
  function Filter() {
    const [value, setValue] = useState('')
    return (
      <FilterSelect
        id="state"
        name="state"
        required
        label="State"
        value={value}
        onValueChange={(next) => {
          change(next)
          setValue(next)
        }}
        options={[
          { value: '', label: 'All states' },
          { value: 'active_id', label: <strong>Running</strong> },
          { value: 'paused', label: 'Paused', disabled: true },
        ]}
      />
    )
  }
  render(
    <form>
      <Filter />
    </form>
  )
  const form = host.querySelector('form')!
  expect(form.checkValidity()).toBe(false)
  const trigger = host.querySelector<HTMLButtonElement>('#state')!
  expect(trigger.getAttribute('aria-label')).toBe('State')
  expect(trigger.dataset.size).toBe('sm')
  expect(trigger.querySelector('[data-slot=select-value]')?.textContent).toBe('All states')
  async function choose(label: string) {
    await act(async () => trigger.click())
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const options = Array.from(document.querySelectorAll<HTMLElement>('[role=option]'))
    expect(options.find((item) => item.textContent === 'Paused')?.hasAttribute('data-disabled')).toBe(true)
    const option = options.find((item) => item.textContent === label)!
    await act(async () => option.click())
  }
  await choose('Running')
  expect(new FormData(form).getAll('state')).toEqual(['active_id'])
  expect(form.checkValidity()).toBe(true)
  expect(change).toHaveBeenLastCalledWith('active_id')
  expect(trigger.querySelector('[data-slot=select-value]')?.textContent).toBe('Running')
  await choose('All states')
  expect(new FormData(form).getAll('state')).toEqual([''])
  expect(form.checkValidity()).toBe(false)
  expect(change.mock.calls).toEqual([['active_id'], ['']])
  expect(trigger.querySelector('[data-slot=select-value]')?.textContent).toBe('All states')
})

it('uses the placeholder when the controlled filter value no longer matches an option', () => {
  render(
    <FilterSelect value="obsolete_id" options={[]} onValueChange={vi.fn()} placeholder="Choose a state" disabled />
  )
  const trigger = host.querySelector('button')!
  expect(trigger.disabled).toBe(true)
  expect(trigger.querySelector('[data-slot=select-value]')?.textContent).toBe('Choose a state')
})

it('only exposes a stat as a button when it has a click handler', () => {
  const click = vi.fn()
  render(<StatCard label="Images" value={0} sublabel="Unused" footer="Last hour" />)
  expect(host.querySelector('button')).toBeNull()
  expect(host.textContent).toBe('Images0UnusedLast hour')
  render(<StatCard label="Images" icon={Boxes} tone="primary" value={42} onClick={click} />)
  const button = host.querySelector('button')!
  expect(button.type).toBe('button')
  expect(button.textContent).toBe('Images42')
  act(() => button.click())
  expect(click).toHaveBeenCalledOnce()
})

it('provides entity navigation, status, metadata, actions and bottom tabs', () => {
  const back = vi.fn()
  render(
    <EntityHero
      backLabel="All stacks"
      onBack={back}
      icon={Boxes}
      title="Website"
      subtitle="compose.yaml"
      status="Healthy"
      meta={<span>3 services</span>}
      actions={<button>Deploy</button>}
      tabs={<nav>Overview</nav>}
    />
  )
  const hero = host.querySelector('header')!
  expect(hero.className).toContain('pb-0')
  expect(hero.querySelector('h1')?.textContent).toBe('Website')
  for (const text of ['compose.yaml', 'Healthy', '3 services', 'Deploy']) expect(hero.textContent).toContain(text)
  expect(hero.lastElementChild?.textContent).toBe('Overview')
  const button = hero.querySelector('button')!
  expect(button.getAttribute('aria-label')).toBe('All stacks')
  expect(button.textContent).toBe('')
  expect(button.parentElement?.contains(hero.querySelector('h1'))).toBe(true)
  act(() => button.click())
  expect(back).toHaveBeenCalledOnce()
  render(<EntityHero title="Website" onBack={back} />)
  expect(hero.className).toContain('pb-3.5')
  expect(hero.querySelector('button')?.getAttribute('aria-label')).toBe(i18n.t('ui.common.back'))
})

it('uses the selected tone for both a badge and its dot', () => {
  render(
    <ToneBadge tone="violet" dot>
      Agent
    </ToneBadge>
  )
  expect(host.textContent).toBe('Agent')
  expect(host.firstElementChild?.className).toContain('text-violet-700')
  expect(host.querySelector('.bg-violet-500')).not.toBeNull()
})

it('renders an empty state with an illustration, guidance and an action', () => {
  render(
    <EmptyState
      illustration="stacks"
      title="No stacks"
      description="Deploy a service"
      action={<button>Create</button>}
    />
  )
  expect(host.querySelector('[aria-hidden=true] svg')).not.toBeNull()
  expect(host.querySelector('h1')?.textContent).toBe('No stacks')
  expect(host.querySelector('p')?.textContent).toBe('Deploy a service')
  expect(host.querySelector('button')?.textContent).toBe('Create')
  render(<EmptyState compact illustration="stacks" title="No stacks" />)
  expect(host.querySelector('h2')?.textContent).toBe('No stacks')
  expect(host.querySelector('h1, p, button')).toBeNull()
})

it('only offers a table empty action after a successful empty result', () => {
  const create = vi.fn()
  const empty = {
    illustration: 'stacks' as const,
    title: 'No stacks',
    action: <button onClick={create}>Create</button>,
  }
  const props = { data: [], columns: [], empty }
  render(<DataTable {...props} loading />)
  expect(host.querySelector('[data-slot=loading-state] [role=status]')).not.toBeNull()
  expect(host.querySelector('h1, button')).toBeNull()
  render(<DataTable {...props} error={new Error('Unavailable')} />)
  expect(host.querySelector('[role=alert]')).not.toBeNull()
  expect(host.querySelector('h1, button')).toBeNull()
  render(<DataTable {...props} />)
  expect(host.querySelector('h1')?.textContent).toBe('No stacks')
  act(() => host.querySelector('button')!.click())
  expect(create).toHaveBeenCalledOnce()
})

it('keeps table row selection and the empty fallback intact', () => {
  const click = vi.fn()
  const row = { name: 'proxy' }
  const columns = [{ header: 'Name', accessorKey: 'name' }]
  render(<DataTable data={[row]} columns={columns} getRowId={(item) => item.name} onRowClick={click} />)
  expect(host.querySelector('th')?.textContent).toBe('Name')
  const cell = host.querySelector('td')!
  expect(cell.textContent).toBe('proxy')
  act(() => cell.click())
  expect(click).toHaveBeenCalledWith(row)
  render(<DataTable data={[]} columns={columns} empty={{ title: 'No matches' }} />)
  expect(host.textContent).toBe('No matches')
})

it('keeps the last disclosure state when an in-flight close is reversed', () => {
  render(
    <Details>
      <summary>Output</summary>
      <pre>Log</pre>
    </Details>
  )
  const details = host.querySelector('details')!
  const summary = details.querySelector('summary')!
  const animations: { cancel: ReturnType<typeof vi.fn>; onfinish?: () => void }[] = []
  details.animate = () => {
    const animation = { cancel: vi.fn() }
    animations.push(animation)
    return animation as unknown as Animation
  }
  act(() => summary.click())
  animations[0].onfinish!()
  expect(details.open).toBe(true)
  act(() => summary.click())
  expect(details.open).toBe(true)
  act(() => summary.click())
  expect(animations[1].cancel).toHaveBeenCalledOnce()
  animations[2].onfinish!()
  animations[1].onfinish!()
  expect(details.open).toBe(true)
  act(() => summary.click())
  animations[3].onfinish!()
  expect(details.open).toBe(false)
})

it('uses native disclosure behavior immediately when reduced motion is enabled', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
  render(
    <Details>
      <summary>Output</summary>
      <pre>Log</pre>
    </Details>
  )
  const details = host.querySelector('details')!
  const summary = details.querySelector('summary')!
  details.animate = vi.fn()
  act(() => summary.click())
  expect(details.open).toBe(true)
  act(() => summary.click())
  expect(details.open).toBe(false)
  expect(details.animate).not.toHaveBeenCalled()
})
