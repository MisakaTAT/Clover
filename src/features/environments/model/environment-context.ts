import { createContext, useContext } from 'react'
import type { EnvironmentHealth } from '@/features/environments/api/use-environments'
import type { Environment } from '@/features/environments/model/environment-schema'
import type { ActiveTerminalPhase } from '@/features/terminal/ui/use-terminal-session'

interface EnvironmentContextValue {
  environments: Environment[]
  active?: Environment
  health: ReadonlyMap<string, EnvironmentHealth>
  terminalSessions?: ReadonlyMap<string, ActiveTerminalPhase>
}

export const EnvironmentContext = createContext<EnvironmentContextValue>({ environments: [], health: new Map() })
export const useEnvironmentContext = () => useContext(EnvironmentContext)
