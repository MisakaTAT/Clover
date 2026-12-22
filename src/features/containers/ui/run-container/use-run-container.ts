import i18n from '@/app/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { commands, type RunContainer, type Image } from '@/types/app-bindings'
import { pullImage } from '@/features/images/lib/pull-image-stream'
import { toImagePullViewModel, type ImagePullViewModel } from '@/features/images/lib/image-pull-view'
import { imageRefExistsOnHost } from '@/shared/lib/docker-image-ref'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { toast } from '@/shared/components/toast'

type Phase = 'form' | 'progress'
export type StepState = 'pending' | 'active' | 'done' | 'error'

export function useRunContainerFlow(envId: string, onSuccess: (id: string) => void, recreateId?: string) {
  const qc = useQueryClient()
  const mountedRef = useRef(true)
  const pendingParamsRef = useRef<RunContainer | null>(null)
  const pendingForcePullRef = useRef(false)
  const pullStreamIdRef = useRef<string | null>(null)

  const [phase, setPhase] = useState<Phase>('form')
  const [imageStep, setImageStep] = useState<StepState>('pending')
  const [runStep, setRunStep] = useState<StepState>('pending')
  const [imageStepTitle, setImageStepTitle] = useState('')
  const [imageStepDetail, setImageStepDetail] = useState('')
  const [pullProgress, setPullProgress] = useState<ImagePullViewModel | null>(null)
  const [showPullProgress, setShowPullProgress] = useState(false)
  const [progressError, setProgressError] = useState<string | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const reset = useCallback(() => {
    setPhase('form')
    setImageStep('pending')
    setRunStep('pending')
    setImageStepTitle('')
    setImageStepDetail('')
    setPullProgress(null)
    setShowPullProgress(false)
    setProgressError(null)
    pendingParamsRef.current = null
    pendingForcePullRef.current = false
    pullStreamIdRef.current = null
  }, [])

  const cancelPull = useCallback(async () => {
    if (!pullStreamIdRef.current) return
    try {
      await commands.cancelImagePull(pullStreamIdRef.current)
    } catch {
      /* ignore */
    }
    pullStreamIdRef.current = null
  }, [])

  const handleBackFromProgress = useCallback(async () => {
    await cancelPull()
    setPhase('form')
    setImageStep('pending')
    setRunStep('pending')
    setProgressError(null)
    setPullProgress(null)
    setShowPullProgress(false)
  }, [cancelPull])

  const executeRun = useCallback(
    async (params: RunContainer, forcePull: boolean, localImages: Image[]) => {
      const img = params.image.trim()
      const needsPull = !recreateId && (forcePull || !imageRefExistsOnHost(img, localImages))

      pullStreamIdRef.current = null
      setProgressError(null)
      setPullProgress(null)
      setShowPullProgress(needsPull)
      setRunStep('pending')

      try {
        if (recreateId) {
          setImageStepTitle(i18n.t('ui.run.image'))
          setImageStepDetail(img)
          setImageStep('done')
        } else if (needsPull) {
          setImageStepTitle(i18n.t('ui.run.pullImage'))
          setImageStepDetail(img)
          setImageStep('active')
          await pullImage(
            envId,
            img,
            {
              onProgress: (progress) => {
                const view = toImagePullViewModel(progress)
                setPullProgress(view)
                setImageStepDetail(progress.detail ?? view.status)
              },
            },
            {
              onStreamId: (id) => {
                pullStreamIdRef.current = id
              },
            }
          )
          if (!mountedRef.current) return
          setImageStep('done')
          setImageStepDetail(i18n.t('ui.run.imageReady'))
        } else {
          setImageStepTitle(i18n.t('ui.run.checkLocalImage'))
          setImageStepDetail(i18n.t('ui.run.imageCached'))
          setImageStep('done')
        }

        if (!mountedRef.current) return
        setRunStep('active')
        const containerId = recreateId
          ? await commands.recreateContainer(envId, recreateId, params, forcePull)
          : await commands.runContainer(envId, params)
        if (!mountedRef.current) return
        setRunStep('done')

        const short = containerId.replace(/^sha256:/, '').slice(0, 12)
        toast.success(i18n.t('ui.run.created', { name: short }))
        qc.invalidateQueries({ queryKey: qk.containers(envId) })
        qc.invalidateQueries({ queryKey: qk.images(envId) })
        onSuccess(containerId)
      } catch (e) {
        if (!mountedRef.current) return
        const msg = getErrorMessage(e)
        setProgressError(msg)
        toastAppError(e)
        setRunStep((prev) => (prev === 'active' ? 'error' : prev))
        setImageStep((prev) => (prev === 'active' ? 'error' : prev))
      }
    },
    [envId, qc, onSuccess, recreateId]
  )

  const submit = useCallback(
    (params: RunContainer, forcePull: boolean, localImages: Image[]) => {
      pendingParamsRef.current = params
      pendingForcePullRef.current = forcePull
      setPhase('progress')
      void executeRun(params, forcePull, localImages)
    },
    [executeRun]
  )

  const isStepActive = imageStep === 'active' || runStep === 'active'

  return {
    phase,
    imageStep,
    runStep,
    imageStepTitle,
    imageStepDetail,
    pullProgress,
    showPullProgress,
    progressError,
    isStepActive,
    reset,
    submit,
    handleBackFromProgress,
  }
}
