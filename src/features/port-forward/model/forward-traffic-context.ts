import { createContext } from 'react'
import type { ForwardReading } from '@/features/port-forward/api/use-port-forwards'

const EMPTY_SPEEDS = new Map<string, ForwardReading>()
export const ForwardSpeedsContext = createContext<ReadonlyMap<string, ForwardReading>>(EMPTY_SPEEDS)
