// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { config } from './middleware'

const matches = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path)

describe('middleware matcher', () => {
  it.each(['/', '/settings', '/api/feeds', '/api/auth', '/api/authx', '/api/digests/1'])(
    'runs for %s',
    (path) => {
      expect(matches(path)).toBe(true)
    }
  )

  it.each(['/api/auth/get-session', '/api/auth/sign-in/oauth2'])('skips %s', (path) => {
    expect(matches(path)).toBe(false)
  })
})
