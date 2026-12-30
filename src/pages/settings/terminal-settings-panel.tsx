import { useEffect, useId, useMemo, useState } from 'react'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Terminal } from 'lucide-react'
import {
  MAX_TERMINAL_SCROLLBACK,
  useAppSettings,
  type TerminalFrontend,
  type TerminalThemeName,
  type AppSettingsContextValue,
} from '@/app/settings-store'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import type { ITheme } from '@xterm/xterm'
import { getLoadedXtermTheme, loadAllXtermThemes, useXtermTheme } from '@/themes/xtermjs'
import {
  ensureSourceCodePro,
  GEIST_MONO,
  SOURCE_CODE_PRO,
  terminalFontFallback,
  terminalFontFamily,
} from '@/themes/xtermjs/fonts'
import { XTERM_THEME_NAMES } from '@/themes/xtermjs/names'
import { Input } from '@/shared/ui/input'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { FilterSelect, toast } from '@/shared/components'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/shared/ui/combobox'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/lib/utils'

type TerminalSettings = AppSettingsContextValue['settings']['terminal']

const cursorShapes = { block: 'h-[1em] w-[0.6em]', underline: 'h-[2px] w-[0.6em]', bar: 'h-[1em] w-[2px]' }

const cursorLabels = {
  block: 'ui.settings.terminal.cursorStyle.block',
  underline: 'ui.settings.terminal.cursorStyle.underline',
  bar: 'ui.settings.terminal.cursorStyle.bar',
} as const

function TerminalPreview({ settings }: { settings: TerminalSettings }) {
  const { theme, fontFamily, fontSize, lineHeight, ligatures, cursorBlink, cursorStyle } = settings
  const colors = useXtermTheme(theme)
  const { t } = useTranslation()
  return (
    <div
      className="overflow-hidden rounded-xl border"
      style={{ backgroundColor: colors.background, color: colors.foreground }}
    >
      <div className="flex items-center gap-2 border-b border-current/10 px-4 py-2.5 text-xs">
        <Terminal className="size-4" />
        {t('ui.settings.terminal.preview')}
        <span className="ml-auto truncate opacity-80">{formatThemeName(theme)}</span>
        <div className="flex shrink-0 gap-1" aria-hidden>
          {[colors.red, colors.yellow, colors.green, colors.cyan, colors.blue, colors.magenta].map((color, i) => (
            <span key={i} className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />
          ))}
        </div>
      </div>
      <div
        className="max-h-52 overflow-auto px-4 py-3 font-mono whitespace-nowrap select-text"
        aria-hidden
        style={{
          fontFamily: terminalFontFamily(fontFamily, settings.fallbackFont),
          fontSize,
          lineHeight: 1.3 * (1 + lineHeight),
          fontVariantLigatures: ligatures ? 'normal' : 'none',
        }}
      >
        <div>
          <span style={{ color: colors.green }}>clover</span> <span style={{ color: colors.blue }}>~/app</span> $ docker
          compose ps
        </div>
        <div>
          web-1&nbsp;&nbsp; <span style={{ color: colors.green }}>Running</span>&nbsp;&nbsp;{' '}
          <span style={{ color: colors.cyan }}>8080 -&gt; 80/tcp</span>
        </div>
        <div>
          <span style={{ color: colors.green }}>clover</span> <span style={{ color: colors.blue }}>~/app</span> ${' '}
          <span
            className={cn('inline-block', cursorShapes[cursorStyle], cursorBlink && 'motion-safe:animate-pulse')}
            style={{ backgroundColor: colors.cursor }}
          />
        </div>
      </div>
    </div>
  )
}

function FontField({
  label,
  description,
  inputDescription,
  placeholder,
  value,
  fonts,
  onChange,
}: {
  label: string
  description: string
  inputDescription?: string
  placeholder: string
  value: string
  fonts: string[]
  onChange: (font: string) => void
}) {
  const descriptionId = useId()
  const [draft, setDraft] = useState<string>()
  function commit(font: string) {
    setDraft(undefined)
    if (font.trim() !== value) onChange(font.trim())
  }
  return (
    <div className="min-w-0 space-y-2">
      <h2 className="text-sm font-medium" title={description}>
        {label}
      </h2>
      <Autocomplete.Root
        items={fonts}
        value={draft ?? value}
        filter={draft === undefined ? null : undefined}
        openOnInputClick
        onValueChange={(font, details) => {
          if (details.reason === 'item-press') commit(font)
          else setDraft(font)
        }}
      >
        <ComboboxInput
          className="w-full"
          aria-label={label}
          aria-describedby={inputDescription ? descriptionId : undefined}
          placeholder={placeholder}
          onBlur={(event) => commit(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') setDraft(undefined)
            if (event.key === 'Enter' && !event.currentTarget.getAttribute('aria-activedescendant')) {
              event.currentTarget.blur()
            }
          }}
        />
        <ComboboxContent className="data-empty:hidden">
          <ComboboxList>
            {(option: string) => (
              <ComboboxItem key={option} value={option}>
                <span className="truncate">{option}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Autocomplete.Root>
      {inputDescription && (
        <p id={descriptionId} role="status" className="text-xs wrap-anywhere text-muted-foreground">
          {inputDescription}
        </p>
      )}
    </div>
  )
}

function NumberField({
  label,
  placeholder,
  value,
  step = 1,
  min = 0,
  max,
  onChange,
}: {
  label: string
  placeholder: string
  value: number
  step?: number
  min?: number
  max: number
  onChange: (next: number) => void
}) {
  const { t } = useTranslation()
  const errorId = useId()
  const [draft, setDraft] = useState<string>()
  const [error, setError] = useState<string>()
  const rangeMessage = t('ui.validation.numberRange', { min, max })

  function parseValid(raw: string): number | null {
    if (!raw.trim()) return null
    const next = Number(raw)
    if (!Number.isFinite(next) || next < min || next > max) return null
    return next
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Input
        type="number"
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        className="w-28 max-w-full text-sm tabular-nums"
        inputMode={step === 1 ? 'numeric' : 'decimal'}
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(event) => {
          const nextRaw = event.currentTarget.value
          setDraft(nextRaw)
          if (!nextRaw.trim() || parseValid(nextRaw) !== null) setError(undefined)
          else setError(rangeMessage)
        }}
        onBlur={() => {
          if (draft === undefined) return
          const valid = parseValid(draft)
          if (valid !== null) {
            if (valid !== value) onChange(valid)
            setDraft(undefined)
            setError(undefined)
          } else if (!draft.trim()) {
            setDraft(undefined)
            setError(undefined)
          } else {
            setError(rangeMessage)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            setDraft(undefined)
            setError(undefined)
          }
        }}
      />
      {error && (
        <p id={errorId} role="alert" className="text-right text-xs font-normal text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function TerminalSettingsPanel() {
  const { t } = useTranslation()
  const {
    settings: { terminal },
    updateTerminalSettings: update,
    resetTerminalSettings,
  } = useAppSettings()
  const { data: fonts } = useQuery({
    queryKey: qk.systemFonts(),
    queryFn: () => commands.listSystemFonts(),
    staleTime: Infinity,
  })
  useEffect(() => {
    void ensureSourceCodePro()
  }, [])
  const [themeSwatches, setThemeSwatches] = useState<Record<string, ITheme>>({})
  const { frontend, theme, scrollback, ligatures, fontFamily, fontSize, cursorStyle, cursorBlink, lineHeight } =
    terminal
  const fontChoices = Array.from(new Set([GEIST_MONO, SOURCE_CODE_PRO, ...(fonts ?? [])]))
  const fallback = useMemo(
    () => fonts && terminalFontFallback(fontFamily, terminal.fallbackFont, fonts),
    [fontFamily, terminal.fallbackFont, fonts]
  )
  return (
    <>
      <TerminalPreview settings={terminal} />
      <SettingsGroup>
        <div className="grid gap-4 p-4 @lg:grid-cols-2">
          <div className="min-w-0 space-y-2 @lg:col-span-2">
            <h2 className="text-sm font-medium" title={t('ui.settings.terminal.theme.description')}>
              {t('ui.settings.terminal.theme.title')}
            </h2>
            <Combobox
              items={XTERM_THEME_NAMES}
              value={theme}
              onOpenChange={(open) => {
                if (open) void loadAllXtermThemes().then(setThemeSwatches)
              }}
              onValueChange={(value) => {
                if (value) update({ theme: value as TerminalThemeName })
              }}
              itemToStringLabel={(value: TerminalThemeName) => formatThemeName(value)}
            >
              <ComboboxInput
                aria-label={t('ui.settings.terminal.theme.title')}
                className="w-full"
                placeholder={t('ui.settings.terminal.theme.searchPlaceholder')}
              />
              <ComboboxContent>
                <ComboboxEmpty>{t('ui.common.noMatch')}</ComboboxEmpty>
                <ComboboxList>
                  {(option: TerminalThemeName) => {
                    const colors = themeSwatches[option] ?? getLoadedXtermTheme(option)
                    return (
                      <ComboboxItem key={option} value={option}>
                        <div className="flex min-w-0 items-center gap-1">
                          {colors &&
                            [colors.background, colors.foreground, colors.red, colors.blue].map((color, i) => (
                              <span
                                key={i}
                                className="size-3 shrink-0 rounded-sm border border-black/10"
                                style={{ backgroundColor: color }}
                              />
                            ))}
                          <span className={cn('truncate', colors && 'ml-1')}>{formatThemeName(option)}</span>
                        </div>
                      </ComboboxItem>
                    )
                  }}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          </div>
          <FontField
            label={t('ui.settings.terminal.fontFamily.title')}
            description={t('ui.settings.terminal.fontFamily.description')}
            inputDescription={fallback ? t('ui.settings.terminal.fontFamily.fallback', fallback) : undefined}
            placeholder={t('ui.settings.terminal.fontFamily.searchPlaceholder')}
            fonts={fontChoices}
            value={fontFamily}
            onChange={(fontFamily) => update({ fontFamily })}
          />
          <FontField
            label={t('ui.settings.terminal.fallbackFont.title')}
            description={t('ui.settings.terminal.fallbackFont.description')}
            placeholder={SOURCE_CODE_PRO}
            fonts={fontChoices}
            value={terminal.fallbackFont ?? ''}
            onChange={(fallbackFont) => update({ fallbackFont })}
          />
        </div>
        <div className="grid gap-4 p-4 @lg:grid-cols-2">
          <label
            className="flex items-center justify-between gap-2 text-sm font-medium"
            title={t('ui.settings.terminal.fontSize.description')}
          >
            {t('ui.settings.terminal.fontSize.title')}
            <NumberField
              label={t('ui.settings.terminal.fontSize.title')}
              placeholder="14"
              value={fontSize}
              min={8}
              max={50}
              onChange={(fontSize) => update({ fontSize })}
            />
          </label>
          <label
            className="flex items-center justify-between gap-2 text-sm font-medium"
            title={t('ui.settings.terminal.lineHeight.description')}
          >
            {t('ui.settings.terminal.lineHeight.title')}
            <NumberField
              label={t('ui.settings.terminal.lineHeight.title')}
              placeholder="0.2"
              value={lineHeight}
              step={0.1}
              min={0}
              max={2}
              onChange={(lineHeight) => update({ lineHeight })}
            />
          </label>
        </div>
        <SettingsActionRow
          title={t('ui.settings.terminal.ligatures.title')}
          description={t('ui.settings.terminal.ligatures.description')}
          action={
            <Switch
              aria-label={t('ui.settings.terminal.ligatures.title')}
              checked={ligatures}
              onCheckedChange={(ligatures) => update({ ligatures })}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          title={t('ui.settings.terminal.cursorStyle.title')}
          description={t('ui.settings.terminal.cursorStyle.description')}
          action={
            <SegmentedControl
              aria-label={t('ui.settings.terminal.cursorStyle.title')}
              value={cursorStyle}
              onValueChange={(cursorStyle) => update({ cursorStyle })}
              options={(['block', 'underline', 'bar'] as const).map((value) => ({
                value,
                label: (
                  <>
                    <span aria-hidden className="flex h-3 w-2 items-end justify-center">
                      <span className={cn('bg-current', cursorShapes[value])} />
                    </span>
                    {t(cursorLabels[value])}
                  </>
                ),
              }))}
            />
          }
        />
        <SettingsActionRow
          title={t('ui.settings.terminal.cursorBlink.title')}
          action={
            <Switch
              aria-label={t('ui.settings.terminal.cursorBlink.title')}
              checked={cursorBlink}
              onCheckedChange={(cursorBlink) => update({ cursorBlink })}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          title={t('ui.settings.terminal.frontend.title')}
          description={t('ui.settings.terminal.frontend.description')}
          action={
            <FilterSelect
              size="default"
              className="w-48 max-w-full"
              label={t('ui.settings.terminal.frontend.title')}
              value={frontend}
              onValueChange={(value) => update({ frontend: value as TerminalFrontend })}
              options={[
                { value: 'xterm-webgl', label: 'WebGL' },
                { value: 'xterm-dom', label: 'DOM' },
              ]}
            />
          }
        />
        <SettingsActionRow
          title={t('ui.settings.terminal.scrollback.title')}
          description={t('ui.settings.terminal.scrollback.description')}
          action={
            <NumberField
              label={t('ui.settings.terminal.scrollback.title')}
              placeholder="25000"
              value={scrollback}
              min={0}
              max={MAX_TERMINAL_SCROLLBACK}
              onChange={(scrollback) => update({ scrollback })}
            />
          }
        />
      </SettingsGroup>
      <SettingsResetCard
        description={t('ui.settings.terminal.resetDesc')}
        onReset={() => {
          resetTerminalSettings()
          toast.success(t('ui.settings.terminal.toast.reset'))
        }}
      />
    </>
  )
}

function formatThemeName(name: string) {
  return name.split('_').join(' ')
}
