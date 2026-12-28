import { memo, useMemo, useCallback } from 'react'
import i18n from '@/app/i18n'
import { openUrl } from '@tauri-apps/plugin-opener'
import { marked } from 'marked'
import { sanitizeHtml } from '@/shared/lib/sanitize-html'

export const MarkdownViewer = memo(function MarkdownViewer({
  content,
  baseUrl,
}: {
  content: string
  baseUrl?: string
}) {
  const html = useMemo(() => {
    try {
      const rendered = marked.parse(content, { async: false }) as string
      return sanitizeHtml(rendered)
    } catch {
      return `<p>${i18n.t('ui.appstore.markdownFailed')}</p>`
    }
  }, [content])

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement
      const anchor = target.closest('a')
      if (anchor?.href) {
        e.preventDefault()
        const href = anchor.getAttribute('href')
        if (!href || !URL.canParse(href, baseUrl ?? document.baseURI)) return
        const url = new URL(href, baseUrl ?? document.baseURI)
        if (url.protocol === 'https:' || url.protocol === 'http:') void openUrl(url.href)
      }
    },
    [baseUrl]
  )

  return (
    <div
      className="text-compact leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:border [&_code]:border-border/60 [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_code]:text-foreground [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-base [&_h1]:font-semibold [&_h1]:text-foreground [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:text-foreground [&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:text-compact [&_h3]:font-semibold [&_h3]:text-foreground [&_hr]:my-4 [&_hr]:border-border [&_li]:mt-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_pre]:my-3 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-border [&_pre]:bg-surface-subtle [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs [&_pre]:leading-relaxed [&_pre]:text-foreground [&_pre_code]:rounded-none [&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-inherit [&_strong]:font-semibold [&_strong]:text-foreground [&_table]:w-full [&_table]:text-left [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_td]:text-xs [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-xs [&_ul]:list-disc [&_ul]:pl-5"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={handleClick}
    />
  )
})
