import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

interface AddressListProps {
  label: string
  items: string[]
}

function Address({ value }: { value: string }) {
  return <span className="rounded border border-border bg-muted px-1.5 py-0.5">{value}</span>
}

export function AddressList({ label, items }: AddressListProps) {
  const values = items.map((s) => s.trim()).filter(Boolean)
  if (!values.length) return <span>—</span>
  const remaining = values.length - 1

  return (
    <div className="flex w-max items-center gap-1 font-mono text-[10px] whitespace-nowrap select-text">
      <Address value={values[0]} />
      {remaining > 0 && (
        <Popover>
          <PopoverTrigger
            aria-label={`${label} +${remaining}`}
            className="cursor-pointer rounded border border-dashed bg-muted/50 px-1 py-0.5"
          >
            +{remaining}
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="max-h-72 w-max max-w-(--available-width) overflow-auto p-2"
          >
            <PopoverTitle className="px-1 text-xs text-muted-foreground">{label}</PopoverTitle>
            <div className="flex flex-col items-start gap-1 font-mono text-[10px] whitespace-nowrap select-text">
              {values.map((value, index) => (
                <Address key={index} value={value} />
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
