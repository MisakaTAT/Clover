import { useState, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { AppSettingsProvider } from '@/app/settings-provider'
import { ThemeProvider } from '@/app/theme-provider'
import { STORAGE_KEY } from '@/app/theme'
import { Toaster } from '@/shared/ui/sonner'
import { createQueryClient } from '@/shared/api/query-client'
import { HostKeyGuard } from '@/features/host-keys/ui/host-key-guard'
import { useAutoUpdates } from '@/app/app-updater'

function AutoUpdateCheck() {
  useAutoUpdates()
  return null
}

interface AppProvidersProps {
  children: ReactNode
}

export function AppProviders({ children }: AppProvidersProps) {
  const [queryClient] = useState(createQueryClient)
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      storageKey={STORAGE_KEY}
    >
      <AppSettingsProvider>
        <AutoUpdateCheck />
        <QueryClientProvider client={queryClient}>
          {children}
          <HostKeyGuard />
        </QueryClientProvider>
        <Toaster position="bottom-right" />
      </AppSettingsProvider>
    </ThemeProvider>
  )
}
