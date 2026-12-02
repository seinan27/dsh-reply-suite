import assert from 'node:assert/strict'
import { copyFileSync, cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))

test('three rows export one bundle: observer, manual panel and stream observer', async () => {
  const main = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
  const yubagu = await import(pathToFileURL(join(root, 'lib', 'yubagu.js')).href)
  const guard = await import(pathToFileURL(join(root, 'lib', 'loop-guard.js')).href)
  assert.equal(main.name, 'dsh-reply-quality')
  assert.equal(yubagu.name, 'reply-suite-yubagu')
  assert.equal(guard.name, 'loop-guard')
  for (const mod of [main, yubagu, guard]) assert.equal(typeof mod.apply, 'function')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@local/dsh-reply-suite')
  assert.ok(['.', './yubagu', './loop-guard', './client', './package.json', './locale/*.json', './icon'].every(key => key in pkg.exports), JSON.stringify(pkg.exports))
})

test('manual panel ignores legacy active config and persists no new text', async (context) => {
  const temp = mkdtempSync(join(tmpdir(), 'yubagu-test-'))
  context.after(() => rmSync(temp, { recursive: true, force: true }))
  cpSync(join(root, 'lib'), join(temp, 'lib'), { recursive: true })
  copyFileSync(join(root, 'package.json'), join(temp, 'package.json'))
  mkdirSync(join(temp, 'data'))
  const wordlist = { entries: [{ id: 'w01', text: 'fixture marker', tier: 'hard' }] }
  const legacy = { context: true, trackSkipped: true, judge: true, outboundTools: 'fixture-send' }
  writeFileSync(join(temp, 'wordlist.json'), JSON.stringify(wordlist))
  writeFileSync(join(temp, 'data', 'config.json'), JSON.stringify(legacy))
  const { apply } = await import(pathToFileURL(join(temp, 'lib', 'yubagu.js')).href)
  let route
  apply({
    inject(services, load) {
      assert.deepEqual(services, ['webServer'])
      load({
        effect: (mount) => mount(),
        webServer: { register: (registration) => { route = registration } },
      })
    },
  }, legacy)
  assert.equal(route.path, '/api/yubagu')
  const call = async (method, suffix, body) => {
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
      url: route.path + suffix,
      method,
    })
    let payload
    const res = { setHeader() {}, end(value) { payload = JSON.parse(value) } }
    await route.handler(req, res)
    assert.equal(res.statusCode, 200)
    return payload
  }
  const status = await call('GET', '/status')
  assert.equal(status.mode, 'manual-only')
  assert.equal(status.context, false)
  assert.equal(status.trackSkipped, false)
  assert.equal(status.judge, false)
  const input = 'fixture marker and private input sentinel'
  const matching = await call('POST', '/collide', { text: input, judge: true })
  assert.equal(matching.verdict, 'hard')
  const raw = readFileSync(join(temp, 'data', 'ledger.json'), 'utf8')
  assert.doesNotMatch(raw, /private input sentinel|"text"/u)
  assert.deepEqual(JSON.parse(raw).entries[0].hard, ['w01'])
  assert.equal(JSON.parse(raw).entries[0].textChars, input.length)
  const disabled = await call('POST', '/config', { ...legacy, enabled: false })
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.context, false)
  assert.equal(disabled.trackSkipped, false)
  assert.equal((await call('POST', '/collide', { text: input })).ok, false)
  assert.equal(readFileSync(join(temp, 'data', 'ledger.json'), 'utf8'), raw)
})
