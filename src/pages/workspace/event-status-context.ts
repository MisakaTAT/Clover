import { createContext } from 'react'
import type { EventStreamStatus } from '@/types/app-bindings'

export const EventStatusContext = createContext<EventStreamStatus | null>(null)
