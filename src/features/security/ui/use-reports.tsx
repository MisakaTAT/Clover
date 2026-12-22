import { DialogPresence } from '@/shared/ui/dialog-presence'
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

export function useReports(envId: string, scope: 'history' | 'latest') {
  const client = useQueryClient()
  const history = useQuery({
    queryKey: [...qk.securityScans(envId), scope],
    queryFn: () => commands.listVulnerabilityScans(envId, scope === 'latest'),
  })
  const [scanId, view] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const image = useRef('')
  const upload = useInvalidatingMutation({
    mutationFn: ({ imageRef, source }: { imageRef: string; source: File }) => readReport(source, imageRef, envId),
    invalidate: [qk.securityScans(envId)],
    onSuccess: (doc) => {
      client.setQueryData(qk.securityReport(envId, doc.summary.id), doc)
      view(doc.summary.id)
    },
  })
  const scan = useInvalidatingMutation({
    mutationFn: (imageRef: string) => commands.scanImage(envId, imageRef),
    // Failed scans can also create a history entry.
    onSettled: () => client.invalidateQueries({ queryKey: qk.securityScans(envId) }),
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
    view,
    choose,
    runScan: scan.mutate,
    dialogs,
    uploading: upload.isPending,
    scanning: scan.isPending,
  }
}
