import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'

export function InputActions({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-y-0 right-1 my-auto flex h-fit items-center gap-0.5 [&>button:active]:translate-none!">
      {children}
    </div>
  )
}

type PasswordInputProps = Omit<ComponentProps<typeof Input>, 'type'> & {
  label?: string
  placeholder: string
  revealLabel?: 'password' | 'value'
  endAction?: ReactNode
} & ({ visible: boolean; onVisibleChange: (visible: boolean) => void } | { visible?: never; onVisibleChange?: never })

export function PasswordInput({
  id,
  label,
  revealLabel = 'password',
  endAction,
  visible,
  onVisibleChange,
  disabled,
  className,
  ...props
}: PasswordInputProps) {
  const { t } = useTranslation()
  const generatedId = useId()
  const inputId = id ?? generatedId
  const [revealed, setRevealed] = useState(false)
  const show = visible ?? revealed
  const toggle =
    revealLabel === 'value'
      ? t(show ? 'ui.stacks.hide' : 'ui.stacks.show')
      : t(show ? 'ui.settings.network.hide' : 'ui.settings.network.show')
  const Icon = show ? EyeOff : Eye
  const field = (
    <div className="relative min-w-0">
      <Input
        autoComplete="new-password"
        spellCheck={false}
        {...props}
        id={inputId}
        disabled={disabled}
        type={show ? 'text' : 'password'}
        className={cn(className, '[&::-ms-reveal]:hidden', endAction ? 'pr-15' : 'pr-9')}
      />
      <InputActions>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground hover:text-foreground"
          aria-controls={inputId}
          aria-label={toggle}
          aria-pressed={show}
          title={toggle}
          disabled={disabled}
          onClick={() => (onVisibleChange ?? setRevealed)(!show)}
        >
          <Icon className="size-3.5" />
        </Button>
        {endAction}
      </InputActions>
    </div>
  )
  if (!label) return field
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={inputId}>{label}</label>
      {field}
    </div>
  )
}
