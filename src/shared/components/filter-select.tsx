import { LoadingState } from '@/shared/components/loading-state'
import { cn } from '@/shared/lib/utils'
import type { ReactNode } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'

interface FilterSelectOption {
  value: string
  label: ReactNode
  disabled?: boolean
}

interface FilterSelectProps {
  value: string
  onValueChange: (value: string) => void
  options: FilterSelectOption[]
  placeholder?: string
  label?: string
  size?: 'sm' | 'default'
  disabled?: boolean
  loading?: boolean
  className?: string
  name?: string
  required?: boolean
  id?: string
}

// A numeric sentinel cannot collide with any caller-provided string.
const EMPTY_VALUE = -1

export function FilterSelect({
  value,
  onValueChange,
  options,
  placeholder,
  label,
  size = 'sm',
  disabled,
  loading,
  className,
  name,
  required,
  id,
}: FilterSelectProps) {
  const selected = options.find((option) => option.value === value)

  return (
    <Select<string | typeof EMPTY_VALUE>
      name={name}
      required={required}
      itemToStringValue={(item) => (item === EMPTY_VALUE ? '' : item)}
      value={selected ? selected.value || EMPTY_VALUE : null}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next === EMPTY_VALUE ? '' : next)
      }}
      disabled={disabled || loading}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        aria-busy={loading}
        size={size}
        className={cn('aria-busy:px-2 aria-busy:py-0 aria-busy:[&>svg]:hidden', className)}
      >
        {loading ? <LoadingState compact /> : <SelectValue>{() => selected?.label ?? placeholder}</SelectValue>}
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value || EMPTY_VALUE} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
