import { trackTask } from '@/features/tasks/model/tasks'
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { qk } from '@/shared/api/query-keys'
import { useTranslation } from 'react-i18next'
import { Channel } from '@tauri-apps/api/core'
import {
  commands,
  type FileTarget,
  type FileTargetIdentity,
  type FileTransferResult,
  type TransferProgress,
} from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'
import { pickDownloadPath, pickFile } from '@/shared/lib/file-dialogs'
import { useMemo, useState } from 'react'

export type Transfer = 'backup' | 'restore'
export type ActiveTransfer = Transfer | 'upload' | 'download'
type RestoreSource = { path: string; identity: FileTargetIdentity }
type Request = { name: string; kind: Transfer; archive?: RestoreSource }
const transferKey = (envId: string, targetKind: FileTarget['kind'] = 'volume') =>
  [...(targetKind === 'volume' ? qk.volumes(envId) : qk.containers(envId)), 'transfer'] as const

// Pending mutations outlive virtual rows, the file browser and the entire volume page.
export function useTransfers(envId: string, targetKind: FileTarget['kind'] = 'volume') {
  const pending = useMutationState({
    filters: { mutationKey: transferKey(envId, targetKind), status: 'pending' },
    select: (m) => {
      const { name, kind } = m.state.variables as { name: string; kind: ActiveTransfer }
      return { name, kind }
    },
  })
  return useMemo(() => new Map(pending.map(({ name, kind }) => [name, kind])), [pending])
}

function transferFile<R extends FileTransferResult | null>(
  envId: string,
  kind: ActiveTransfer,
  target: string,
  path: string,
  run: (channel: Channel<TransferProgress>) => Promise<R>
) {
  const name = path.split(/[\\/]/).pop() || path
  return trackTask(
    envId,
    {
      kind: 'transfer',
      title: (
        {
          upload: 'ui.files.upload',
          download: 'ui.files.download',
          backup: 'ui.tasks.backup',
          restore: 'ui.files.restore',
        } as const
      )[kind],
      target,
      destination: kind === 'download' || kind === 'backup' ? path : undefined,
      path,
      name,
    },
    async (update) => {
      const result = await run(
        new Channel<TransferProgress>(({ bytes, total }) => update({ bytes, total: total ?? undefined }))
      )
      // Docker reports archive traffic. A saved file may be extracted or compressed.
      if (result) update({ bytes: result.size, total: result.size })
      return result
    }
  )
}
type FileTransferRequest = { name: string; path: string } & (
  { kind: 'upload'; identity: FileTargetIdentity } | { kind: 'download'; filename: string }
)

export function useFileTransfer(envId: string, targetKind: FileTarget['kind']) {
  const client = useQueryClient()
  return useMutation({
    mutationKey: transferKey(envId, targetKind),
    gcTime: 0,
    onError: (error) => toastAppError(error),
    mutationFn: async (request: FileTransferRequest) => {
      const { name, kind, path } = request
      const local = kind === 'download' ? await pickDownloadPath(request.filename) : await pickFile()
      if (!local) return
      const target = { kind: targetKind, id: name }
      if (kind === 'download') {
        const result = await transferFile(envId, kind, name, local, (channel) =>
          commands.downloadFile(envId, target, path, local, channel)
        )
        toast.success(i18n.t('ui.files.downloaded', { name: result.file_name }))
      } else {
        await transferFile(envId, kind, name, local, (channel) =>
          commands.uploadFile(envId, target, path, local, request.identity, channel)
        )
        toast.success(i18n.t('ui.files.uploaded'))
        await client.invalidateQueries({ queryKey: qk.files(envId, targetKind, name, path) })
        return kind
      }
    },
  })
}

export function useVolumeTransferActions(envId: string, onRestored?: () => void, identity?: FileTargetIdentity) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [source, setSource] = useState<({ name: string } & RestoreSource) | null>(null)
  const mutationKey = transferKey(envId)
  const transfer = useMutation({
    mutationKey,
    mutationFn: async ({ name, kind, archive }: Request) => {
      if (kind === 'backup') {
        const path = await pickDownloadPath(name + '.tar.gz')
        if (!path) return
        await transferFile(envId, kind, name, path, (channel) => commands.backupVolumeTarGz(envId, name, path, channel))
        toast.success(t('ui.files.backedUp'))
      } else if (archive) {
        await transferFile(envId, kind, name, archive.path, (channel) =>
          commands.restoreVolumeArchive(envId, name, archive.path, archive.identity, channel)
        )
        toast.success(t('ui.files.restored'))
      } else {
        const expected = identity ?? (await commands.fileTargetIdentity(envId, { kind: 'volume', id: name }))
        const path = await pickFile({
          title: t('ui.files.restore'),
          filters: [{ name: 'Tar', extensions: ['tar', 'gz'] }],
        })
        if (path) return { path, identity: expected }
      }
    },
    onSettled: (_, __, { name, archive }) => {
      if (archive) return client.invalidateQueries({ queryKey: qk.volumeFiles(envId, name) })
    },
    onError: (error) => toastAppError(error),
  })
  function run(name: string, kind: Transfer, archive?: RestoreSource) {
    if (client.isMutating({ mutationKey, predicate: (m) => (m.state.variables as Request).name === name })) return
    transfer.mutate(
      { name, kind, archive },
      {
        onSuccess: (selected) => {
          if (selected) setSource({ name, ...selected })
          if (archive) onRestored?.()
        },
      }
    )
  }
  return { source, clearSource: () => setSource(null), run }
}
