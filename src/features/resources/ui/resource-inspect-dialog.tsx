import { LoadingState } from '@/shared/components/loading-state'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeViewer } from '@/shared/components/code-viewer'
import { Check, Copy, RefreshCw, ScanSearch } from 'lucide-react'
import { DialogAction } from '@/shared/components/dialog-action'
import { StandardFullScreenDialog } from '@/shared/components/standard-fullscreen-dialog'
import { toastAppError } from '@/shared/lib/errors'
import { useResourceInspect, type InspectKind } from '@/features/resources/api/use-resource-inspect'

interface Props {
  envId: string
  kind: InspectKind
  targetId: string
  targetLabel: string
  onClose: () => void
}

export default function ResourceInspectDialog({ envId, kind, targetId, targetLabel, onClose }: Props) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const inspectQuery = useResourceInspect(envId, kind, targetId)
  const json = inspectQuery.data ?? ''
  const loading = inspectQuery.isLoading || inspectQuery.isFetching

  useEffect(() => {
    if (inspectQuery.error) toastAppError(inspectQuery.error)
  }, [inspectQuery.error])

  const handleCopy = useCallback(() => {
    if (!json) return
    void navigator.clipboard.writeText(json).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }, [json])

  const editorOptions = useMemo(
    () => ({
      readOnly: true,
      minimap: { enabled: true, scale: 0.85 },
      scrollBeyondLastLine: false,
      wordWrap: 'on' as const,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      tabSize: 2,
      automaticLayout: true,
      padding: { top: 12, bottom: 12 },
      renderLineHighlight: 'none' as const,
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      folding: true,
      lineNumbers: 'on' as const,
    }),
    []
  )

  return (
    <StandardFullScreenDialog
      open
      onOpenChange={(v) => (!v ? onClose() : null)}
      title={targetLabel}
      icon={ScanSearch}
      headerActions={
        <>
          <DialogAction disabled={loading} label={t('ui.common.reload')} onClick={() => void inspectQuery.refetch()}>
            <RefreshCw className={loading ? 'animate-spin' : undefined} />
          </DialogAction>
          <DialogAction disabled={!json} label={t('ui.common.copyJson')} onClick={handleCopy}>
            {copied ? <Check className="text-green-500" /> : <Copy />}
          </DialogAction>
        </>
      }
    >
      <div className="relative min-h-0 flex-1 overflow-hidden" style={{ background: '#1e1e1e' }}>
        {loading && !json ? (
          <LoadingState className="text-zinc-400" />
        ) : (
          <CodeViewer height="100%" language="json" value={json} options={editorOptions} />
        )}
      </div>
    </StandardFullScreenDialog>
  )
}
