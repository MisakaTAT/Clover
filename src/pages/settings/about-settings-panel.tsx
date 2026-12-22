import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { APP_NAME, REPOSITORY_URL, getAppInfo } from '@/shared/lib/app-info'
import { openUrl } from '@tauri-apps/plugin-opener'
import { ArrowUpRight, BookOpen, Code2, Globe, MessageSquare, Users } from 'lucide-react'
import appIcon from '/src-tauri/icons/128x128@2x.png'
import { Button } from '@/shared/ui/button'
import { toast } from '@/shared/components/toast'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'

interface AppMetadata {
  name: string
  version: string
}

const ABOUT_ACTIONS = [
  {
    icon: BookOpen,
    labelKey: 'ui.settings.about.releaseNotes',
    descKey: 'ui.settings.about.releaseNotesDesc',
    href: REPOSITORY_URL + '/releases',
  },
  {
    icon: MessageSquare,
    labelKey: 'ui.settings.about.feedback',
    descKey: 'ui.settings.about.feedbackDesc',
    href: REPOSITORY_URL + '/issues',
  },
  {
    icon: Code2,
    labelKey: 'ui.settings.about.sourceCode',
    descKey: 'ui.settings.about.sourceCodeDesc',
    href: REPOSITORY_URL,
  },
  {
    icon: Users,
    labelKey: 'ui.settings.about.contributors',
    descKey: 'ui.settings.about.contributorsDesc',
    href: REPOSITORY_URL + '/graphs/contributors',
  },
] as const

const AUTHOR = 'MisakaTAT'
const AUTHOR_URL = 'https://github.com/MisakaTAT'

export function AboutSettingsPanel() {
  const { t } = useTranslation()
  const startYear = 2026
  const currentYear = new Date().getFullYear()
  const copyrightYears = currentYear > startYear ? `${startYear}-${currentYear}` : String(startYear)
  const [appMetadata, setAppMetadata] = useState<AppMetadata | null>(null)

  useEffect(() => {
    let cancelled = false

    void getAppInfo()
      .then((metadata) => {
        if (cancelled) return
        setAppMetadata(metadata)
      })
      .catch((error) => {
        if (cancelled) return
        toast.error(getErrorMessage(error, t('ui.settings.about.toastMetadataFailed')), {
          description: getErrorDescription(error, t('ui.settings.about.toastMetadataFailed')),
        })
      })

    return () => {
      cancelled = true
    }
  }, [t])

  const openExternal = async (href: string) => {
    try {
      await openUrl(href)
    } catch (error) {
      toast.error(getErrorMessage(error, t('ui.settings.about.toastOpenLinkFailed')), {
        description: getErrorDescription(error),
      })
    }
  }

  return (
    <>
      <section className="flex flex-col items-center rounded-xl border bg-card px-5 py-7 text-center">
        <img src={appIcon} alt="" className="size-20" />
        <h2 className="mt-2 text-xl font-semibold tracking-tight">{appMetadata?.name ?? APP_NAME}</h2>
        {appMetadata && (
          <span className="mt-1.5 rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground select-text">
            {appMetadata.version}
          </span>
        )}
        <p className="mt-3 max-w-md text-sm leading-6 text-balance text-muted-foreground">
          {t('ui.settings.about.description')}
        </p>
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          title={t('ui.settings.about.websiteDesc')}
          onClick={() => void openExternal(REPOSITORY_URL)}
        >
          <Globe />
          {t('ui.settings.about.website')}
          <ArrowUpRight />
        </Button>
      </section>
      <div className="grid gap-3 @lg:grid-cols-2">
        {ABOUT_ACTIONS.map(({ labelKey, descKey, href, icon: Icon }) => (
          <button
            key={labelKey}
            type="button"
            onClick={() => void openExternal(href)}
            className="group flex cursor-pointer items-center gap-3 rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/40 focus-visible:outline-ring"
          >
            <Icon className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t(labelKey)}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{t(descKey)}</span>
            </span>
            <ArrowUpRight className="size-4 text-muted-foreground group-hover:text-primary" />
          </button>
        ))}
      </div>
      <p className="text-center text-xs text-muted-foreground">
        <Trans
          i18nKey="ui.settings.about.copyright"
          values={{ years: copyrightYears, author: AUTHOR }}
          components={[
            <button
              key="author"
              type="button"
              className="text-foreground underline-offset-4 hover:underline"
              onClick={() => void openExternal(AUTHOR_URL)}
            />,
          ]}
        />
      </p>
    </>
  )
}
