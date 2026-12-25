import { shortDigest } from '@/shared/lib/docker-image-ref'
import { ImageIcon } from '@/shared/lib/resource-icons'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@/shared/ui/combobox'

interface Props {
  images: Map<string, string>
  value: string
  onSelect: (ref: string) => void
  loading: boolean
}

export function SecurityImagePicker({ images, value, onSelect, loading }: Props) {
  const { t } = useTranslation()
  return (
    <Combobox<string>
      items={Array.from(images.keys())}
      value={value || null}
      disabled={!images.size}
      autoHighlight
      filter={(ref, query) => {
        const term = query.trim().toLowerCase()
        return ref.toLowerCase().includes(term) || images.get(ref)!.toLowerCase().includes(term)
      }}
      onValueChange={(ref) => {
        if (ref) onSelect(ref)
      }}
    >
      <ComboboxTrigger
        render={<Button variant="outline" />}
        className="w-full max-w-md min-w-0 gap-2"
        aria-label={t('ui.run.selectImage') + (value ? ' · ' + value : '')}
        title={value || undefined}
      >
        <ImageIcon aria-hidden className="text-muted-foreground" />
        <span className={value ? 'flex-1 truncate text-left font-mono text-xs' : 'flex-1 truncate text-left'}>
          {value || t(loading ? 'ui.security.image' : 'ui.images.empty')}
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="min-w-0">
        <ComboboxInput
          showTrigger={false}
          aria-label={t('ui.pageSearch.images')}
          placeholder={t('ui.pageSearch.images')}
        />
        <ComboboxEmpty>{t('ui.common.noMatch')}</ComboboxEmpty>
        <ComboboxList aria-label={t('ui.security.image')}>
          {(ref: string) => (
            <ComboboxItem key={ref} value={ref} title={ref} className="gap-3 py-2 pl-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{ref}</span>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">{shortDigest(images.get(ref)!)}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
