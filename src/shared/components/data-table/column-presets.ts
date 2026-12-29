import type { RowData, TableFeatures, CellData } from '@tanstack/react-table'

declare module '@tanstack/react-table' {
  // eslint-disable-next-line unused-imports/no-unused-vars
  interface ColumnMeta<TFeatures extends TableFeatures, TData extends RowData, TValue extends CellData = CellData> {
    layout: 'fixed' | 'compact' | 'flex' | 'content'
    grow?: number
  }
}

const compactWidths = {
  status: 108,
  cpu: 88,
  memory: 148,
  io: 120,
  restarts: 104,
  source: 120,
  services: 96,
  resourceCount: 88,
  created: 100,
  datetime: 156,
  clock: 100,
  driver: 92,
  scope: 84,
  id: 112,
  size: 88,
  version: 124,
  severity: 108,
  cve: 148,
  findings: 176,
  updates: 132,
  count: 120,
  labels: 72,
  eventType: 120,
  eventAction: 128,
}

export function fixed(size: number) {
  return { size, enableResizing: false, enableHiding: false, meta: { layout: 'fixed' as const } }
}

export function actions(buttons: number) {
  // Leave room for a translated heading even when the row only has a menu.
  return fixed(Math.max(72, 20 + buttons * 28))
}

export function compact(preset: keyof typeof compactWidths) {
  const size = compactWidths[preset]
  return { size, minSize: Math.min(size, 80), meta: { layout: 'compact' as const } }
}

export function flex(minSize: number, grow = 1, maxSize = 960) {
  return { minSize, maxSize, meta: { layout: 'flex' as const, grow } }
}

export function content(minSize: number) {
  return { minSize, meta: { layout: 'content' as const } }
}
