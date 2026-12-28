import i18n from '@/app/i18n'

export const translateIssue = (message: string) =>
  i18n.exists(message) ? (i18n.t as (key: string) => string)(message) : message
