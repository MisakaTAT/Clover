import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListPlus } from 'lucide-react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/shared/ui/input-group'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { CommandPreview } from '@/features/containers/ui/run-container/command-preview'
import { parseDockerRun } from '@/features/containers/lib/docker-run-command'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'

type Props = {
  command: string
  onChange: (value: string) => void
  dirty: boolean
  onImport: (values: RunContainerFormValues) => void
  onRun: (values: RunContainerFormValues) => void
}

export function DockerCommandEditor({ command, onChange, dirty, onImport, onRun }: Props) {
  const { t } = useTranslation()
  const [confirm, setConfirm] = useState(false)
  const { values, error } = useMemo(() => {
    if (!command.trim()) return {}
    try {
      return { values: parseDockerRun(command) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }, [command])
  return (
    <form
      id="run-container-builder-form"
      className="@container grid h-full min-h-0 grid-rows-[minmax(0,1fr)_min(46%,13rem)] gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (values) onRun(values)
        else event.currentTarget.querySelector('textarea')?.focus()
      }}
    >
      <InputGroup className="min-h-0 overflow-hidden bg-muted/35">
        <InputGroupTextarea
          aria-label={t('ui.run.cliMode')}
          value={command}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="field-sizing-fixed min-h-0 [scrollbar-width:none] overflow-y-auto overscroll-contain p-4 font-mono text-sm leading-relaxed [&::-webkit-scrollbar]:hidden"
          placeholder="docker run -d --name web -p 8080:80 nginx:alpine"
          aria-invalid={!!error}
        />
        <InputGroupAddon align="block-end" className="shrink-0 justify-end text-foreground">
          <InputGroupButton
            type="button"
            size="sm"
            variant="outline"
            aria-disabled={!values}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!values) return
              if (dirty) setConfirm(true)
              else onImport(values)
            }}
          >
            <ListPlus />
            {t('ui.run.import')}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {error && (
        <p
          className="[scrollbar-width:none] overflow-y-auto text-sm break-words text-destructive [&::-webkit-scrollbar]:hidden"
          role="alert"
        >
          {error}
        </p>
      )}
      {values && (
        <>
          <CommandPreview values={values} />
          <ConfirmDialog
            open={confirm}
            onOpenChange={setConfirm}
            title={t('ui.run.replaceForm')}
            description={t('ui.run.replaceHint')}
            confirmText={t('ui.run.import')}
            onConfirm={() => onImport(values)}
          />
        </>
      )}
    </form>
  )
}
