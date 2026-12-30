import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from '@/app/i18n/locales/en.json'
import { commands } from '@/types/app-bindings'

export const SUPPORTED_LANGUAGES = ['zh-CN', 'en', 'ja'] as const
type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

/** 'system' 表示跟随系统，实际语言在运行时由 resolveLanguage 解析。 */
export type LanguageSetting = SupportedLanguage | 'system'

const FALLBACK_LANGUAGE: SupportedLanguage = 'en'

/** 语言选择器里的自称名，用各语言自己的写法，不随界面语言变化。 */
export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  'zh-CN': '简体中文',
  en: 'English',
  ja: '日本語',
}

const localeLoaders: Partial<Record<SupportedLanguage, () => Promise<{ default: Record<string, unknown> }>>> = {
  'zh-CN': () => import('@/app/i18n/locales/zh-CN.json'),
  ja: () => import('@/app/i18n/locales/ja.json'),
}

const resources = {
  en: { translation: en },
} as const

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === 'string' && SUPPORTED_LANGUAGES.includes(value as SupportedLanguage)
}

/**
 * 把 navigator.languages 里的 BCP 47 标签映射到支持的语言。
 */
function detectSystemLanguage(): SupportedLanguage {
  const candidates = navigator.languages

  for (const raw of candidates) {
    const tag = raw?.toLowerCase()
    if (!tag) continue
    if (tag === 'zh' || tag.startsWith('zh-cn') || tag.startsWith('zh-hans')) return 'zh-CN'
    if (tag.startsWith('ja')) return 'ja'
    if (tag.startsWith('en')) return 'en'
  }

  return FALLBACK_LANGUAGE
}

function resolveLanguage(setting: LanguageSetting): SupportedLanguage {
  return setting === 'system' ? detectSystemLanguage() : setting
}

void i18n.use(initReactI18next).init({
  resources,
  lng: FALLBACK_LANGUAGE,
  fallbackLng: FALLBACK_LANGUAGE,
  interpolation: {
    // React 已经转义了插入的内容，再转义一次会把中日文标点变成实体
    escapeValue: false,
  },
  returnNull: false,
})

let applySeq = 0
let allLanguagesPromise: Promise<void> | null = null

async function ensureLanguageBundle(language: SupportedLanguage) {
  if (i18n.hasResourceBundle(language, 'translation')) return
  const load = localeLoaders[language]
  if (!load) return
  const mod = await load()
  i18n.addResourceBundle(language, 'translation', mod.default, true, true)
}

export function ensureAllLanguages(): Promise<void> {
  if (SUPPORTED_LANGUAGES.every((lang) => i18n.hasResourceBundle(lang, 'translation'))) {
    return Promise.resolve()
  }
  allLanguagesPromise ??= Promise.all(SUPPORTED_LANGUAGES.map((lang) => ensureLanguageBundle(lang)))
    .then(() => undefined)
    .catch(() => {
      allLanguagesPromise = null
    })
  return allLanguagesPromise
}

export function applyLanguage(setting: LanguageSetting): Promise<void> {
  const language = resolveLanguage(setting)
  const seq = ++applySeq
  if (typeof document !== 'undefined') document.documentElement.lang = language
  void commands.updateTrayLocale(language).catch(() => undefined)
  if (i18n.hasResourceBundle(language, 'translation')) {
    if (i18n.language !== language) void i18n.changeLanguage(language)
    return Promise.resolve()
  }
  return ensureLanguageBundle(language)
    .then(async () => {
      if (seq === applySeq && i18n.language !== language) {
        await i18n.changeLanguage(language)
      }
    })
    .catch(() => undefined)
}

export default i18n
