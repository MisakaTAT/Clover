import { act, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Boxes } from 'lucide-react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { Details } from '@/shared/components/expandable'
import { ColumnSettings, fixed, flex, TableText } from '@/shared/components/data-table'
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
  const props = { label: 'Stacks', getRowId: (item: { name: string }) => item.name, data: [], columns: [], empty }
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
  render(
    <DataTable label="Containers" data={[row]} columns={columns} getRowId={(item) => item.name} onRowClick={click} />
  )
  expect(host.querySelector('th')?.textContent).toBe('Name')
  const cell = host.querySelector('td')!
  expect(cell.textContent).toBe('proxy')
  act(() => cell.click())
  expect(click).toHaveBeenCalledWith(row)
  render(
    <DataTable
      label="Containers"
      getRowId={(item: typeof row) => item.name}
      data={[]}
      columns={columns}
      empty={{ title: 'No matches' }}
    />
  )
  expect(host.textContent).toBe('No matches')
})

it('sorts only value columns and keeps the same actions mounted through sorting and refresh failures', () => {
  const items = [
    { id: 'z', count: 12 },
    { id: 'a', count: 2 },
  ]
  const onRowClick = vi.fn()
  const props = {
    label: 'Images',
    data: items,
    getRowId: (row: (typeof items)[number]) => row.id,
    columns: [
      { accessorKey: 'count', header: 'Used by', minSize: 120 },
      { id: 'actions', header: 'Actions', size: 80, cell: () => <button>Open</button> },
    ],
    pinning: { end: ['actions'] },
    onRowClick,
  }
  render(<DataTable {...props} />)
  const order = () => [...host.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-row-id'))
  const sort = host.querySelector('thead button') as HTMLButtonElement
  const action = host.querySelector('tbody button') as HTMLButtonElement
  expect(host.querySelectorAll('thead button')).toHaveLength(1)
  expect(host.querySelector('table')?.getAttribute('aria-label')).toBe('Images')
  expect(host.querySelector('table')?.style.minWidth).toBe('200px')
  expect(host.querySelector('th:last-child')?.classList.contains('right-0')).toBe(true)
  expect(action.closest('td')?.classList.contains('right-0')).toBe(true)
  act(() => action.click())
  expect(onRowClick).not.toHaveBeenCalled()
  act(() => sort.click())
  expect(order()).toEqual(['a', 'z'])
  expect(sort.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
  render(<DataTable {...props} error={new Error('Offline')} />)
  expect(host.querySelector('[role=alert]')).not.toBeNull()
  expect(host.querySelector('tbody tr:last-child button')).toBe(action)
  act(() => sort.click())
  expect(order()).toEqual(['z', 'a'])
  expect(sort.closest('th')?.getAttribute('aria-sort')).toBe('descending')
  act(() => sort.click())
  expect(sort.closest('th')?.hasAttribute('aria-sort')).toBe(false)
  expect(order()).toEqual(['z', 'a'])
})

it('uses end ellipsis on a single text run and exposes the complete value on hover', () => {
  const value = 'registry.example.com/monitoring/production/grafana:11.3.0'
  render(<TableText value={value} />)
  const text = host.querySelector('span')!
  expect(text.classList.contains('truncate')).toBe(true)
  expect(text.childNodes).toHaveLength(1)
  expect(text.textContent).toBe(value)
  expect(text.title).toBe(value)
})

it('lets full addresses widen a column while neighboring text remains constrained', () => {
  const address = '[2001:db8:85a3::8a2e:370:7334]:65535'
  render(
    <DataTable
      label="Containers"
      getRowId={(item) => item.name}
      data={[{ name: 'api', address }]}
      columns={[
        { accessorKey: 'name', minSize: 152 },
        { accessorKey: 'address', minSize: 120, meta: { layout: 'content' } },
      ]}
    />
  )
  const [name, endpoint] = host.querySelectorAll('td')
  expect(host.querySelector('table')?.classList.contains('table-fixed')).toBe(false)
  expect(name.classList.contains('truncate')).toBe(true)
  expect(name.style.minWidth).toBe('var(--col-width-0)')
  expect(host.querySelector('table')?.style.getPropertyValue('--col-width-0')).toBe('152px')
  expect(endpoint.classList.contains('truncate')).toBe(false)
  expect(endpoint.textContent).toBe(address)
})

it('recalculates table width and sticky offsets when metrics are toggled', () => {
  const view = { visibility: { cpu: false }, widths: {}, sorting: [], update: vi.fn(), reset: vi.fn() }
  const props = {
    label: 'Containers',
    data: [{ id: 'api' }],
    getRowId: (row: { id: string }) => row.id,
    columns: [
      { id: 'select', size: 44, header: 'Select' },
      { accessorKey: 'id', size: 162, header: 'Name' },
      { id: 'cpu', size: 88, header: 'CPU' },
      { id: 'ports', minSize: 152, header: 'Ports' },
    ],
    pinning: { start: ['select', 'id'] },
  }
  render(<DataTable {...props} view={view} />)
  const name = host.querySelector('tbody td:nth-child(2)')
  expect(host.querySelectorAll('col')).toHaveLength(3)
  expect(host.querySelector('table')?.style.minWidth).toBe('358px')
  render(<DataTable {...props} view={{ ...view, visibility: { cpu: true } }} />)
  expect(host.querySelectorAll('col')).toHaveLength(4)
  expect(host.querySelector('table')?.style.minWidth).toBe('446px')
  expect(host.querySelector('tbody td:nth-child(2)')).toBe(name)
  expect(host.querySelector<HTMLElement>('th:nth-child(2)')?.style.left).toBe('44px')
  expect(host.querySelector<HTMLElement>('td:nth-child(2)')?.style.left).toBe('var(--col-offset-1)')
  expect(host.querySelector('table')?.style.getPropertyValue('--col-offset-1')).toBe('44px')
})

it('reorders columns from the settings handles while keeping pinned columns and visibility intact', async () => {
  const columns = [
    { accessorKey: 'name', header: 'Name', enableHiding: false },
    { accessorKey: 'status', header: 'Status', enableHiding: false },
    { accessorKey: 'cpu', header: 'CPU' },
    { accessorKey: 'image', header: 'Image' },
  ]
  const update = vi.fn()
  function Results() {
    const [order, setOrder] = useState<string[]>()
    const controls = {
      columns,
      pinning: { start: ['name'] },
      view: {
        visibility: { name: true, status: true, image: true, cpu: false },
        widths: {},
        sorting: [],
        order,
        reset: () => setOrder(undefined),
        update: (patch: { order?: string[] }) => {
          update(patch)
          setOrder(patch.order)
        },
      },
    }
    return (
      <>
        <ColumnSettings {...controls} />
        <DataTable
          {...controls}
          label="Stacks"
          data={[{ name: 'web', status: 'up', cpu: 0, image: 'nginx' }]}
          getRowId={(row) => row.name}
        />
      </>
    )
  }
  render(<Results />)
  await act(async () => host.querySelector('button')!.click())
  const items = document.querySelectorAll<HTMLElement>('[data-movable]')
  expect([...items].map((item) => item.dataset.movable)).toEqual(['status', 'cpu', 'image'])
  items.forEach((item, index) => {
    vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 32, 232, 32))
  })
  const handle = items[0].querySelector('button')!
  handle.setPointerCapture = vi.fn()
  const pointer = (type: string, clientY: number) =>
    act(() => {
      handle.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientY }))
    })
  pointer('pointerdown', 16)
  pointer('pointermove', 85)
  expect(update).not.toHaveBeenCalled()
  pointer('pointerup', 85)
  expect(update).toHaveBeenCalledExactlyOnceWith({ order: ['name', 'cpu', 'image', 'status'] })
  expect([...host.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual(['Name', 'Image', 'Status'])
  expect([...host.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual(['web', 'nginx', 'up'])
})

it('resizes live without moving earlier columns and saves only the released width', () => {
  const update = vi.fn()
  const viewport = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600)
  function Results() {
    const [widths, setWidths] = useState<Record<string, number>>({})
    return (
      <DataTable
        label="Networks"
        data={[{ name: 'api', stack: 'demo' }]}
        getRowId={(item) => item.name}
        columns={[
          { accessorKey: 'name', ...flex(160) },
          { accessorKey: 'stack', ...flex(100) },
          { id: 'actions', ...fixed(80) },
        ]}
        view={{
          visibility: {},
          widths,
          sorting: [],
          reset: vi.fn(),
          update: (patch) => {
            update(patch)
            setWidths(patch.widths!)
          },
        }}
      />
    )
  }
  try {
    render(<Results />)
    const handle = host.querySelector<HTMLElement>('th[data-column=stack] [role=separator]')!
    const cols = host.querySelectorAll('col')
    const width = () => Number.parseFloat(cols[1].style.width)
    vi.spyOn(handle.closest('th')!, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width(), 36))
    handle.setPointerCapture = vi.fn()
    handle.releasePointerCapture = vi.fn()
    const pointer = (type: string, clientX: number) =>
      act(() => {
        handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX }))
      })
    expect(width()).toBe(230)
    pointer('pointerdown', 300)
    pointer('pointermove', 340)
    expect(width()).toBe(270)
    expect(cols[0].style.width).toBe('290px')
    expect(handle.getAttribute('aria-valuenow')).toBe('270')
    pointer('pointermove', 310)
    expect(width()).toBe(240)
    expect(update).not.toHaveBeenCalled()
    pointer('pointerup', 312)
    expect(width()).toBe(242)
    expect(cols[0].style.width).toBe('290px')
    expect(update).toHaveBeenCalledExactlyOnceWith({ widths: { stack: 242 } })
    for (const cancel of ['Escape', 'pointercancel', 'lostpointercapture']) {
      pointer('pointerdown', 300)
      pointer('pointermove', 100)
      expect(width()).toBe(100)
      if (cancel === 'Escape') {
        act(() => {
          handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        })
      } else pointer(cancel, 100)
      expect(width()).toBe(242)
      expect(update).toHaveBeenCalledTimes(1)
    }
  } finally {
    viewport.mockRestore()
  }
})

it('allows keyboard resizing only for adjustable columns and respects width limits', () => {
  const update = vi.fn()
  render(
    <DataTable
      label="Containers"
      data={[{ name: 'api' }]}
      getRowId={(item) => item.name}
      columns={[
        { accessorKey: 'name', header: 'Name', ...flex(160, 2, 200) },
        { id: 'actions', header: 'Actions', ...fixed(76) },
      ]}
      view={{ visibility: {}, widths: { name: 176 }, sorting: [], update, reset: vi.fn() }}
    />
  )
  const handles = host.querySelectorAll('[role=separator]')
  expect(handles).toHaveLength(1)
  expect(handles[0].getAttribute('aria-valuenow')).toBe('176')
  vi.spyOn(handles[0].closest('th')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 176, 36))
  const press = (key: string, shiftKey = false) =>
    act(() => {
      handles[0].dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }))
    })
  press('ArrowRight')
  expect(update).toHaveBeenLastCalledWith({ widths: { name: 184 } })
  press('ArrowRight', true)
  expect(update).toHaveBeenLastCalledWith({ widths: { name: 200 } })
  press('ArrowLeft', true)
  expect(update).toHaveBeenLastCalledWith({ widths: { name: 160 } })
})

it('sorts the full result before applying a display limit', () => {
  render(
    <DataTable
      label="Findings"
      data={[{ id: 'CVE-10' }, { id: 'CVE-11' }, { id: 'CVE-2' }]}
      getRowId={(item) => item.id}
      columns={[{ accessorKey: 'id', header: 'CVE' }]}
      rowLimit={2}
    />
  )
  act(() => host.querySelector<HTMLButtonElement>('thead button')!.click())
  expect([...host.querySelectorAll('tbody td')].map((cell) => cell.textContent)).toEqual(['CVE-2', 'CVE-10'])
})

it('measures variable rows and keeps the viewport bounded when filtered or sorted', () => {
  const viewportHeight = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500)
  const rowHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return Number(this.dataset.index) % 2 === 0 ? 80 : 40
  })
  const data = Array.from({ length: 500 }, (_, i) => ({ id: 'row-' + i }))
  const props = {
    label: 'Networks',
    getRowId: (row: { id: string }) => row.id,
    columns: [{ accessorKey: 'id', header: 'Name' }],
  }
  try {
    render(<DataTable {...props} data={data} />)
    const table = host.querySelector('table')!
    const viewport = host.querySelector<HTMLElement>('[data-table-viewport]')!
    Object.defineProperty(viewport, 'scrollHeight', { value: 30036 })
    expect(table.rows.length).toBeLessThan(30)
    const first = () => table.querySelector('[data-row-id]')?.getAttribute('data-row-id')
    expect(first()).toBe('row-0')
    const sort = table.querySelector<HTMLButtonElement>('thead button')!
    act(() => sort.click())
    act(() => sort.click())
    expect(first()).toBe('row-499')
    act(() => {
      viewport.scrollTop = 1200
      viewport.dispatchEvent(new Event('scroll'))
    })
    expect(first()).not.toBe('row-499')
    expect(table.querySelector('tbody tr[aria-hidden]')).not.toBeNull()
    render(<DataTable {...props} data={data.slice(0, 3)} />)
    expect(table.querySelectorAll('tbody tr')).toHaveLength(3)
    expect(first()).toBe('row-2')
  } finally {
    rowHeight.mockRestore()
    viewportHeight.mockRestore()
  }
})

it('windows long event lists and renders the last row on scroll', () => {
  const data = Array.from({ length: 500 }, (_, index) => ({ id: String(index) }))
  const props = { label: 'Events', columns: [{ accessorKey: 'id' }], getRowId: (row: { id: string }) => row.id }
  const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
  render(<DataTable {...props} data={data} rowHeight={44} />)
  height.mockRestore()
  const table = host.querySelector('table')!
  const viewport = table.parentElement!.parentElement!
  Object.defineProperties(viewport, { scrollHeight: { value: 22036 }, clientHeight: { value: 600 } })
  expect(table.getAttribute('aria-rowcount')).toBe('501')
  expect(table.rows.length).toBeLessThan(50)
  expect(table.querySelector('[data-row-id="0"]')).not.toBeNull()
  expect(table.querySelector('[data-row-id="499"]')).toBeNull()
  act(() => {
    viewport.scrollTop = 44 * 490
    viewport.dispatchEvent(new Event('scroll'))
  })
  expect(table.querySelector('[data-row-id="0"]')).toBeNull()
  expect(table.querySelector('[data-row-id="499"]')?.getAttribute('aria-rowindex')).toBe('501')
  render(<DataTable {...props} data={data.slice(0, 8)} rowHeight={44} />)
  expect(table.querySelectorAll('tbody tr')).toHaveLength(8)
})

it('renders standalone edge shadow overlays synced to viewport scroll and geometry', () => {
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-table-viewport')) return new DOMRect(10, 0, 306, 200)
    if (this.tagName === 'TABLE') return new DOMRect(10, 0, 600, 140)
    if (this.getAttribute('data-column') === 'name') return new DOMRect(10, 0, 180, 36)
    if (this.getAttribute('data-column') === 'actions') return new DOMRect(238, 0, 72, 36)
    return new DOMRect(0, 0, 0, 0)
  })
  const clientHeight = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200)
  const clientWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300)
  const scrollWidth = vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(600)
  try {
    render(
      <DataTable
        label="Services"
        data={[{ name: 'api', status: 'running' }]}
        getRowId={(row) => row.name}
        pinning={{ start: ['name'], end: ['actions'] }}
        columns={[
          { accessorKey: 'name', size: 180, header: 'Name' },
          { accessorKey: 'status', size: 348, header: 'Status' },
          { id: 'actions', size: 72, header: '' },
        ]}
      />
    )
    const viewport = host.querySelector<HTMLElement>('[data-table-viewport]')!
    const wrap = viewport.parentElement!
    expect(wrap.querySelector('[data-table-edge="start"]')).not.toBeNull()
    expect(wrap.querySelector('[data-table-edge="end"]')).not.toBeNull()
    expect(wrap.style.getPropertyValue('--table-start-edge')).toBe('180px')
    // Accounts for 6px vertical scrollbar between actions right edge (310) and viewport rect right (316).
    expect(wrap.style.getPropertyValue('--table-end-edge')).toBe('78px')
    expect(wrap.style.getPropertyValue('--table-edge-height')).toBe('140px')
    expect(viewport.hasAttribute('data-scroll-start')).toBe(false)
    expect(viewport.hasAttribute('data-scroll-end')).toBe(true)

    act(() => {
      viewport.scrollLeft = 80
      viewport.dispatchEvent(new Event('scroll'))
    })
    expect(viewport.hasAttribute('data-scroll-start')).toBe(true)
    expect(viewport.hasAttribute('data-scroll-end')).toBe(true)

    act(() => {
      viewport.scrollLeft = 0
      viewport.dispatchEvent(new Event('scroll'))
    })
    expect(viewport.hasAttribute('data-scroll-start')).toBe(false)
    expect(viewport.hasAttribute('data-scroll-end')).toBe(true)
  } finally {
    rect.mockRestore()
    clientHeight.mockRestore()
    clientWidth.mockRestore()
    scrollWidth.mockRestore()
  }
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
