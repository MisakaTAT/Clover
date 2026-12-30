import i18n from '@/app/i18n'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { commands, type RunContainer } from '@/types/app-bindings'
import { imagesOptions } from '@/features/images/api/use-images'
import { streamImageTask } from '@/features/images/lib/image-task-stream'
import { toImagePullViewModel, type ImagePullViewModel } from '@/features/images/lib/image-pull-view'
import { imageRefExistsOnHost } from '@/shared/lib/docker-image-ref'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/components/toast'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'

type Request = { params: RunContainer; policy: RunContainerFormValues['pullPolicy'] }
type Attempt = { streamId?: string }
type Progress = {
  stage: 'check' | 'pull' | 'run'
  request: Request
  pull?: ImagePullViewModel
  error?: string
  id?: string
}

function cancelStream(id: string) {
  void commands.cancelImageTask(id).catch(() => {})
}

export function useRunContainerFlow(envId: string, recreateId?: string) {
  const qc = useQueryClient()
  const current = useRef<Attempt | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)

  function cancel() {
    const stream = current.current?.streamId
    current.current = null
    if (stream) cancelStream(stream)
  }
  useEffect(() => cancel, [])

  function edit() {
    if (progress?.stage === 'run' && !progress.error) return
    cancel()
    setProgress(null)
  }

  async function submit(request: Request) {
    if (current.current) return
    const attempt: Attempt = {}
    current.current = attempt
    const { params, policy } = request
    const image = params.image
    let pull = policy === 'always'
    try {
      if (policy === 'missing') {
        setProgress({ stage: 'check', request })
        const images = await qc.ensureQueryData(imagesOptions(envId))
        if (current.current !== attempt) return
        pull = !imageRefExistsOnHost(image, images)
      }
      if (!recreateId && pull) {
        setProgress({ stage: 'pull', request })
        await streamImageTask(
          envId,
          { kind: 'pull', image, platform: params.platform || null },
          {
            onProgress: (update) => {
              if (current.current === attempt)
                setProgress({ stage: 'pull', request, pull: toImagePullViewModel(update) })
            },
            onStreamId: (id) => {
              // The user may leave before startImageTask resolves.
              if (current.current === attempt) attempt.streamId = id
              else cancelStream(id)
            },
          }
        )
        if (current.current !== attempt) return
        attempt.streamId = undefined
        void qc.invalidateQueries({ queryKey: qk.images(envId) })
      }

      setProgress({ stage: 'run', request })
      const id = recreateId
        ? await commands.recreateContainer(envId, recreateId, params, pull)
        : await commands.runContainer(envId, params)
      for (const key of [
        qk.containers(envId),
        qk.stacks(envId),
        qk.networks(envId),
        qk.volumes(envId),
        qk.dashboard(envId),
        qk.topology(envId),
      ]) {
        void qc.invalidateQueries({ queryKey: key, exact: true })
      }
      if (current.current !== attempt) return
      toast.success(i18n.t('ui.run.created', { name: params.name || id.slice(0, 12) }))
      setProgress({ stage: 'run', request, id })
    } catch (error) {
      if (current.current !== attempt) return
      current.current = null
      const message = getErrorMessage(error)
      setProgress((prev) => prev && { ...prev, error: message })
    } finally {
      // A successful pull can be followed by a failed container replacement.
      if (recreateId && pull) void qc.invalidateQueries({ queryKey: qk.images(envId) })
    }
  }
  return { progress, submit, edit }
}
