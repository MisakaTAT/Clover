import { expect, it } from 'vitest'
import i18n from '@/app/i18n'
import { formatAppError, resolveAppError, translateErrorCode } from '@/shared/lib/errors'

it('shows the reported code when the translation or its parameters are missing', () => {
  const missing = resolveAppError(
    { code: 'ssh.future_error', kind: 'unavailable', params: {}, detail: 'ssh.future_error', retryable: false },
    'Dashboard failed'
  )
  expect(missing.message).toBe('ssh.future_error')
  expect(missing.detail).toBeNull()
  expect(translateErrorCode('ssh.future_error')).toBe('ssh.future_error')
  expect(translateErrorCode('ui.accessGuide.failedBody')).toBe('ui.accessGuide.failedBody')
  expect(translateErrorCode('ssh.connect_timeout')).toBe('ssh.connect_timeout')
  expect(translateErrorCode('ssh.auth_incomplete')).toBe(i18n.t('backend.errors.ssh.auth_incomplete.message'))
  expect(translateErrorCode('server rejected the request')).toBe('server rejected the request')
})

it('keeps diagnostic details that contain a different error code', () => {
  const error = resolveAppError({
    code: 'ssh.auth_incomplete',
    kind: 'auth',
    params: {},
    detail: 'ssh.future_error',
    retryable: false,
  })

  expect(error.detail).toBe('ssh.future_error')
  expect(formatAppError(error)).toBe(error.message + '\nssh.future_error')
})

it('shows the error code when the selected language lacks a translation that English has', async () => {
  const language = i18n.language
  i18n.addResourceBundle('fr', 'translation', {})
  try {
    await i18n.changeLanguage('fr')
    expect(translateErrorCode('ssh.auth_incomplete')).toBe('ssh.auth_incomplete')
  } finally {
    await i18n.changeLanguage(language)
    i18n.removeResourceBundle('fr', 'translation')
  }
})

it('keeps raw technical details available for error screens', () => {
  const detail = 'server rejected the configured authentication method'
  const error = resolveAppError({
    code: 'ssh.password_auth_failed',
    kind: 'auth',
    params: {},
    detail,
    retryable: false,
  })

  expect(error.detail).toBe(detail)
  expect(formatAppError(error)).toContain(detail)
})
