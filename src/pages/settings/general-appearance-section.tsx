import { useTranslation } from 'react-i18next'
import { Check, Languages, Palette } from 'lucide-react'
import { LANGUAGE_LABELS, SUPPORTED_LANGUAGES, type LanguageSetting } from '@/app/i18n'
import { useAppSettings } from '@/app/settings-store'
import { runThemeTransition, useTheme } from '@/app/theme'
import { SettingsActionRow, SettingsGroup } from '@/pages/settings/settings-panel-shell'
import { FilterSelect } from '@/shared/components'
import { cn } from '@/shared/lib/utils'

const THEME_OPTIONS = [
  { value: 'system', labelKey: 'ui.settings.general.theme.system', descKey: 'ui.settings.general.theme.systemDesc' },
  { value: 'light', labelKey: 'ui.settings.general.theme.light', descKey: 'ui.settings.general.theme.lightDesc' },
  { value: 'dark', labelKey: 'ui.settings.general.theme.dark', descKey: 'ui.settings.general.theme.darkDesc' },
] as const

function ThemePreview({ theme }: { theme: (typeof THEME_OPTIONS)[number]['value'] }) {
  return (
    <div
      aria-hidden
      className="relative aspect-[16/10] overflow-hidden rounded-md border border-black/10 dark:border-white/10"
    >
      {(['light', 'dark'] as const).map((mode) => (
        <div
          key={mode}
          hidden={theme !== 'system' && theme !== mode}
          style={{
            clipPath: theme === 'system' && mode === 'dark' ? 'polygon(55% 0,100% 0,100% 100%,45% 100%)' : undefined,
          }}
          className={cn(
            'absolute inset-0 flex',
            mode === 'dark' ? 'bg-zinc-900 text-zinc-100' : 'bg-white text-slate-800'
          )}
        >
          <div className="flex w-[14%] flex-col items-center gap-1 bg-current/10 py-1.5">
            <span className="size-1.5 rounded-xs bg-blue-500" />
            <span className="size-1 rounded-xs bg-current/30" />
            <span className="size-1 rounded-xs bg-current/30" />
          </div>
          <div className="hidden w-[25%] space-y-1 bg-current/5 px-1 py-2 @sm:block">
            <div className="h-1 w-2/3 rounded-full bg-current/30" />
            <div className="h-1.5 rounded-xs bg-blue-500/25" />
            <div className="h-1 w-3/4 rounded-full bg-current/15" />
          </div>
          <div className="flex flex-1 flex-col gap-1 p-1.5">
            <div className="flex items-center justify-between">
              <div className="h-1 w-2/5 rounded bg-current/60" />
              <div className="h-1.5 w-1/5 rounded-xs bg-blue-500" />
            </div>
            {[1, 2].map((i) => (
              <div key={i} className="flex flex-1 items-center gap-1 rounded-xs border border-current/10 px-1">
                <div className="size-1 rounded-full bg-emerald-500" />
                <div className="h-1 w-1/2 rounded bg-current/20" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function GeneralAppearanceSection() {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const { settings, updateLanguage } = useAppSettings()
  const activeTheme = THEME_OPTIONS.find((option) => option.value === theme) ?? THEME_OPTIONS[0]

  return (
    <SettingsGroup>
      <div className="flex flex-col gap-3 px-4 py-3.5 @2xl:flex-row @2xl:items-center @2xl:justify-between @2xl:gap-6">
        <div className="flex min-w-0 items-center gap-3">
          <Palette aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h2 className="text-sm font-medium">{t('ui.settings.general.theme.title')}</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t(activeTheme.descKey)}</p>
          </div>
        </div>
        <div className="grid w-full shrink-0 grid-cols-3 gap-2.5 @2xl:w-[27rem]">
          {THEME_OPTIONS.map((option) => {
            const active = theme === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                title={t(option.descKey)}
                className={cn(
                  'min-w-0 cursor-pointer rounded-lg border p-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'hover:border-primary/50 hover:bg-muted/30'
                )}
                onClick={(event) => {
                  if (active) return
                  runThemeTransition(event.currentTarget, () => setTheme(option.value))
                }}
              >
                <ThemePreview theme={option.value} />
                <span className="mt-1.5 flex items-center justify-between gap-1 px-0.5 text-xs font-medium">
                  <span className={cn('truncate', active && 'text-primary')}>{t(option.labelKey)}</span>
                  <span
                    className={cn(
                      'flex size-3.5 shrink-0 items-center justify-center rounded-full border',
                      active ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
                    )}
                  >
                    {active && <Check className="size-2.5" strokeWidth={3} />}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
      <SettingsActionRow
        icon={Languages}
        title={t('ui.settings.general.language.title')}
        description={t('ui.settings.general.language.description')}
        action={
          <FilterSelect
            size="default"
            className="w-48 max-w-full"
            label={t('ui.settings.general.language.title')}
            value={settings.language}
            onValueChange={(value) => updateLanguage(value as LanguageSetting)}
            options={[
              { value: 'system', label: t('ui.settings.general.language.system') },
              ...SUPPORTED_LANGUAGES.map((value) => ({ value, label: LANGUAGE_LABELS[value] })),
            ]}
          />
        }
      />
    </SettingsGroup>
  )
}
