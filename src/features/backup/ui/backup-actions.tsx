import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { save } from '@tauri-apps/plugin-dialog'
import { Archive, Download, FolderOpen, Loader2, TriangleAlert, Upload } from 'lucide-react'
import { APP_SETTINGS_STORAGE_KEY, DEFAULT_SETTINGS, useAppSettings, useTableSettings } from '@/app/settings-store'
import { useTheme } from '@/app/theme'
import { resetEnvironment } from '@/features/environments/api/use-environments'
import { qk } from '@/shared/api/query-keys'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { Expandable } from '@/shared/components/expandable'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'
import { pickFile } from '@/shared/lib/file-dialogs'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { PasswordInput } from '@/shared/components/password-input'
import { commands, type BackupCategory, type BackupConflictStrategy, type BackupPreview } from '@/types/app-bindings'

const categoryKeys = {
  environments: 'ui.backup.environments',
  registries: 'ui.backup.registries',
  git_repositories: 'ui.backup.repositories',
  notification_channels: 'ui.backup.channels',
  scheduled_jobs: 'ui.backup.jobs',
  network_settings: 'ui.backup.network',
  appstore_sources: 'ui.backup.sources',
  known_hosts: 'ui.backup.hosts',
  preferences: 'ui.backup.preferences',
} as const satisfies Record<BackupCategory, string>
const allCategories = Object.keys(categoryKeys) as BackupCategory[]
const filters = [{ name: 'Clover', extensions: ['clover-backup'] }]

type Mode = 'export' | 'import'

export function BackupActions({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const [{ mode, instance }, setDialog] = useState<{ mode?: Mode; instance: number }>({ instance: 0 })

  function openDialog(mode: Mode) {
    setDialog((current) => ({ mode, instance: current.instance + 1 }))
  }

  return (
    <>
      <Button variant="outline" disabled={disabled} onClick={() => openDialog('export')}>
        <Download />
        {t('ui.backup.export')}
      </Button>
      <Button variant="outline" disabled={disabled} onClick={() => openDialog('import')}>
        <Upload />
        {t('ui.backup.import')}
      </Button>
      <DialogPresence>
        {mode && <BackupDialog key={instance} mode={mode} close={() => setDialog({ instance })} />}
      </DialogPresence>
    </>
  )
}

function BackupDialog({ mode, close }: { mode: Mode; close: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const app = useAppSettings()
  const { tables } = useTableSettings()
  const fullSettings = { ...app.settings, tables }
  const { theme, setTheme } = useTheme()
  const [busy, setBusy] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [filePath, setFilePath] = useState('')
  const [preview, setPreview] = useState<BackupPreview>()
  const [categories, setCategories] = useState(allCategories)
  const [strategy, setStrategy] = useState<BackupConflictStrategy>('skip')
  const exporting = mode === 'export'
  // The provider persists defaults even on a fresh installation.
  const localPreferences =
    (theme ?? 'system') !== 'system' || JSON.stringify(fullSettings) !== JSON.stringify(DEFAULT_SETTINGS)
  const mismatch = exporting && confirmation !== passphrase
  const valid = exporting
    ? categories.length > 0 && Array.from(passphrase).length >= 8 && !mismatch
    : preview
      ? categories.length > 0
      : !!filePath && !!passphrase
  const title = t(exporting ? 'ui.backup.export' : 'ui.backup.import')

  async function chooseFile() {
    setBusy(true)
    try {
      const selected = await pickFile({ title: t('ui.backup.pick'), filters })
      if (selected) setFilePath(selected)
    } catch (error) {
      toastAppError(error)
    } finally {
      setBusy(false)
    }
  }

  function restorePreferences(prefs: Partial<Record<string, string>>) {
    const raw = prefs[APP_SETTINGS_STORAGE_KEY]
    if (raw) {
      try {
        app.restoreSettings(JSON.parse(raw))
      } catch {
        console.warn('Skipped invalid app settings in backup')
      }
    }
    const savedTheme = prefs['clover-theme']
    if (savedTheme === 'system' || savedTheme === 'dark' || savedTheme === 'light') setTheme(savedTheme)
  }

  async function submit() {
    if (busy || !valid) return
    setBusy(true)
    try {
      if (exporting) {
        const path = await save({ title, filters, defaultPath: 'Clover.clover-backup' })
        if (!path) return
        const result = await commands.exportConfigBackup({
          file_path: path,
          passphrase,
          categories,
          frontend_preferences: categories.includes('preferences')
            ? {
                [APP_SETTINGS_STORAGE_KEY]: JSON.stringify(fullSettings),
                'clover-theme': theme ?? 'system',
              }
            : {},
        })
        toast.success(t('ui.backup.exported', { total: result.exported }))
        void client.invalidateQueries({ queryKey: qk.activity() })
      } else if (!preview) {
        const data = await commands.previewConfigBackup(filePath, passphrase)
        setPreview(data)
        setCategories(data.categories.filter((row) => row.total > row.unavailable).map((row) => row.category))
        return
      } else {
        const skipPreferences = strategy === 'skip' && localPreferences && categories.includes('preferences')
        const result = await commands.importConfigBackup({
          file_path: filePath,
          passphrase,
          categories: skipPreferences ? categories.filter((category) => category !== 'preferences') : categories,
          strategy,
        })
        await Promise.all(result.overwritten_env_ids.map((id) => resetEnvironment(client, id)))
        const restored = new Set(result.imported_categories)
        const scopes = new Set<string>([qk.activity()[0]])
        if (restored.has('environments')) scopes.add(qk.environments()[0]).add(qk.portForwards()[0])
        if (restored.has('network_settings')) scopes.add(qk.networkSettings()[0])
        if (restored.has('registries')) scopes.add(qk.registries()[0])
        if (restored.has('git_repositories')) scopes.add(qk.gitRepositories()[0])
        if (restored.has('notification_channels')) scopes.add(qk.channels()[0])
        if (restored.has('scheduled_jobs')) scopes.add(qk.jobs()[0])
        if (restored.has('appstore_sources')) scopes.add(qk.appstoreSettings()[0])
        if (restored.has('known_hosts')) scopes.add(qk.knownHosts()[0])
        if (restored.has('preferences')) scopes.add(qk.desktopSettings()[0])
        void client.invalidateQueries({
          predicate: ({ queryKey: key }) => {
            if (key[0] !== 'environment') return scopes.has(String(key[0]))
            if (restored.has('git_repositories') && key[2] === 'stacks') return true
            return restored.has('registries') && key[2] === 'images' && key[3] === 'updates'
          },
        })
        if (!skipPreferences && result.frontend_preferences) restorePreferences(result.frontend_preferences)
        toast.success(
          t('ui.backup.imported', { imported: result.imported, skipped: result.skipped + Number(skipPreferences) })
        )
      }
      close()
    } catch (error) {
      toastAppError(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      disableClose={busy}
      title={title}
      icon={Archive}
      widthClassName="w-[min(540px,95vw)]"
      animateHeight={false}
      footer={
        <div className="flex justify-end gap-2">
          {preview && (
            <Button className="mr-auto" variant="ghost" disabled={busy} onClick={() => setPreview(undefined)}>
              {t('ui.common.back')}
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button
            variant={preview && strategy === 'overwrite' ? 'destructive' : 'default'}
            disabled={!valid || busy}
            type="submit"
            form="config-backup"
          >
            {busy && <Loader2 className="animate-spin" />}
            {exporting || preview ? title : t('ui.backup.preview')}
          </Button>
        </div>
      }
    >
      <form
        id="config-backup"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset
          key={preview ? 'preview' : 'setup'}
          disabled={busy}
          className="motion-enter grid min-w-0 gap-4 text-sm"
        >
          {!exporting && !preview && (
            <div className="flex min-w-0 items-center gap-2">
              <Button type="button" variant="outline" onClick={chooseFile}>
                <FolderOpen />
                {t('ui.backup.pick')}
              </Button>
              <span title={filePath} className="truncate font-mono text-xs text-muted-foreground">
                {filePath.split(/[\\/]/).pop()}
              </span>
            </div>
          )}
          {(exporting || preview) && (
            <div className={preview ? 'divide-y' : 'grid gap-3 sm:grid-cols-2'}>
              {allCategories.map((category) => {
                const row = preview?.categories.find((entry) => entry.category === category)
                if (preview && !row) return null
                const disabled = row && row.total === row.unavailable
                return (
                  <label key={category} className="flex items-center gap-2 has-disabled:opacity-50">
                    <Checkbox
                      checked={categories.includes(category)}
                      disabled={busy || disabled}
                      onCheckedChange={(checked) =>
                        setCategories((current) =>
                          checked ? [...current, category] : current.filter((item) => item !== category)
                        )
                      }
                    />
                    {t(categoryKeys[category])}
                    {row && (
                      <span className="ml-auto py-2 text-xs text-muted-foreground tabular-nums">
                        {t('ui.backup.stats', {
                          total: row.total,
                          conflicts: category === 'preferences' && localPreferences ? 1 : row.conflicts,
                        })}
                      </span>
                    )}
                  </label>
                )
              })}
            </div>
          )}
          {preview ? (
            <>
              {(preview.categories.some((row) => row.unavailable > 0) ||
                (categories.includes('scheduled_jobs') && !categories.includes('environments'))) && (
                <p className="text-xs text-muted-foreground">{t('ui.backup.unavailable')}</p>
              )}
              <div className="flex items-center justify-between gap-3">
                {t('ui.backup.strategy')}
                <SegmentedControl<BackupConflictStrategy>
                  aria-label={t('ui.backup.strategy')}
                  options={[
                    { value: 'skip', label: t('ui.backup.skip') },
                    { value: 'overwrite', label: t('ui.backup.overwrite') },
                  ]}
                  value={strategy}
                  onValueChange={setStrategy}
                  disabled={busy}
                />
              </div>
              <Expandable open={strategy === 'overwrite'}>
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive"
                >
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{t('ui.backup.overwriteWarning')}</span>
                </div>
              </Expandable>
            </>
          ) : (
            <>
              <PasswordInput
                label={t('ui.backup.passphrase')}
                placeholder={t('ui.backup.passphrase')}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              {exporting && (
                <>
                  <PasswordInput
                    label={t('ui.backup.confirm')}
                    placeholder={t('ui.backup.confirm')}
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                  />
                  {mismatch && confirmation ? (
                    <p role="alert" className="text-xs text-destructive">
                      {t('ui.backup.mismatch')}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{t('ui.backup.hint')}</p>
                  )}
                </>
              )}
            </>
          )}
        </fieldset>
      </form>
    </StandardDialog>
  )
}
