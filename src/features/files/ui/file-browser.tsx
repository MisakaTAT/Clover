import { DialogPresence } from '@/shared/components/dialog-presence'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { useRequestLeave } from '@/shared/hooks/use-request-leave'
import { UnsavedChanges } from '@/shared/components/app-router'
import { Table, TableHead, TableHeader, TableBody, TableCell, TableRow } from '@/shared/components/table'
import { qk } from '@/shared/api/query-keys'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useAppSettings } from '@/app/settings-store'
import { formatHotkeyLabel, matchHotkey } from '@/shared/lib/hotkeys'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpDown,
  ChevronRight,
  Download,
  ExternalLink,
  File,
  FileQuestion,
  Folder,
  FolderPlus,
  Link2,
  LoaderCircle,
  Maximize2,
  Minimize2,
  RefreshCw,
  Save,
  Pencil,
  X,
  ArrowUp,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  commands,
  type FileEntry,
  type FileReadResult,
  type FileTargetIdentity,
  type FileWriteInput,
  type FileTarget,
} from '@/types/app-bindings'
import { LoadingState, ConfirmDialog, EmptyState } from '@/shared/components'
import { CodeViewer } from '@/shared/components/code-viewer'
import { toast } from '@/shared/components/toast'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { formatBytes, MISSING_VALUE } from '@/shared/lib/format'
import { SearchInput } from '@/shared/components/search-input'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Input } from '@/shared/ui/input'
import {
  breadcrumbs,
  fileLanguage,
  validName,
  visibleEntries,
  type FileSort,
  type FileSortKey,
} from '@/features/files/lib/files'
import { useTransfers, useFileTransfer } from '@/features/files/api/use-transfers'
import { useExternalEditor } from '@/features/files/api/use-external-editor'
import { VolumeTransferScope, VolumeTransfers } from '@/features/files/ui/volume-transfers'

type Props = {
  active?: boolean
  envId: string
  target: FileTarget
  onDirtyChange?: (dirty: boolean) => void
}
type OpenFile = { entry: FileEntry; result: FileReadResult }
const icons = { directory: Folder, file: File, symlink: Link2, other: FileQuestion }
const SPLIT_STORAGE_KEY = 'clover.files.split'
const DEFAULT_SPLIT = 40
const MIN_SPLIT = 22
const MAX_SPLIT = 72
const FILE_ROW_HEIGHT = 36

function clampSplit(value: number) {
  return Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, Math.round(value * 10) / 10))
}

function readStoredSplit() {
  try {
    const raw = Number(window.localStorage.getItem(SPLIT_STORAGE_KEY))
    return Number.isFinite(raw) && raw >= MIN_SPLIT && raw <= MAX_SPLIT ? raw : DEFAULT_SPLIT
  } catch {
    return DEFAULT_SPLIT
  }
}

function writeStoredSplit(value: number) {
  try {
    window.localStorage.setItem(SPLIT_STORAGE_KEY, String(value))
  } catch {
    // Ignore storage errors
  }
}

function SortableHeader({
  label,
  sortKey,
  sort,
  onToggle,
}: {
  label: string
  sortKey: FileSortKey
  sort: FileSort
  onToggle: (key: FileSortKey) => void
}) {
  const active = sort.key === sortKey
  const Icon = !active ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown
  return (
    <button
      type="button"
      onClick={() => onToggle(sortKey)}
      className="-ml-1 inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span>{label}</span>
      <Icon className={active ? 'size-3 shrink-0 text-primary' : 'size-3 shrink-0 opacity-40'} aria-hidden />
    </button>
  )
}

function scrollToCurrentFolder(el: HTMLElement | null) {
  if (el) el.scrollLeft = el.scrollWidth
}

function FilePath({
  dir,
  input,
  setInput,
  navigate,
}: {
  dir: string
  input: string | null
  setInput: (value: string | null) => void
  navigate: (path: string) => void
}) {
  const { t } = useTranslation()
  const parts = breadcrumbs(dir)
  return (
    <div className="flex min-w-40 flex-1 items-center gap-1 @max-2xl:basis-full">
      <Button
        size="icon-sm"
        variant="ghost"
        disabled={dir === '/'}
        title={t('ui.workbench.parentDirectory')}
        aria-label={t('ui.workbench.parentDirectory')}
        onClick={() => navigate(parts[parts.length - 2].path)}
      >
        <ArrowUp />
      </Button>
      {input !== null ? (
        <form
          className="flex min-w-0 flex-1 items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            navigate(input)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setInput(null)
          }}
        >
          <Input
            autoFocus
            aria-label={t('ui.files.path')}
            placeholder="/"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="h-7 font-mono text-xs"
          />
          <Button type="submit" variant="ghost" size="icon-sm" title={t('ui.files.go')} aria-label={t('ui.files.go')}>
            <ArrowRight />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t('ui.common.cancel')}
            aria-label={t('ui.common.cancel')}
            onClick={() => setInput(null)}
          >
            <X />
          </Button>
        </form>
      ) : (
        <>
          <nav
            aria-label={t('ui.files.path')}
            className="flex min-w-0 items-center gap-1 overflow-x-auto font-mono text-xs"
            key={dir}
            ref={scrollToCurrentFolder}
          >
            {parts.map(({ name, path }, i) => (
              <span key={path} className="flex shrink-0 items-center gap-1">
                {i > 0 && <ChevronRight className="size-3 text-muted-foreground" />}
                <button
                  className="rounded px-1.5 py-1 hover:bg-muted aria-current:font-semibold aria-current:text-primary"
                  aria-current={path === dir ? 'page' : undefined}
                  onClick={() => navigate(path)}
                >
                  {name}
                </button>
              </span>
            ))}
          </nav>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('ui.workbench.editPath')}
            aria-label={t('ui.workbench.editPath')}
            onClick={() => setInput(dir)}
          >
            <Pencil />
          </Button>
        </>
      )}
    </div>
  )
}

function FileEditor({ file, busy, onChange }: { file: OpenFile; busy: boolean; onChange: (value: string) => void }) {
  const [value, setValue] = useState(file.result.content)
  return (
    <CodeViewer
      value={value}
      language={fileLanguage(file.entry.name)}
      options={{
        readOnly: busy,
      }}
      onChange={(value) => {
        if (value === undefined || busy) return
        setValue(value)
        onChange(value)
      }}
    />
  )
}

export function FileBrowser({ active = true, envId, target, onDirtyChange }: Props) {
  const { t } = useTranslation()
  const { settings } = useAppSettings()
  const saveHotkey = settings.hotkeys.saveFile
  const [dir, setDir] = useState('/')
  const [input, setInput] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const deferredFilter = useDeferredValue(filter)
  const [sort, setSort] = useState<FileSort>({ key: 'name', direction: 'asc' })
  const [expanded, setExpanded] = useState(false)
  const [split, setSplit] = useState(readStoredSplit)
  const [resizing, setResizing] = useState(false)
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const listContainerRef = useRef<HTMLDivElement>(null)
  const transfers = useTransfers(envId, target.kind)
  const transfer = useFileTransfer(envId, target.kind)
  const pending = transfers.get(target.id)
  const transferring = pending === 'upload' || pending === 'download'
  const [folder, setFolder] = useState<string | null>(null)
  const [remove, setRemove] = useState<{ path: string; identity: FileTargetIdentity } | null>(null)
  const [open, setOpen] = useState<OpenFile | null>(null)
  const requestLeave = useRequestLeave()
  const draft = useRef('')
  const [dirty, setDirty] = useState(false)
  const queryKey = qk.files(envId, target.kind, target.id, dir)
  const list = useQuery({
    enabled: active,
    queryKey,
    queryFn: () => commands.listFiles(envId, target, dir),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const entries = useMemo(
    () => visibleEntries(list.data?.entries ?? [], deferredFilter, sort),
    [list.data, deferredFilter, sort]
  )
  const virtualEnabled = entries.length > 50
  const getEntryKey = useCallback((index: number) => entries[index].path, [entries])
  const rowVirtualizer = useVirtualizer({
    enabled: virtualEnabled,
    count: entries.length,
    getScrollElement: () => listContainerRef.current,
    getItemKey: getEntryKey,
    estimateSize: () => FILE_ROW_HEIGHT,
    initialRect: { width: 0, height: 600 },
    overscan: 12,
  })
  const virtualItems = virtualEnabled ? rowVirtualizer.getVirtualItems() : []
  const firstItem = virtualItems[0]
  const lastItem = virtualItems[virtualItems.length - 1]
  const start = virtualEnabled ? (firstItem?.index ?? 0) : 0
  const end = virtualEnabled ? (lastItem ? lastItem.index + 1 : 0) : entries.length
  const beforeHeight = virtualEnabled ? (firstItem?.start ?? 0) : 0
  const afterHeight = virtualEnabled && lastItem ? Math.max(0, rowVirtualizer.getTotalSize() - lastItem.end) : 0
  useLayoutEffect(() => {
    if (virtualEnabled && !expanded && !list.isPending) rowVirtualizer.measure()
  }, [virtualEnabled, expanded, list.isPending, rowVirtualizer])
  useEffect(() => {
    if (listContainerRef.current) listContainerRef.current.scrollTop = 0
  }, [dir])
  const toggleSort = useCallback((key: FileSortKey) => {
    setSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: key === 'name' ? 'asc' : 'desc' }
    )
  }, [])
  const dragSplitRef = useRef<number | undefined>(undefined)
  const computeSplitFromClientX = useCallback((clientX: number) => {
    const container = splitContainerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0) return
    const next = clampSplit(((clientX - rect.left) / rect.width) * 100)
    dragSplitRef.current = next
    container.style.setProperty('--files-split', `${next}%`)
    return next
  }, [])
  const handleResizePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    setResizing(true)
    e.currentTarget.setPointerCapture(e.pointerId)
    computeSplitFromClientX(e.clientX)
  }
  const handleResizePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizing) return
    computeSplitFromClientX(e.clientX)
  }
  const handleResizePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizing) return
    const next = computeSplitFromClientX(e.clientX) ?? dragSplitRef.current
    dragSplitRef.current = undefined
    if (next !== undefined) {
      setSplit(next)
      writeStoredSplit(next)
    }
    setResizing(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const editable =
    open && !open.result.is_binary && open.result.version
      ? { path: open.result.path, content: open.result.content, version: open.result.version }
      : null
  function updateDirty(next: boolean) {
    if (next === dirty) return
    setDirty(next)
    onDirtyChange?.(next)
  }
  function change(file: OpenFile | null) {
    setOpen(file)
    if (!file) setExpanded(false)
    draft.current = file?.result.content ?? ''
    updateDirty(false)
  }
  function navigate(path: string) {
    const parts = breadcrumbs(path)
    if (parts.slice(1).some((part) => !validName(part.name))) {
      toast.error(t('backend.errors.files.path.message'))
      return
    }
    const normalized = parts[parts.length - 1].path
    setFilter('')
    setInput(null)
    setDir(normalized)
    if (normalized === dir) void list.refetch()
  }
  const read = useInvalidatingMutation({
    mutationFn: (entry: FileEntry) => commands.readFile(envId, target, entry.path),
    gcTime: 0,
    onSuccess: (result, entry) => change({ entry, result }),
  })
  const write = useInvalidatingMutation({
    mutationFn: ({ input }: { file: OpenFile; input: FileWriteInput }) => commands.writeFile(envId, target, input),
    gcTime: 0,
    invalidate: [queryKey],
    onSuccess: (version, { file, input: { content } }) => {
      change({ ...file, result: { ...file.result, content, version } })
      toast.success(t('ui.files.saved'))
    },
  })
  const mkdir = useInvalidatingMutation({
    mutationFn: ({ name, identity }: { name: string; identity: FileTargetIdentity }) =>
      commands.mkdir(envId, target, (dir === '/' ? '' : dir) + '/' + name, identity),
    invalidate: [queryKey],
    onSuccess: () => setFolder(null),
  })
  const deletePath = useInvalidatingMutation({
    mutationFn: ({ path, identity }: NonNullable<typeof remove>) => commands.deletePath(envId, target, path, identity),
    invalidate: [queryKey],
    onSuccess: (_, { path }) => {
      if (open && (open.entry.path === path || open.entry.path.startsWith(path + '/'))) change(null)
    },
  })
  const external = useExternalEditor(envId, target, open?.entry.path, ({ content, version }) => {
    if (open) change({ ...open, result: { ...open.result, content, version } })
  })
  const working =
    read.isPending || write.isPending || mkdir.isPending || deletePath.isPending || transferring || external.busy
  const busy = working || pending !== undefined
  function choose(entry: FileEntry) {
    if (busy) return
    if (entry.kind === 'directory') navigate(entry.path)
    else if (open?.entry.path !== entry.path) requestLeave(() => read.mutate(entry))
  }
  function save(leave?: () => void) {
    if (!open || !editable || !dirty || busy) return
    write.mutate({ file: open, input: { ...editable, content: draft.current } }, { onSuccess: () => leave?.() })
  }
  function download(entry: FileEntry) {
    if (busy) return
    const filename = entry.name + (entry.kind === 'directory' ? '.tar' : '')
    transfer.mutate({ name: target.id, kind: 'download', path: entry.path, filename })
  }
  function upload() {
    if (busy || !list.data) return
    transfer.mutate(
      { name: target.id, kind: 'upload', path: dir, identity: list.data.identity },
      {
        onSuccess: (kind) => {
          if (kind === 'upload') change(null)
        },
      }
    )
  }
  return (
    <section
      className="@container flex h-full min-h-0 min-w-0 flex-col text-sm"
      aria-busy={busy || list.isFetching}
      onKeyDownCapture={(e) => {
        if (active && matchHotkey(e.nativeEvent, saveHotkey)) {
          e.preventDefault()
          e.stopPropagation()
          save()
        }
      }}
    >
      <div hidden={expanded} className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2">
        <FilePath dir={dir} input={input} setInput={setInput} navigate={navigate} />
        <SearchInput
          className="w-40 @max-2xl:flex-1"
          size="sm"
          inputClassName="text-xs"
          placeholder={t('ui.files.filter')}
          value={filter}
          onChange={setFilter}
        />
        <Button size="sm" variant="outline" disabled={busy || !list.data} onClick={() => setFolder('')}>
          <FolderPlus />
          {t('ui.files.mkdir')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy || dirty || external.active || !list.data} onClick={upload}>
          <Upload />
          {t('ui.files.upload')}
        </Button>
        {target.kind === 'volume' && (
          <VolumeTransferScope
            identity={list.data?.identity}
            busy={transfers}
            envId={envId}
            onRestored={() => {
              change(null)
              setFilter('')
              setInput(null)
              setDir('/')
            }}
          >
            <VolumeTransfers name={target.id} disabled={busy || dirty || external.active} />
          </VolumeTransferScope>
        )}
        <Button size="sm" variant="outline" disabled={list.isFetching} onClick={() => void list.refetch()}>
          <RefreshCw className={list.isFetching ? 'animate-spin' : undefined} />
          {t('ui.common.refresh')}
        </Button>
        {working && (
          <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {transferring && t('ui.workbench.transferring')}
          </span>
        )}
      </div>
      <div
        ref={splitContainerRef}
        style={open && !expanded ? ({ '--files-split': `${split}%` } as CSSProperties) : undefined}
        className={
          open && !expanded
            ? 'grid min-h-0 flex-1 grid-rows-2 @2xl:grid-cols-[minmax(180px,var(--files-split))_6px_minmax(240px,1fr)] @2xl:grid-rows-1'
            : 'flex min-h-0 flex-1'
        }
      >
        <div hidden={expanded} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <Table
            aria-label={t('ui.workbench.files')}
            containerRef={listContainerRef}
            containerClassName={
              'min-h-0 overflow-auto [overflow-anchor:none]' + (!list.isPending && entries.length > 0 ? ' flex-1' : '')
            }
            hidden={list.isPending}
            className="border-separate border-spacing-0 text-xs [&_tbody_tr_td]:border-b [&_tbody_tr_td]:border-border/60 [&_tbody_tr:last-child_td]:border-b-0 [&_thead_th]:border-b [&_thead_th]:border-border"
          >
            <TableHeader className="sticky top-0 z-10 bg-surface-subtle">
              <TableRow>
                <TableHead
                  className="min-w-24"
                  aria-sort={sort.key === 'name' ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <SortableHeader label={t('ui.common.name')} sortKey="name" sort={sort} onToggle={toggleSort} />
                </TableHead>
                <TableHead
                  className="w-20"
                  aria-sort={sort.key === 'size' ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <SortableHeader label={t('ui.files.size')} sortKey="size" sort={sort} onToggle={toggleSort} />
                </TableHead>
                <TableHead
                  className="w-36 @max-xl:hidden"
                  aria-sort={sort.key === 'modified' ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <SortableHeader label={t('ui.files.modified')} sortKey="modified" sort={sort} onToggle={toggleSort} />
                </TableHead>
                <TableHead className="w-14 @max-md:hidden">{t('ui.files.mode')}</TableHead>
                <TableHead pinned className="z-20 w-16">
                  {t('ui.common.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="bg-background">
              {beforeHeight > 0 && (
                <tr aria-hidden>
                  <td colSpan={5} style={{ height: beforeHeight, padding: 0, border: 0 }} />
                </tr>
              )}
              {entries.slice(start, end).map((entry, idx) => {
                const Icon = icons[entry.kind]
                const folder = entry.kind === 'directory'
                const special = !folder && entry.kind !== 'file'
                return (
                  <TableRow
                    key={entry.path}
                    ref={virtualEnabled ? rowVirtualizer.measureElement : undefined}
                    data-index={start + idx}
                    aria-selected={entry.path === open?.entry.path}
                    style={{ height: FILE_ROW_HEIGHT }}
                    className="group border-0 aria-selected:bg-[color-mix(in_oklab,var(--primary)_10%,var(--background))] [&>td]:py-0"
                  >
                    <TableCell className="max-w-0">
                      <button
                        title={entry.link_target ?? entry.path}
                        disabled={busy || special}
                        className="flex max-w-full items-center gap-2 py-1 text-left enabled:cursor-pointer"
                        onClick={() => choose(entry)}
                      >
                        <Icon
                          className={folder ? 'size-4 shrink-0 text-primary' : 'size-4 shrink-0 text-muted-foreground'}
                        />
                        <span className="truncate">
                          {entry.name}
                          {entry.link_target && (
                            <span className="text-muted-foreground">
                              {' → '}
                              <span className="font-mono text-xs">{entry.link_target}</span>
                            </span>
                          )}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="tabular-nums">{folder ? MISSING_VALUE : formatBytes(entry.size)}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums @max-xl:hidden">
                      {entry.modified_at ? formatDateTimeString(entry.modified_at) : MISSING_VALUE}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground @max-md:hidden">{entry.mode}</TableCell>
                    <TableCell pinned>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        disabled={busy || special}
                        title={t('ui.files.download')}
                        aria-label={t('ui.files.download') + ' ' + entry.name}
                        onClick={() => download(entry)}
                      >
                        <Download />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        title={t('ui.common.delete')}
                        aria-label={t('ui.common.delete') + ' ' + entry.name}
                        disabled={busy || dirty || external.active}
                        onClick={() => list.data && setRemove({ path: entry.path, identity: list.data.identity })}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
              {afterHeight > 0 && (
                <tr aria-hidden>
                  <td colSpan={5} style={{ height: afterHeight, padding: 0, border: 0 }} />
                </tr>
              )}
            </TableBody>
          </Table>
          {list.error ? (
            <p role="alert" className="p-4 text-center text-xs text-destructive">
              {getErrorMessage(list.error)}
            </p>
          ) : list.isPending ? (
            <LoadingState />
          ) : (
            !entries.length && (
              <EmptyState
                compact
                illustration={filter ? 'search' : 'folder'}
                title={t(filter ? 'ui.common.noMatch' : 'ui.files.empty')}
              />
            )
          )}
        </div>
        {open && !expanded && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t('ui.workbench.files')}
            aria-valuemin={MIN_SPLIT}
            aria-valuemax={MAX_SPLIT}
            aria-valuenow={Math.round(split)}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            onDoubleClick={() => {
              setSplit(DEFAULT_SPLIT)
              writeStoredSplit(DEFAULT_SPLIT)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault()
                const next = clampSplit(split + (e.key === 'ArrowLeft' ? -2 : 2))
                setSplit(next)
                writeStoredSplit(next)
              } else if (e.key === 'Home') {
                e.preventDefault()
                setSplit(MIN_SPLIT)
                writeStoredSplit(MIN_SPLIT)
              } else if (e.key === 'End') {
                e.preventDefault()
                setSplit(MAX_SPLIT)
                writeStoredSplit(MAX_SPLIT)
              }
            }}
            className={
              'group hidden cursor-col-resize items-center justify-center focus-visible:outline-2 focus-visible:outline-ring @2xl:flex ' +
              (resizing ? 'bg-primary/20' : 'hover:bg-primary/15')
            }
          >
            <span
              aria-hidden
              className={
                'h-full w-px transition-colors ' + (resizing ? 'bg-primary' : 'bg-border group-hover:bg-primary/70')
              }
            />
          </div>
        )}
        {open && (
          <div
            key={open.entry.path}
            className={
              'flex min-h-0 min-w-0 flex-1 flex-col motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in-0 motion-safe:slide-in-from-right-1 ' +
              (expanded ? '' : 'border-t @2xl:border-t-0')
            }
          >
            <header className="flex h-9 shrink-0 items-center gap-2 border-b bg-surface-subtle px-4">
              <span title={open.entry.path} className="flex-1 truncate font-mono text-xs select-text">
                {open.entry.path}
              </span>
              {dirty && <Badge variant="secondary">{t('ui.files.dirty')}</Badge>}
              {editable && !external.active && (
                <Button
                  size="sm"
                  onClick={() => void save()}
                  disabled={busy || !dirty}
                  title={saveHotkey ? formatHotkeyLabel(saveHotkey) : undefined}
                >
                  <Save />
                  {t('ui.common.save')}
                </Button>
              )}
              {(editable || external.active) && (
                <ButtonGroup>
                  {editable && !external.active && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        disabled={busy || dirty}
                        render={
                          <Button
                            size="icon-sm"
                            variant="outline"
                            title={t('ui.files.openExternal')}
                            aria-label={t('ui.files.openExternal')}
                          />
                        }
                      >
                        <ExternalLink />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-auto min-w-40">
                        <DropdownMenuItem onClick={() => void external.start(editable, false)}>
                          {t('ui.files.systemEditor')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => void external.start(editable, true)}>
                          {t('ui.files.chooseEditor')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  {external.active && (
                    <Button
                      variant="outline"
                      size="icon-sm"
                      title={t('ui.files.editInline')}
                      aria-label={t('ui.files.editInline')}
                      disabled={busy}
                      onClick={() => void external.finish()}
                    >
                      <Pencil />
                    </Button>
                  )}
                  {editable && (
                    <Button
                      variant="outline"
                      size="icon-sm"
                      title={t(expanded ? 'ui.files.showList' : 'ui.files.expandEditor')}
                      aria-label={t(expanded ? 'ui.files.showList' : 'ui.files.expandEditor')}
                      onClick={() => setExpanded((value) => !value)}
                    >
                      {expanded ? <Minimize2 /> : <Maximize2 />}
                    </Button>
                  )}
                </ButtonGroup>
              )}
              {(editable || external.active) && <span aria-hidden className="h-4 w-px shrink-0 bg-border" />}
              <Button
                variant="ghost"
                size="icon-sm"
                title={t('ui.common.close')}
                aria-label={t('ui.common.close')}
                disabled={busy}
                onClick={() => requestLeave(() => change(null))}
              >
                <X />
              </Button>
            </header>
            {editable ? (
              <div className="min-h-0 flex-1">
                {external.active ? (
                  <CodeViewer
                    language={fileLanguage(open.entry.name)}
                    value={open.result.content}
                    options={{ readOnly: true }}
                  />
                ) : (
                  <FileEditor
                    key={open.entry.path}
                    file={open}
                    busy={busy}
                    onChange={(value) => {
                      draft.current = value
                      updateDirty(value !== open.result.content)
                    }}
                  />
                )}
              </div>
            ) : (
              <div className="m-auto flex max-w-full flex-col items-center gap-3 overflow-auto p-4 text-center">
                <FileQuestion className="size-8 text-muted-foreground" />
                <strong>{t('ui.files.binary')}</strong>
                <div className="flex flex-wrap items-baseline justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="break-all text-foreground">{open.entry.name}</span>
                  <span className="whitespace-nowrap tabular-nums">{formatBytes(open.result.size)}</span>
                  <code>{open.entry.mode}</code>
                </div>
                <Button disabled={busy} onClick={() => download(open.entry)}>
                  <Download />
                  {t('ui.files.download')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      <DialogPresence>
        {folder !== null && (
          <StandardDialog
            open
            title={t('ui.files.mkdir')}
            icon={FolderPlus}
            disableClose={mkdir.isPending}
            onOpenChange={() => setFolder(null)}
          >
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (busy || !list.data || !validName(folder)) return
                mkdir.mutate({ name: folder, identity: list.data.identity })
              }}
            >
              <Input
                aria-label={t('ui.common.name')}
                placeholder={t('ui.common.name')}
                value={folder}
                disabled={mkdir.isPending}
                onChange={(e) => setFolder(e.target.value)}
              />
              {folder && !validName(folder) && (
                <p className="text-destructive">{t('backend.errors.files.path.message')}</p>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={busy || !validName(folder)}>
                  {t('ui.common.create')}
                </Button>
              </div>
            </form>
          </StandardDialog>
        )}
      </DialogPresence>
      {dirty && <UnsavedChanges busy={busy} onSave={save} />}
      {external.active && (
        <UnsavedChanges busy={external.busy} onSave={external.finish} autoSaveOnLeave={!external.failed} />
      )}
      <DialogPresence>
        {remove && (
          <ConfirmDialog
            open
            onOpenChange={(value) => {
              if (!value) setRemove(null)
            }}
            title={t('ui.common.delete')}
            description={t('ui.files.deleteConfirm', { path: remove.path })}
            destructive
            confirmText={t('ui.common.delete')}
            onConfirm={() => {
              if (busy) return
              deletePath.mutate(remove)
            }}
          />
        )}
      </DialogPresence>
    </section>
  )
}
