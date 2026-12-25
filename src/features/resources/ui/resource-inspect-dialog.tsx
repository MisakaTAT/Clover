import { useCopyState } from '@/shared/lib/clipboard'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { LoadingState } from '@/shared/components/loading-state'
import { useTranslation } from 'react-i18next'
import { CodeViewer } from '@/shared/components/code-viewer'
import { Check, Copy, RefreshCw, ScanSearch } from 'lucide-react'
import { DialogAction } from '@/shared/components/dialog-action'
import { StandardFullScreenDialog } from '@/shared/components/standard-fullscreen-dialog'
import { useResourceInspect, type InspectKind } from '@/features/resources/api/use-resource-inspect'

const EDITOR_OPTIONS = {
  readOnly: true,
  minimap: { enabled: true, scale: 0.85 },
  wordWrap: 'on' as const,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  tabSize: 2,
  padding: { top: 12, bottom: 12 },
  renderLineHighlight: 'none' as const,
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  folding: true,
  lineNumbers: 'on' as const,
}

interface Props {
  envId: string
  kind: InspectKind
  targetId: string
  targetLabel: string
  onClose: () => void
}

export default function ResourceInspectDialog({ envId, kind, targetId, targetLabel, onClose }: Props) {
  const { t } = useTranslation()
  const { copied, copy } = useCopyState()
  const inspectQuery = useResourceInspect(envId, kind, targetId)
  const json = inspectQuery.data ?? ''
  const loading = inspectQuery.isFetching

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
          <DialogAction disabled={!json} label={t('ui.common.copyJson')} onClick={() => void copy(json)}>
            {copied ? <Check className="text-green-500" /> : <Copy />}
          </DialogAction>
        </>
      }
    >
      {inspectQuery.error && (
        <QueryErrorAlert error={inspectQuery.error} onRetry={() => inspectQuery.refetch()} compact className="p-3" />
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-background">
        {loading && !json ? (
          <LoadingState />
        ) : (
          <CodeViewer height="100%" language="json" value={json} options={EDITOR_OPTIONS} />
        )}
      </div>
    </StandardFullScreenDialog>
  )
}
