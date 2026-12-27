import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Details } from '@/shared/components/expandable'

export function ErrorDetails({ detail }: { detail: string }) {
  const { t } = useTranslation()
  return (
    <Details className="group w-full">
      <summary className="mx-auto flex w-fit cursor-pointer items-center gap-1 rounded-sm px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        {t('ui.common.details')}
        <ChevronDown aria-hidden className="size-3.5 group-open:rotate-180 motion-safe:transition-transform" />
      </summary>
      <pre
        tabIndex={0}
        className="mt-2 max-h-36 overflow-auto rounded-md bg-muted/60 p-3 text-left font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        {detail}
      </pre>
    </Details>
  )
}
