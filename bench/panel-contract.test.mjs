import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('built client registers using the manifest package identity and requests a single snapshot', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.equal(/__ModuleLoader__\.load\(\{\s*id: '([^']+)'/u.exec(client)?.[1], pkg.name)
  assert.match(client, /\/api\/reply-quality\/status\?limit=30/u)
  assert.doesNotMatch(client, /\/api\/reply-quality\/recent|data\.stallSignals|item\.reasoningOnlyAttempts \+/u)
})
