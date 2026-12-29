import { describe, expect, it } from 'vitest'
import { compact, fixed, flex } from '@/shared/components/data-table/column-presets'
import { distributeWidths } from '@/shared/components/data-table/column-sizing'
import { resolvePreferences, tablePreferences } from '@/shared/components/data-table/preferences'

describe('table column layout', () => {
  const tracks = [
    { id: 'select', width: 44, grow: 0, max: 44 },
    { id: 'name', width: 160, grow: 2, max: 200 },
    { id: 'image', width: 144, grow: 3, max: 400 },
    { id: 'manual', width: 200, grow: 0, max: 300 },
  ]

  it('keeps fixed and manually sized columns stable and distributes the surplus by weight', () => {
    expect(distributeWidths(tracks, 598)).toEqual({
      widths: { select: 44, name: 180, image: 174, manual: 200 },
      unused: 0,
    })
  })

  it('redistributes the surplus when a column hits its cap and leaves space after all caps', () => {
    expect(distributeWidths(tracks, 698).widths).toMatchObject({ name: 200, image: 254 })
    expect(distributeWidths(tracks, 1000)).toEqual({
      widths: { select: 44, name: 200, image: 400, manual: 200 },
      unused: 156,
    })
  })

  it('preserves minimum widths when the viewport is too narrow', () => {
    expect(distributeWidths(tracks, 300)).toEqual({
      widths: { select: 44, name: 160, image: 144, manual: 200 },
      unused: 0,
    })
  })
})

describe('saved table preferences', () => {
  const columns = [
    { id: 'select', ...fixed(44) },
    { accessorKey: 'name', ...flex(160, 2, 320), enableHiding: false },
    { accessorKey: 'image', ...flex(144, 3) },
    { id: 'cpu', ...compact('cpu') },
  ]

  it('rejects malformed fields without dropping valid settings', () => {
    expect(tablePreferences.parse(null)).toEqual({})
    expect(
      tablePreferences.parse({
        containers: { visibility: { cpu: true }, widths: { name: -1 }, sorting: [{ id: 'name', desc: 'no' }] },
        images: { widths: { image: 188 } },
      })
    ).toEqual({
      containers: { visibility: { cpu: true }, widths: {}, sorting: [] },
      images: { visibility: {}, widths: { image: 188 }, sorting: [] },
    })
  })

  it('protects required columns, applies defaults and clamps saved widths', () => {
    expect(
      resolvePreferences(
        columns,
        {
          visibility: { select: false, name: false, missing: true },
          widths: { select: 120, name: 400, image: 1, missing: 200 },
          sorting: [{ id: 'name', desc: true }],
        },
        { cpu: false }
      )
    ).toEqual({
      visibility: { select: true, name: true, image: true, cpu: false },
      widths: { name: 320, image: 144 },
      sorting: [{ id: 'name', desc: true }],
    })
  })

  it('restores hidden columns in order, removes stale IDs and includes new columns', () => {
    const saved = tablePreferences.parse({
      containers: { order: ['select', 'name', 'cpu', 'removed', 'cpu'], visibility: { cpu: false } },
    })
    const view = resolvePreferences(columns, saved.containers)
    expect(view.order).toEqual(['select', 'name', 'cpu', 'image'])
    expect(view.visibility.cpu).toBe(false)
  })

  it.each(['image', 'cpu', 'missing'])('drops sorting for hidden, display-only or removed columns (%s)', (id) => {
    expect(
      resolvePreferences(columns, {
        visibility: { image: false },
        widths: {},
        sorting: [{ id, desc: true }],
      }).sorting
    ).toEqual([])
  })
})
