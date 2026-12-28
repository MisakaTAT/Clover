import { Trans, useTranslation } from 'react-i18next'
import { APP_NAME, APP_VERSION, REPOSITORY_URL } from '@/shared/lib/app-info'
import { openUrl } from '@tauri-apps/plugin-opener'
import { ArrowUpRight, BookOpen, Code2, Globe, MessageSquare, Users } from 'lucide-react'
import appIcon from '/src-tauri/icons/128x128@2x.png'
import { Button } from '@/shared/ui/button'
import { toastAppError } from '@/shared/lib/errors'
import { surfaceCard } from '@/shared/styles/variants'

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
  const openExternal = async (href: string) => {
    try {
      await openUrl(href)
    } catch (error) {
      toastAppError(error, t('ui.settings.about.toastOpenLinkFailed'))
    }
  }

  return (
    <>
      <section className={`flex flex-col items-center px-5 py-7 text-center ${surfaceCard}`}>
        <img src={appIcon} alt="" className="size-20" />
        <h2 className="mt-2 text-xl font-semibold tracking-tight">{APP_NAME}</h2>
        <span className="mt-1.5 rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground select-text">
          {APP_VERSION}
        </span>
        <p className="mt-3 max-w-[30rem] text-sm leading-6 text-balance text-muted-foreground">
          {t('ui.settings.about.description')}
        </p>
        <Button
          variant="outline"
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
            className={`group flex cursor-pointer items-center gap-3 p-4 text-left transition-colors hover:border-primary/40 focus-visible:outline-ring ${surfaceCard}`}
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
      <footer className="mt-auto text-center text-xs text-muted-foreground">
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
      </footer>
    </>
  )
}
