import { trackTask } from '@/features/tasks/model/tasks'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { ReportDialog } from '@/features/security/ui/report-dialog'

async function readReport(file: File, imageRef: string, envId: string) {
  if (file.size > 16 * 1024 * 1024) throw { code: 'security.invalid_report', kind: 'validation' }
  return commands.importSecurityReport(envId, { image_ref: imageRef, report_json: await file.text() })
}

const HISTORY_PAGE_SIZE = 50

export function useReports(envId: string, offset = 0, severity = 'all', includeLatest = true) {
  const client = useQueryClient()
  const history = useQuery({
    queryKey: [...qk.securityScans(envId), 'history', offset, severity],
    queryFn: () =>
      commands.listVulnerabilityScans(envId, {
        latest_per_image: false,
        limit: HISTORY_PAGE_SIZE,
        offset,
        status: null,
        severity: severity === 'all' ? null : severity,
        image_ref: null,
      }),
    placeholderData: (previous) => previous,
  })
  const latest = useQuery({
    queryKey: [...qk.securityScans(envId), 'latest'],
    queryFn: () =>
      commands.listVulnerabilityScans(envId, {
        latest_per_image: true,
        limit: 100,
        offset: 0,
        status: null,
        severity: null,
        image_ref: null,
      }),
    enabled: includeLatest,
  })
  const [scanId, view] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const image = useRef('')
  const upload = useInvalidatingMutation({
    mutationKey: [...qk.securityScans(envId), 'report'],
    mutationFn: ({ imageRef, source }: { imageRef: string; source: File }) =>
      trackTask(envId, { kind: 'report', title: 'ui.security.import', name: imageRef }, async (update) => {
        const doc = await readReport(source, imageRef, envId)
        update({ reportId: doc.summary.id })
        return doc
      }),
    invalidate: [qk.securityScans(envId), qk.securityOverview(envId)],
    onSuccess: (doc) => {
      client.setQueryData(qk.securityReport(envId, doc.summary.id), doc)
      view(doc.summary.id)
    },
  })
  const scan = useInvalidatingMutation({
    mutationKey: [...qk.securityScans(envId), 'report'],
    mutationFn: (imageRef: string) =>
      trackTask(envId, { kind: 'report', title: 'ui.security.scan', name: imageRef }, async (update) => {
        const doc = await commands.scanImage(envId, imageRef)
        update({ reportId: doc.summary.id })
        return doc
      }),
    // Failed scans can also create a history entry.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: qk.securityScans(envId) })
      void client.invalidateQueries({ queryKey: qk.securityOverview(envId) })
    },
    onSuccess: (doc) => {
      client.setQueryData(qk.securityReport(envId, doc.summary.id), doc)
      view(doc.summary.id)
    },
  })
  const choose = useCallback((ref: string) => {
    image.current = ref
    file.current?.click()
  }, [])
  const dialogs = (
    <>
      <input
        type="file"
        hidden
        ref={file}
        accept=".json,application/json"
        onChange={(e) => {
          const source = e.target.files?.[0]
          e.target.value = ''
          if (source) upload.mutate({ imageRef: image.current, source })
        }}
      />

      <DialogPresence>
        {scanId && <ReportDialog key={scanId} envId={envId} scanId={scanId} close={() => view(null)} />}
      </DialogPresence>
    </>
  )
  return {
    history,
    latest,
    pageSize: HISTORY_PAGE_SIZE,
    view,
    choose,
    runScan: scan.mutate,
    dialogs,
    uploading: upload.isPending,
    scanning: scan.isPending,
  }
}
