import { usePageIntent } from '@/shared/hooks/use-page-intent'

export function useCreateIntent(open: () => void, value = '1') {
  usePageIntent('new', open, value)
}
