import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { useTranslation } from 'react-i18next'
import { commands } from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'
import { pickDownloadPath, pickFile } from '@/shared/lib/file-dialogs'
import { useMemo, useState } from 'react'

export type Transfer = 'backup' | 'restore'
type Request = { name: string; kind: Transfer; archive?: string }
const transferKey = (envId: string) => [...qk.volumes(envId), 'transfer'] as const

// Pending mutations outlive virtual rows, the file browser and the entire volume page.
export function useVolumeTransfers(envId: string) {
  const pending = useMutationState({
    filters: { mutationKey: transferKey(envId), status: 'pending' },
    select: (m) => m.state.variables as Request,
  })
  return useMemo(() => new Map(pending.map(({ name, kind }) => [name, kind])), [pending])
}

export function useVolumeTransferActions(envId: string, onRestored?: () => void) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [source, setSource] = useState<{ name: string; path: string } | null>(null)
  const mutationKey = transferKey(envId)
  const transfer = useMutation({
    mutationKey,
    mutationFn: async ({ name, kind, archive }: Request) => {
      if (kind === 'backup') {
        const path = await pickDownloadPath(name + '.tar.gz')
        if (!path) return
        await commands.backupVolumeTarGz(envId, name, path)
        toast.success(t('ui.files.backedUp'))
      } else if (archive) {
        await commands.restoreVolumeArchive(envId, name, archive)
        toast.success(t('ui.files.restored'))
      } else {
        return pickFile({ title: t('ui.files.restore'), filters: [{ name: 'Tar', extensions: ['tar', 'gz'] }] })
      }
    },
    onSettled: (_, __, { name, archive }) => {
      if (archive) return client.invalidateQueries({ queryKey: qk.volumeFiles(envId, name) })
    },
    onError: (error) => toastAppError(error),
  })
  function run(name: string, kind: Transfer, archive?: string) {
    if (client.isMutating({ mutationKey, predicate: (m) => (m.state.variables as Request).name === name })) return
    transfer.mutate(
      { name, kind, archive },
      {
        onSuccess: (path) => {
          if (path) setSource({ name, path })
          if (archive) onRestored?.()
        },
      }
    )
  }
  return { source, clearSource: () => setSource(null), run }
}
