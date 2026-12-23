import { useMemo } from 'react'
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
import type { TopologyNode } from '@/types/app-bindings'

type StackOption = Pick<TopologyNode, 'id' | 'label'>

interface Props {
  stacks: StackOption[]
  value: string
  onSelect: (id: string) => void
}

export function StackPicker({ stacks, value, onSelect }: Props) {
  const { t } = useTranslation()
  const items = useMemo(() => [{ id: '', label: t('ui.topology.all') }, ...stacks], [stacks, t])
  const selected = items.find((item) => item.id === value) ?? items[0]
  return (
    <Combobox<StackOption>
      items={items}
      value={selected}
      itemToStringLabel={(item) => item.label}
      itemToStringValue={(item) => item.id}
      isItemEqualToValue={(item, current) => item.id === current.id}
      onValueChange={(item) => {
        if (item && item.id !== value) onSelect(item.id)
      }}
      autoHighlight
    >
      <ComboboxTrigger
        render={<Button variant="outline" />}
        className="w-40 shrink-0 font-normal"
        title={selected.label}
        aria-label={t('ui.nav.stacks') + ' · ' + selected.label}
      >
        <span className="min-w-0 flex-1 truncate text-left">{selected.label}</span>
      </ComboboxTrigger>
      <ComboboxContent className="w-64 min-w-0">
        <ComboboxInput
          showTrigger={false}
          aria-label={t('ui.topology.searchStacks')}
          placeholder={t('ui.topology.searchStacks')}
        />
        <ComboboxEmpty>{t('ui.common.noMatch')}</ComboboxEmpty>
        <ComboboxList aria-label={t('ui.nav.stacks')}>
          {(item: StackOption) => (
            <ComboboxItem key={item.id} value={item} title={item.label}>
              <span className="min-w-0 truncate">{item.label}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
