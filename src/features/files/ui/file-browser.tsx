import { Table, TableHead, TableHeader, TableBody, TableCell, TableRow } from '@/shared/components/table'
import { qk } from '@/shared/api/query-keys'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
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
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { useIsLightMode } from '@/app/theme'
import { commands, type FileEntry, type FileReadResult } from '@/types/app-bindings'
import { LoadingState, ConfirmDialog, EmptyState } from '@/shared/components'
import { CodeViewer } from '@/shared/components/code-viewer'
import { toast } from '@/shared/components/toast'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { formatBytes } from '@/shared/lib/format'
import { pickDownloadPath, pickFile } from '@/shared/lib/file-dialogs'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogContent, DialogTitle, DialogFooter } from '@/shared/ui/dialog'
import { breadcrumbs, fileLanguage, validName, visibleEntries } from '@/features/files/lib/files'
import { VolumeTransferScope, VolumeTransfers } from '@/features/files/ui/volume-transfers'

type Props = { envId: string; target: string; volume: boolean; onDirtyChange?: (dirty: boolean) => void }
type OpenFile = { entry: FileEntry; result: FileReadResult; draft: string }
const icons = { directory: Folder, file: File, symlink: Link2, other: FileQuestion }

export function ContainerFileBrowser({
  envId,
  containerId,
  onDirtyChange,
}: {
  envId: string
  containerId: string
  onDirtyChange?: (dirty: boolean) => void
}) {
  return (
    <FileBrowser
      key={envId + '/' + containerId}
      envId={envId}
      target={containerId}
      volume={false}
      onDirtyChange={onDirtyChange}
    />
  )
}
export function VolumeFileBrowser({
  envId,
  name,
  onDirtyChange,
}: {
  envId: string
  name: string
  onDirtyChange?: (dirty: boolean) => void
}) {
  return <FileBrowser key={envId + '/' + name} envId={envId} target={name} volume onDirtyChange={onDirtyChange} />
}

export function FileBrowser({ envId, target, volume, onDirtyChange }: Props) {
  const { t } = useTranslation()
  const light = useIsLightMode()
  const [dir, setDir] = useState('/')
  const [input, setInput] = useState('/')
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [folder, setFolder] = useState<string | null>(null)
  const [remove, setRemove] = useState<FileEntry | null>(null)
  const [open, setOpen] = useState<OpenFile | null>(null)
  const [next, setNext] = useState<FileEntry | null>(null)
  const dirty = !!open && open.draft !== open.result.content
  const list = useQuery({
    queryKey: qk.files(envId, volume ? 'volume' : 'container', target, dir),
    queryFn: () => (volume ? commands.listVolumeFiles : commands.listContainerFiles)(envId, target, dir),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const entries = useMemo(() => visibleEntries(list.data ?? [], filter), [list.data, filter])
  const editable = open && !open.result.is_binary && !open.result.truncated
  function change(file: OpenFile | null) {
    setOpen(file)
    onDirtyChange?.(!!file && file.draft !== file.result.content)
  }
  function navigate(path: string) {
    const parts = breadcrumbs(path)
    if (parts.slice(1).some((part) => !validName(part.name))) {
      toast.error(t('backend.errors.files.path.message'))
      return
    }
    const normalized = parts[parts.length - 1].path
    setFilter('')
    setInput(normalized)
    setDir(normalized)
    if (normalized === dir) void list.refetch()
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (e) {
      toastAppError(e)
    } finally {
      setBusy(false)
    }
  }
  function load(entry: FileEntry) {
    return run(async () => {
      const result = await (volume ? commands.readVolumeFile : commands.readContainerFile)(envId, target, entry.path)
      change({ entry, result, draft: result.content })
    })
  }
  function choose(entry: FileEntry) {
    if (entry.kind === 'directory') navigate(entry.path)
    else if (dirty) setNext(entry)
    else void load(entry)
  }
  function save() {
    if (!open || !editable || !dirty) return
    const { entry, draft } = open
    void run(async () => {
      await (volume ? commands.writeVolumeFile : commands.writeContainerFile)(envId, target, {
        path: entry.path,
        content: draft,
      })
      change({ ...open, result: { ...open.result, content: draft, size: new TextEncoder().encode(draft).length } })
      toast.success(t('ui.files.saved'))
      void list.refetch()
    })
  }
  function download(entry: FileEntry) {
    void run(async () => {
      const dest = await pickDownloadPath(entry.name + (entry.kind === 'directory' ? '.tar' : ''))
      if (dest)
        await (volume ? commands.downloadVolumeFile : commands.downloadContainerFile)(envId, target, entry.path, dest)
    })
  }
  function upload() {
    void run(async () => {
      const source = await pickFile()
      if (!source) return
      await (volume ? commands.uploadVolumeFile : commands.uploadContainerFile)(envId, target, dir, source)
      change(null)
      toast.success(t('ui.files.uploaded'))
      void list.refetch()
    })
  }
  function mkdir() {
    if (!folder || !validName(folder)) return
    void run(async () => {
      await (volume ? commands.mkdirVolumeDir : commands.mkdirContainerDir)(
        envId,
        target,
        (dir === '/' ? '' : dir) + '/' + folder
      )
      setFolder(null)
      void list.refetch()
    })
  }
  function deleteEntry() {
    if (!remove) return
    return run(async () => {
      await (volume ? commands.deleteVolumePath : commands.deleteContainerPath)(envId, target, remove.path)
      if (open?.entry.path === remove.path || open?.entry.path.startsWith(remove.path + '/')) change(null)
      void list.refetch()
    })
  }
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col text-sm"
      aria-busy={busy || list.isFetching}
      onKeyDownCapture={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          e.stopPropagation()
          save()
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/20 px-3 py-2">
        <form
          className="flex min-w-44 flex-1 items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            navigate(input)
          }}
        >
          <Input
            aria-label={t('ui.files.path')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="font-mono text-xs"
          />
          <Button type="submit" variant="ghost" size="icon-sm" title={t('ui.files.go')}>
            <ArrowRight />
          </Button>
        </form>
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
        {volume && (
          <VolumeTransferScope
            envId={envId}
            onPending={setBusy}
            onRestored={() => {
              change(null)
              navigate('/')
            }}
          >
            <VolumeTransfers name={target} disabled={busy || dirty} />
          </VolumeTransferScope>
        )}
        {busy && <LoaderCircle className="size-4 animate-spin text-muted-foreground" />}
      </div>
      <nav
        aria-label={t('ui.files.path')}
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-1.5 font-mono text-xs"
      >
        {breadcrumbs(dir).map(({ name, path }, i) => (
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
      <div className="grid min-h-0 flex-1 grid-rows-2 md:grid-cols-[minmax(0,46%)_minmax(0,1fr)] md:grid-rows-1">
        <div className="flex min-h-0 min-w-0 flex-col border-b md:border-r md:border-b-0">
          <div className="relative m-2">
            <Search className="absolute top-2 left-2 size-4 text-muted-foreground" />
            <Input
              className="pl-8"
              aria-label={t('ui.files.filter')}
              placeholder={t('ui.files.filter')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <Table
            aria-label={t('ui.workbench.files')}
            containerClassName="min-h-0 overflow-auto"
            hidden={list.isPending}
            className="text-xs"
          >
            <TableHeader className="sticky top-0 z-10 bg-surface-subtle">
              <TableRow>
                <TableHead className="min-w-36">{t('ui.common.name')}</TableHead>
                <TableHead className="w-20">{t('ui.files.size')}</TableHead>
                <TableHead className="w-36">{t('ui.files.modified')}</TableHead>
                <TableHead className="w-14">{t('ui.files.mode')}</TableHead>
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
                          {entry.link_target && ' → ' + entry.link_target}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="tabular-nums">{folder ? '—' : formatBytes(entry.size)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {entry.modified_at ? new Date(entry.modified_at).toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">{entry.mode}</TableCell>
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
        <div className="flex min-h-0 min-w-0 flex-col">
          {!open ? (
            <div className="m-auto overflow-auto">
              <EmptyState compact illustration={entries.length ? 'file' : undefined} title={t('ui.files.select')} />
            </div>
          ) : (
            <>
              <header className="flex items-center gap-2 border-b px-3 py-2">
                <span title={open.entry.path} className="flex-1 truncate font-mono text-xs select-text">
                  {open.entry.path}
                </span>
                {dirty && <Badge variant="secondary">{t('ui.files.dirty')}</Badge>}
                {editable && (
                  <Button size="sm" onClick={save} disabled={busy || !dirty} title="⌘ / Ctrl + S">
                    <Save />
                    {t('ui.common.save')}
                  </Button>
                )}
              </header>
              {editable ? (
                <div className="min-h-0 flex-1">
                  <CodeViewer
                    key={open.entry.path}
                    value={open.draft}
                    language={fileLanguage(open.entry.name)}
                    theme={light ? 'vs' : 'vs-dark'}
                    options={{
                      automaticLayout: true,
                      readOnly: busy,
                      minimap: { enabled: false },
                      scrollBeyondLastLine: false,
                      fontSize: 13,
                    }}
                    onChange={(value) => {
                      if (value !== undefined && !busy) change({ ...open, draft: value })
                    }}
                  />
                </div>
              ) : (
                <div className="m-auto flex max-w-full flex-col items-center gap-3 overflow-auto p-5 text-center">
                  <FileQuestion className="size-8 text-muted-foreground" />
                  <strong>{open.result.is_binary ? t('ui.files.binary') : t('ui.files.large')}</strong>
                  <span className="break-all text-muted-foreground">
                    {open.entry.name} · {formatBytes(open.result.size)} · {open.entry.mode}
                  </span>
                  <Button disabled={busy} onClick={() => download(open.entry)}>
                    <Download />
                    {t('ui.files.download')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <Dialog
        open={folder !== null}
        onOpenChange={(value) => {
          if (!value) setFolder(null)
        }}
      >
        <DialogContent>
          <DialogTitle>{t('ui.files.mkdir')}</DialogTitle>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              mkdir()
            }}
          >
            <Input
              aria-label={t('ui.common.name')}
              placeholder={t('ui.common.name')}
              value={folder ?? ''}
              onChange={(e) => setFolder(e.target.value)}
            />
            {!!folder && !validName(folder) && (
              <p className="text-destructive">{t('backend.errors.files.path.message')}</p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={busy || !validName(folder ?? '')}>
                {t('ui.common.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(value) => {
          if (!value) setRemove(null)
        }}
        title={t('ui.common.delete')}
        description={t('ui.files.deleteConfirm', { path: remove?.path })}
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={deleteEntry}
      />
      <ConfirmDialog
        open={!!next}
        onOpenChange={(value) => {
          if (!value) setNext(null)
        }}
        title={t('ui.files.dirty')}
        description={t('ui.files.discard')}
        destructive
        onConfirm={() => {
          if (next) return load(next)
        }}
      />
    </section>
  )
}
