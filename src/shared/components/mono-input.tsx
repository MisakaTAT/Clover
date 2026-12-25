import type * as React from 'react'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'

export function MonoInput({
  className,
  spellCheck = false,
  autoCapitalize = 'none',
  autoCorrect = 'off',
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <Input
      spellCheck={spellCheck}
      autoCapitalize={autoCapitalize}
      autoCorrect={autoCorrect}
      className={cn('font-mono placeholder:font-sans', className)}
      {...props}
    />
  )
}

export function MonoTextarea({
  className,
  spellCheck = false,
  autoCapitalize = 'none',
  autoCorrect = 'off',
  ...props
}: React.ComponentProps<typeof Textarea>) {
  return (
    <Textarea
      spellCheck={spellCheck}
      autoCapitalize={autoCapitalize}
      autoCorrect={autoCorrect}
      className={cn('font-mono placeholder:font-sans', className)}
      {...props}
    />
  )
}
