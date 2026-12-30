import { trackTask } from '@/features/tasks/model/tasks'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'
import {
  commands,
  SECURITY_SCAN_PAGE_DEFAULT,
  SECURITY_SCAN_PAGE_MAX,
  type VulnerabilityScanDetail,
  type VulnerabilityScanQuery,
} from '@/types/app-bindings'
import { captureEnvironment } from '@/shared/api/environment-session'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { ReportDialog } from '@/features/security/ui/report-dialog'

async function readReport(file: File, imageRef: string, envId: string) {
  return commands.importSecurityReport(envId, { image_ref: imageRef, report_json: await file.text() })
}

export function useSecurityScanHistory(envId: string, filters: VulnerabilityScanQuery) {
  return useQuery({
    queryKey: [...qk.securityScans(envId), 'history', filters],
    queryFn: () => commands.listVulnerabilityScans(envId, { ...filters, limit: SECURITY_SCAN_PAGE_DEFAULT }),
    placeholderData: (previous) => previous,
  })
}

export function useLatestSecurityScans(envId: string) {
  return useQuery({
    queryKey: [...qk.securityScans(envId), 'latest'],
    queryFn: async ({ signal }) => {
      const page = (offset: number) =>
        commands.listVulnerabilityScans(envId, {
          latest_per_image: true,
          limit: SECURITY_SCAN_PAGE_MAX,
          offset,
          status: null,
          severity: null,
          image_ref: null,
        })
      const first = await page(0)
      const items = [...first.items]
      let total = first.total
      while (items.length > 0 && items.length < total) {
        signal.throwIfAborted()
        const next = await page(items.length)
        if (!next.items.length) break
        items.push(...next.items)
        total = Math.min(total, next.total)
      }
      return { items, total }
    },
  })
}

export function useReportActions(envId: string) {
  const client = useQueryClient()
  const [scanId, view] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const image = useRef('')
  const onSuccess = (doc: VulnerabilityScanDetail, _: unknown, current: () => boolean) => {
    if (!current()) return
    client.setQueryData(qk.securityReport(envId, doc.summary.id), doc)
    view(doc.summary.id)
  }
  const upload = useInvalidatingMutation({
    onMutate: () => captureEnvironment(client, envId),
    mutationKey: [...qk.securityScans(envId), 'report'],
    mutationFn: ({ imageRef, source }: { imageRef: string; source: File }) =>
      trackTask(envId, { kind: 'report', title: 'ui.security.import', name: imageRef }, async (update) => {
        const doc = await readReport(source, imageRef, envId)
        update({ reportId: doc.summary.id })
        return doc
      }),
    invalidate: [qk.securityScans(envId), qk.securityOverview(envId)],
    onSuccess,
  })
  const scan = useInvalidatingMutation({
    onMutate: () => captureEnvironment(client, envId),
    mutationKey: [...qk.securityScans(envId), 'report'],
    mutationFn: ({ imageRef }: { imageRef: string }) =>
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
    onSuccess,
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
    view,
    choose,
    runScan: scan.mutate,
    dialogs,
    uploading: upload.isPending,
    scanning: scan.isPending,
  }
}
