import { useTranslation } from 'react-i18next'
import { commands } from '@/types/app-bindings'
import { appLogDir } from '@tauri-apps/api/path'
import { openPath } from '@tauri-apps/plugin-opener'
import { Bug, FolderOpen, Logs, Braces } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SettingsActionRow, SettingsGroup } from '@/pages/settings/settings-panel-shell'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/components/toast'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'

const LOG_LEVELS = ['off', 'error', 'warn', 'info', 'debug', 'trace'] as const
type LogLevel = (typeof LOG_LEVELS)[number]

const LOG_LEVEL_LABELS: Record<LogLevel, string> = {
  off: 'Off',
  error: 'Error',
  warn: 'Warn',
  info: 'Info',
  debug: 'Debug',
  trace: 'Trace',
}

type PendingAction = 'devtools' | 'logs' | 'log-level' | 'dependency-log-level'

export function DebugSettingsPanel() {
  const { t } = useTranslation()
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [logLevel, setLogLevel] = useState<LogLevel>('info')
  const [dependencyLogLevel, setDependencyLogLevel] = useState<LogLevel>('warn')

  useEffect(() => {
    let cancelled = false

    const load = (command: () => Promise<string>, apply: (level: LogLevel) => void, failedMessage: string) => {
      command()
        .then((level) => {
          if (!cancelled && level && isLogLevel(level)) apply(level)
        })
        .catch((error) => {
          toast.error(getErrorMessage(error, failedMessage), {
            description: getErrorDescription(error, failedMessage),
          })
        })
    }

    load(commands.getLogLevel, setLogLevel, t('ui.settings.debug.logLevel.toastLoadFailed'))
    load(
      commands.getDependencyLogLevel,
      setDependencyLogLevel,
      t('ui.settings.debug.dependencyLogLevel.toastLoadFailed')
    )

    return () => {
      cancelled = true
    }
  }, [t])

  const handleOpenDevtools = async () => {
    setPendingAction('devtools')
    try {
      await commands.openDevtools()
      toast.success(t('ui.settings.debug.devtools.toastOpened'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('ui.settings.debug.devtools.toastFailed')), {
        description: getErrorDescription(error, t('ui.settings.debug.devtools.toastFailed')),
      })
    } finally {
      setPendingAction(null)
    }
  }

  const handleOpenLogDir = async () => {
    setPendingAction('logs')
    try {
      const logDir = await appLogDir()
      await openPath(logDir)
      toast.success(t('ui.settings.debug.logs.toastOpened'), {
        description: logDir,
      })
    } catch (error) {
      toast.error(getErrorMessage(error, t('ui.settings.debug.logs.toastFailed')), {
        description: getErrorDescription(error, t('ui.settings.debug.logs.toastFailed')),
      })
    } finally {
      setPendingAction(null)
    }
  }

  const changeLogLevel = async (options: {
    level: string
    command: (level: string) => Promise<string>
    action: PendingAction
    current: LogLevel
    apply: (level: LogLevel) => void
    savedMessage: string
    failedMessage: string
  }) => {
    const { level, command, action, current, apply, savedMessage, failedMessage } = options
    if (!isLogLevel(level) || level === current) return

    apply(level)
    setPendingAction(action)
    try {
      const saved = await command(level)
      if (isLogLevel(saved)) apply(saved)
      toast.success(savedMessage)
    } catch (error) {
      apply(current)
      toast.error(getErrorMessage(error, failedMessage), {
        description: getErrorDescription(error, failedMessage),
      })
    } finally {
      setPendingAction(null)
    }
  }

  const handleLogLevelChange = (level: string) =>
    changeLogLevel({
      level,
      command: commands.updateLogLevel,
      action: 'log-level',
      current: logLevel,
      apply: setLogLevel,
      savedMessage: t('ui.settings.debug.logLevel.toastSaved'),
      failedMessage: t('ui.settings.debug.logLevel.toastSaveFailed'),
    })

  const handleDependencyLogLevelChange = (level: string) =>
    changeLogLevel({
      level,
      command: commands.updateDependencyLogLevel,
      action: 'dependency-log-level',
      current: dependencyLogLevel,
      apply: setDependencyLogLevel,
      savedMessage: t('ui.settings.debug.dependencyLogLevel.toastSaved'),
      failedMessage: t('ui.settings.debug.dependencyLogLevel.toastSaveFailed'),
    })

  return (
    <>
      <SettingsGroup>
        <SettingsActionRow
          icon={Logs}
          title={t('ui.settings.debug.logLevel.title')}
          description={t('ui.settings.debug.logLevel.description')}
          action={
            <LogLevelSelect
              label={t('ui.settings.debug.logLevel.title')}
              value={logLevel}
              onChange={handleLogLevelChange}
              disabled={pendingAction !== null}
            />
          }
        />

        <SettingsActionRow
          icon={Braces}
          title={t('ui.settings.debug.dependencyLogLevel.title')}
          description={t('ui.settings.debug.dependencyLogLevel.description')}
          action={
            <LogLevelSelect
              label={t('ui.settings.debug.dependencyLogLevel.title')}
              value={dependencyLogLevel}
              onChange={handleDependencyLogLevelChange}
              disabled={pendingAction !== null}
            />
          }
        />
      </SettingsGroup>
      <div className="grid gap-4 @lg:grid-cols-2">
        {(
          [
            [
              'devtools',
              Bug,
              t('ui.settings.debug.devtools.title'),
              t('ui.settings.debug.devtools.description'),
              t('ui.settings.debug.devtools.action'),
              handleOpenDevtools,
            ],
            [
              'logs',
              FolderOpen,
              t('ui.settings.debug.logs.title'),
              t('ui.settings.debug.logs.description'),
              t('ui.settings.debug.logs.action'),
              handleOpenLogDir,
            ],
          ] as const
        ).map(([key, Icon, title, description, action, run]) => (
          <section key={key} className="flex flex-col items-start rounded-xl border bg-card p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Icon className="size-4 text-muted-foreground" />
              {title}
            </h2>
            <p className="mt-2 mb-4 flex-1 text-xs leading-5 text-muted-foreground">{description}</p>
            <Button size="sm" variant="outline" onClick={() => void run()} disabled={pendingAction !== null}>
              {pendingAction === key ? t('ui.common.opening') : action}
            </Button>
          </section>
        ))}
      </div>
    </>
  )
}

function LogLevelSelect({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string
  value: LogLevel
  onChange: (level: string) => void
  disabled: boolean
}) {
  return (
    <ButtonGroup aria-label={label} className="max-w-full">
      {LOG_LEVELS.map((level) => (
        <Button
          key={level}
          size="sm"
          variant={level === value ? 'default' : 'outline'}
          disabled={disabled}
          aria-pressed={level === value}
          className="min-w-0 shrink px-1.5 font-mono text-xs @md:px-2.5"
          onClick={() => onChange(level)}
        >
          {LOG_LEVEL_LABELS[level]}
        </Button>
      ))}
    </ButtonGroup>
  )
}

function isLogLevel(value: string): value is LogLevel {
  return LOG_LEVELS.includes(value as LogLevel)
}
