import { DialogPresence } from '@/shared/components/dialog-presence'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { useRequestLeave } from '@/shared/hooks/use-request-leave'
import { UnsavedChanges } from '@/shared/components/app-router'
import { Table, TableHead, TableHeader, TableBody, TableCell, TableRow } from '@/shared/components/table'
import { qk } from '@/shared/api/query-keys'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppSettings } from '@/app/settings-store'
import { formatHotkeyLabel, matchHotkey } from '@/shared/lib/hotkeys'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  ChevronRight,
  Download,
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
import { commands, type FileEntry, type FileReadResult, type FileTarget } from '@/types/app-bindings'
import { LoadingState, ConfirmDialog, EmptyState } from '@/shared/components'
import { CodeViewer } from '@/shared/components/code-viewer'
import { toast } from '@/shared/components/toast'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { formatBytes, MISSING_VALUE } from '@/shared/lib/format'
import { SearchInput } from '@/shared/components/search-input'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { breadcrumbs, fileLanguage, validName, visibleEntries } from '@/features/files/lib/files'
import { useTransfers, useFileTransfer } from '@/features/files/api/use-transfers'
import { VolumeTransferScope, VolumeTransfers } from '@/features/files/ui/volume-transfers'

type Props = {
  active?: boolean
  envId: string
  target: FileTarget
  onDirtyChange?: (dirty: boolean) => void
}
type OpenFile = { entry: FileEntry; result: FileReadResult }
const icons = { directory: Folder, file: File, symlink: Link2, other: FileQuestion }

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
  const [expanded, setExpanded] = useState(false)
  const transfers = useTransfers(envId, target.kind)
  const transfer = useFileTransfer(envId, target.kind)
  const pending = transfers.get(target.id)
  const transferring = pending === 'upload' || pending === 'download'
  const [folder, setFolder] = useState<string | null>(null)
  const [remove, setRemove] = useState<FileEntry | null>(null)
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
  const entries = useMemo(() => visibleEntries(list.data ?? [], filter), [list.data, filter])
  const editable = open && !open.result.is_binary && !open.result.truncated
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
    mutationFn: ({ file, content }: { file: OpenFile; content: string }) =>
      commands.writeFile(envId, target, { path: file.entry.path, content }),
    gcTime: 0,
    invalidate: [queryKey],
    onSuccess: (_, { file, content }) => {
      change({ ...file, result: { ...file.result, content, size: new TextEncoder().encode(content).length } })
      toast.success(t('ui.files.saved'))
    },
  })
  const mkdir = useInvalidatingMutation({
    mutationFn: (name: string) => commands.mkdir(envId, target, (dir === '/' ? '' : dir) + '/' + name),
    invalidate: [queryKey],
    onSuccess: () => setFolder(null),
  })
  const deletePath = useInvalidatingMutation({
    mutationFn: (path: string) => commands.deletePath(envId, target, path),
    invalidate: [queryKey],
    onSuccess: (_, path) => {
      if (open && (open.entry.path === path || open.entry.path.startsWith(path + '/'))) change(null)
    },
  })
  const working = read.isPending || write.isPending || mkdir.isPending || deletePath.isPending || transferring
  const busy = working || pending !== undefined
  function choose(entry: FileEntry) {
    if (busy) return
    if (entry.kind === 'directory') navigate(entry.path)
    else if (open?.entry.path !== entry.path) requestLeave(() => read.mutate(entry))
  }
  function save(leave?: () => void) {
    if (!editable || !dirty || busy) return
    write.mutate({ file: open, content: draft.current }, { onSuccess: () => leave?.() })
  }
  function download(entry: FileEntry) {
    if (busy) return
    const filename = entry.name + (entry.kind === 'directory' ? '.tar' : '')
    transfer.mutate({ name: target.id, kind: 'download', path: entry.path, filename })
  }
  function upload() {
    if (busy) return
    transfer.mutate(
      { name: target.id, kind: 'upload', path: dir },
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
      <div hidden={expanded} className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2">
        <FilePath dir={dir} input={input} setInput={setInput} navigate={navigate} />
        <SearchInput
          className="w-40 @max-2xl:flex-1"
          size="sm"
          inputClassName="text-xs"
          placeholder={t('ui.files.filter')}
          value={filter}
          onChange={setFilter}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          title={t('ui.common.refresh')}
          disabled={list.isFetching}
          onClick={() => void list.refetch()}
        >
          <RefreshCw className={list.isFetching ? 'animate-spin' : ''} />
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !list.data} onClick={() => setFolder('')}>
          <FolderPlus />
          {t('ui.files.mkdir')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy || dirty || !list.data} onClick={upload}>
          <Upload />
          {t('ui.files.upload')}
        </Button>
        {target.kind === 'volume' && (
          <VolumeTransferScope
            busy={transfers}
            envId={envId}
            onRestored={() => {
              change(null)
              setFilter('')
              setInput(null)
              setDir('/')
            }}
          >
            <VolumeTransfers name={target.id} disabled={busy || dirty} />
          </VolumeTransferScope>
        )}
        {working && (
          <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {transferring && t('ui.workbench.transferring')}
          </span>
        )}
      </div>
      <div
        className={
          open && !expanded
            ? 'grid min-h-0 flex-1 grid-rows-2 @2xl:grid-cols-[minmax(0,40%)_minmax(0,1fr)] @2xl:grid-rows-1'
            : 'flex min-h-0 flex-1'
        }
      >
        <div hidden={expanded} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <Table
            aria-label={t('ui.workbench.files')}
            containerClassName="min-h-0 overflow-auto"
            hidden={list.isPending}
            className="text-xs"
          >
            <TableHeader className="sticky top-0 z-10 bg-surface-subtle">
              <TableRow>
                <TableHead className="min-w-24">{t('ui.common.name')}</TableHead>
                <TableHead className="w-20">{t('ui.files.size')}</TableHead>
                <TableHead className="w-36 @max-xl:hidden">{t('ui.files.modified')}</TableHead>
                <TableHead className="w-14 @max-md:hidden">{t('ui.files.mode')}</TableHead>
                <TableHead pinned className="w-16">
                  {t('ui.common.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="bg-background">
              {entries.map((entry) => {
                const Icon = icons[entry.kind]
                const folder = entry.kind === 'directory'
                const special = !folder && entry.kind !== 'file'
                return (
                  <TableRow
                    key={entry.path}
                    aria-selected={entry.path === open?.entry.path}
                    className="group border-border/60 aria-selected:bg-[color-mix(in_oklab,var(--primary)_10%,var(--background))] [&>td]:py-1"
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
                        disabled={busy || dirty}
                        onClick={() => setRemove(entry)}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          {list.error ? (
            <p role="alert" className="p-5 text-center text-xs text-destructive">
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
        {open && (
          <div
            className={
              'flex min-h-0 min-w-0 flex-1 flex-col ' + (expanded ? '' : 'border-t @2xl:border-t-0 @2xl:border-l')
            }
          >
            <header className="flex h-9 shrink-0 items-center gap-2 border-b bg-surface-subtle px-3">
              <span title={open.entry.path} className="flex-1 truncate font-mono text-xs select-text">
                {open.entry.path}
              </span>
              {dirty && <Badge variant="secondary">{t('ui.files.dirty')}</Badge>}
              {editable && (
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
              {editable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title={t(expanded ? 'ui.files.showList' : 'ui.files.expandEditor')}
                  aria-label={t(expanded ? 'ui.files.showList' : 'ui.files.expandEditor')}
                  onClick={() => setExpanded((value) => !value)}
                >
                  {expanded ? <Minimize2 /> : <Maximize2 />}
                </Button>
              )}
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
                <FileEditor
                  key={open.entry.path}
                  file={open}
                  busy={busy}
                  onChange={(value) => {
                    draft.current = value
                    updateDirty(value !== open.result.content)
                  }}
                />
              </div>
            ) : (
              <div className="m-auto flex max-w-full flex-col items-center gap-3 overflow-auto p-5 text-center">
                <FileQuestion className="size-8 text-muted-foreground" />
                <strong>{open.result.is_binary ? t('ui.files.binary') : t('ui.files.large')}</strong>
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
                if (busy || !validName(folder)) return
                mkdir.mutate(folder)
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
              deletePath.mutate(remove.path)
            }}
          />
        )}
      </DialogPresence>
    </section>
  )
}
