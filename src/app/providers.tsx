import { useEffect, useState, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { AppSettingsProvider } from '@/app/settings-provider'
import { ThemeProvider } from 'next-themes'
import { useTheme } from '@/app/theme'
import { commands } from '@/types/app-bindings'
import { Toaster } from '@/shared/ui/sonner'
import { TooltipProvider } from '@/shared/components/tooltip'
import { createQueryClient } from '@/shared/api/query-client'
import { HostKeyGuard } from '@/features/host-keys/ui/host-key-guard'
import { useAutoUpdates } from '@/app/app-updater'
import { EditContextMenu } from '@/app/edit-context-menu'

function AutoUpdateCheck() {
  useAutoUpdates()
  return null
}

export function WindowThemeSync() {
  const { resolvedTheme } = useTheme()
  useEffect(() => {
    if (resolvedTheme === 'dark' || resolvedTheme === 'light') {
      void commands.updateWindowTheme(resolvedTheme).catch(() => undefined)
    }
  }, [resolvedTheme])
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
      storageKey="clover-theme"
      scriptProps={{ type: 'text/plain' }}
    >
      <WindowThemeSync />
      <AppSettingsProvider>
        <AutoUpdateCheck />
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            {children}
            <HostKeyGuard />
          </TooltipProvider>
        </QueryClientProvider>
        <Toaster position="bottom-right" />
        <EditContextMenu />
      </AppSettingsProvider>
    </ThemeProvider>
  )
}
