import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Resource } from '@tauri-apps/api/core'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from '@/shared/components/toast'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { commands, type FileTarget, type FileWriteInput } from '@/types/app-bindings'

const pollMs = 500

export function useExternalEditor(
  envId: string,
  target: FileTarget,
  path: string | undefined,
  onSync: (result: FileWriteInput) => void
) {
  const qc = useQueryClient()
  const { t } = useTranslation()
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const session = useRef<Resource | null>(null)
  const generation = useRef<symbol | null>(null)
  const { kind, id } = target

  useEffect(() => {
    return () => {
      generation.current = Symbol()
      const resource = session.current
      session.current = null
      setActive(false)
      setFailed(false)
      void resource?.close().catch(toastAppError)
    }
  }, [envId, kind, id, path])

  async function start(input: FileWriteInput, chooseEditor: boolean) {
    const current = generation.current
    setBusy(true)
    try {
      const rid = await commands.openExternalEditor(envId, target, input, chooseEditor)
      if (rid === null) return
      const resource = new Resource(rid)
      if (current !== generation.current) return await resource.close()
      session.current = resource
      setActive(true)
      toast.info(t('ui.files.externalActive'))
    } catch (err) {
      toastAppError(err)
    } finally {
      setBusy(false)
    }
  }

  async function sync(finish: boolean, leave?: () => void) {
    const resource = session.current
    if (!resource || !path) return
    if (finish) setBusy(true)
    try {
      const result = await commands.syncExternalEditor(resource.rid, finish)
      if (session.current !== resource) return
      if (result !== null) {
        onSync(result)
        toast.success(t('ui.files.externalSynced'))
        const dir = path.slice(0, path.lastIndexOf('/')) || '/'
        void qc.invalidateQueries({ queryKey: qk.files(envId, kind, id, dir) })
      }
      setFailed(false)
      if (finish) {
        session.current = null
        setActive(false)
        void resource.close().catch(toastAppError)
        leave?.()
      }
    } catch (err) {
      if (session.current === resource) {
        setFailed(true)
        toast.error(getErrorMessage(err), {
          action: {
            label: t('ui.common.retry'),
            onClick: () => {
              if (session.current === resource) setFailed(false)
            },
          },
        })
      }
    } finally {
      if (finish) setBusy(false)
    }
  }

  const poll = useEffectEvent(() => sync(false))
  useEffect(() => {
    if (!active || busy || failed) return
    let stopped = false
    let timer = window.setTimeout(check, pollMs)
    async function check() {
      await poll()
      if (!stopped) timer = window.setTimeout(check, pollMs)
    }
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [active, busy, failed])

  return {
    active,
    busy,
    failed,
    start,
    finish: (leave?: () => void) => sync(true, leave),
  }
}
