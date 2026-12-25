import { useTranslation } from 'react-i18next'
import { commands } from '@/types/app-bindings'
import { appLogDir } from '@tauri-apps/api/path'
import { openPath } from '@tauri-apps/plugin-opener'
import { Bug, FolderOpen, Logs, Braces } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import { toastAppError } from '@/shared/lib/errors'
import { toast } from '@/shared/components/toast'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/components/segmented-control'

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

const LOG_LEVEL_OPTIONS = LOG_LEVELS.map((value) => ({ value, label: LOG_LEVEL_LABELS[value] }))
const DEFAULT_LOG_LEVEL = 'info'
const DEFAULT_DEPENDENCY_LOG_LEVEL = 'warn'
type PendingAction = 'load' | 'devtools' | 'logs' | 'log-level' | 'dependency-log-level' | 'reset'

export function DebugSettingsPanel() {
  const { t } = useTranslation()
  const [pendingAction, setPendingAction] = useState<PendingAction | null>('load')
  const [logLevel, setLogLevel] = useState<LogLevel>(DEFAULT_LOG_LEVEL)
  const [dependencyLogLevel, setDependencyLogLevel] = useState<LogLevel>(DEFAULT_DEPENDENCY_LOG_LEVEL)

  useEffect(() => {
    let cancelled = false

    const load = (command: () => Promise<string>, apply: (level: LogLevel) => void, failedMessage: string) => {
      return command()
        .then((level) => {
          if (!cancelled && isLogLevel(level)) apply(level)
        })
        .catch((error) => {
          if (!cancelled) toastAppError(error, failedMessage)
        })
    }

    void Promise.all([
      load(commands.getLogLevel, setLogLevel, t('ui.settings.debug.logLevel.toastLoadFailed')),
      load(
        commands.getDependencyLogLevel,
        setDependencyLogLevel,
        t('ui.settings.debug.dependencyLogLevel.toastLoadFailed')
      ),
    ]).then(() => {
      if (!cancelled) setPendingAction(null)
    })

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
      toastAppError(error, t('ui.settings.debug.devtools.toastFailed'))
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
      toastAppError(error, t('ui.settings.debug.logs.toastFailed'))
    } finally {
      setPendingAction(null)
    }
  }

  const changeLogLevel = async (options: {
    level: LogLevel
    command: (level: LogLevel) => Promise<string>
    action: PendingAction
    current: LogLevel
    apply: (level: LogLevel) => void
    savedMessage: string
    failedMessage: string
  }) => {
    const { level, command, action, current, apply, savedMessage, failedMessage } = options
    if (level === current) return

    apply(level)
    setPendingAction(action)
    try {
      const saved = await command(level)
      if (isLogLevel(saved)) apply(saved)
      toast.success(savedMessage)
    } catch (error) {
      apply(current)
      toastAppError(error, failedMessage)
    } finally {
      setPendingAction(null)
    }
  }

  const handleLogLevelChange = (level: LogLevel) =>
    changeLogLevel({
      level,
      command: commands.updateLogLevel,
      action: 'log-level',
      current: logLevel,
      apply: setLogLevel,
      savedMessage: t('ui.settings.debug.logLevel.toastSaved'),
      failedMessage: t('ui.settings.debug.logLevel.toastSaveFailed'),
    })

  const handleDependencyLogLevelChange = (level: LogLevel) =>
    changeLogLevel({
      level,
      command: commands.updateDependencyLogLevel,
      action: 'dependency-log-level',
      current: dependencyLogLevel,
      apply: setDependencyLogLevel,
      savedMessage: t('ui.settings.debug.dependencyLogLevel.toastSaved'),
      failedMessage: t('ui.settings.debug.dependencyLogLevel.toastSaveFailed'),
    })

  const resetLogLevels = async () => {
    setPendingAction('reset')
    let failedMessage = t('ui.settings.debug.logLevel.toastSaveFailed')
    try {
      await commands.updateLogLevel(DEFAULT_LOG_LEVEL)
      setLogLevel(DEFAULT_LOG_LEVEL)
      failedMessage = t('ui.settings.debug.dependencyLogLevel.toastSaveFailed')
      await commands.updateDependencyLogLevel(DEFAULT_DEPENDENCY_LOG_LEVEL)
      setDependencyLogLevel(DEFAULT_DEPENDENCY_LOG_LEVEL)
      toast.success(t('ui.settings.debug.toastReset'))
    } catch (error) {
      toastAppError(error, failedMessage)
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <>
      <SettingsGroup>
        <SettingsActionRow
          icon={Logs}
          title={t('ui.settings.debug.logLevel.title')}
          description={t('ui.settings.debug.logLevel.description')}
          action={
            <SegmentedControl
              aria-label={t('ui.settings.debug.logLevel.title')}
              className="font-mono"
              options={LOG_LEVEL_OPTIONS}
              value={logLevel}
              onValueChange={handleLogLevelChange}
              disabled={pendingAction !== null}
            />
          }
        />

        <SettingsActionRow
          icon={Braces}
          title={t('ui.settings.debug.dependencyLogLevel.title')}
          description={t('ui.settings.debug.dependencyLogLevel.description')}
          action={
            <SegmentedControl
              aria-label={t('ui.settings.debug.dependencyLogLevel.title')}
              className="font-mono"
              options={LOG_LEVEL_OPTIONS}
              value={dependencyLogLevel}
              onValueChange={handleDependencyLogLevelChange}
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
      <SettingsResetCard
        description={t('ui.settings.debug.resetDesc')}
        disabled={pendingAction !== null}
        onReset={() => void resetLogLevels()}
      />
    </>
  )
}

function isLogLevel(value: string): value is LogLevel {
  return LOG_LEVELS.includes(value as LogLevel)
}
