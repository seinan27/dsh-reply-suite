import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import test from 'node:test'
import { createTurnLog } from '../lib/turn-log.js'

const row = turn => ({ session: 'fixture', turn, outcome: 'with-final-text' })
const error = code => Object.assign(new Error('private-error-sentinel'), { code })
function fixture(context, overrides = {}, opts = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'reply-log-'))
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'turns.jsonl'), io = { ...fs, ...overrides }
  return { file, io, log: createTurnLog({ file, io, maxRows: 2, trimEvery: 1, ...opts }) }
}

test('first run is empty; a missing formerly present or unreadable log is not empty', context => {
  const { log, io } = fixture(context)
  assert.deepEqual(log.read().rows, [])
  assert.equal(log.health().snapshot, 'new')
  assert.ok(log.append(row(1)))
  for (const code of ['ENOENT', 'EACCES']) {
    io.readFileSync = () => { throw error(code) }
    const snap = log.read()
    assert.equal(snap.rows, null); assert.equal(snap.storage.snapshot, 'unavailable')
  }
  assert.equal(log.health().failures.read, 2)
  assert.doesNotMatch(JSON.stringify(log.health()), /private-error-sentinel|turns\.jsonl/u)
})

test('rotation swaps a fully written sibling and retains original bytes of the newest rows', context => {
  const { log, io, file } = fixture(context)
  const source = [1,2].map(turn => JSON.stringify(row(turn)).replace('{', '{ ')).join('\r\n') + '\r\n'
  fs.writeFileSync(file, source)
  let renames = 0, flushed = false
  io.fsyncSync = descriptor => { fs.fsyncSync(descriptor); flushed = true }
  io.renameSync = (temporary, target) => {
    assert.ok(flushed); assert.equal(target, file); assert.equal(dirname(temporary), dirname(file)); assert.notEqual(temporary, target)
    assert.ok(fs.readFileSync(target, 'utf8').startsWith(source))
    assert.ok(fs.readFileSync(temporary, 'utf8').startsWith(source.split('\r\n')[1] + '\r\n'))
    fs.renameSync(temporary, target); renames++
  }
  assert.ok(log.append(row(3))); assert.equal(renames, 1)
  assert.deepEqual(log.read().rows.map(item => item.turn), [2,3])
  assert.deepEqual(fs.readdirSync(dirname(file)), ['turns.jsonl'])
})

test('failed append is observable; ENOSPC in a partial temporary write never truncates the ledger', context => {
  const { log, file, io } = fixture(context)
  assert.ok(log.append(row(1))); assert.ok(log.append(row(2)))
  const old = fs.readFileSync(file)
  io.writeFileSync = () => { throw error('ENOSPC') }
  assert.equal(log.append(row(3)), null); assert.deepEqual(fs.readFileSync(file), old)
  io.writeFileSync = (fd, value, ...args) => {
    if (Buffer.isBuffer(value)) { fs.writeSync(fd, value.subarray(0, 3)); throw error('ENOSPC') }
    return fs.writeFileSync(fd, value, ...args)
  }
  assert.ok(log.append(row(3))); assert.deepEqual(log.read().rows.map(item => item.turn), [1,2,3])
  assert.deepEqual(log.health().failures, { read: 0, append: 1, rotate: 1, cleanup: 0 })
  assert.deepEqual(fs.readdirSync(dirname(file)), ['turns.jsonl'])
})

test('rename denied, fsync failure, or intervening append all retain the canonical copy', context => {
  for (const [fault, code] of [['renameSync','EBUSY'],['fsyncSync','EIO'],['revision','ECONCURRENT']]) {
    const { log, file, io } = fixture(context)
    log.append(row(1)); log.append(row(2))
    if (fault === 'revision') io.fsyncSync = fd => { fs.fsyncSync(fd); fs.appendFileSync(file, JSON.stringify(row(99)) + '\n') }
    else io[fault] = () => { throw error(code) }
    assert.ok(log.append(row(3)))
    assert.equal(log.health().lastFailure.code, code); assert.equal(log.health().lastFailure.operation, 'rotate')
    assert.deepEqual(log.read().rows.map(item => item.turn), fault === 'revision' ? [1,2,3,99] : [1,2,3])
    io.renameSync = fs.renameSync; io.fsyncSync = fs.fsyncSync
    log.append(row(4)); assert.equal(log.health().rotation, 'replaced'); assert.equal(log.health().failures.rotate, 1)
  }
})

test('bad JSON, non-row JSON, broken UTF-8 and torn tail are counted not erased; new row stays separate', context => {
  const { log, file } = fixture(context)
  const bad = Buffer.concat([Buffer.from(JSON.stringify(row(1)) + '\nnull\n[]\n'), Buffer.from([0xff,0x0a]), Buffer.from('{"private-broken-sentinel":')])
  fs.writeFileSync(file, bad)
  log.append(row(2)); log.append(row(3))
  const view = log.read()
  assert.deepEqual(view.rows.map(item => item.turn), [1,2,3]); assert.equal(view.storage.invalidRows, 4)
  assert.equal(view.storage.snapshot, 'partial'); assert.equal(view.storage.rotation, 'deferred-bad-rows')
  assert.deepEqual(fs.readFileSync(file).subarray(0,bad.length), bad)
  assert.doesNotMatch(JSON.stringify(view), /private-broken-sentinel/u)
})

test('exclusive temporary creation does not overwrite or remove a preexisting sibling', context => {
  const { log, file } = fixture(context, {}, { tempId: () => 'collision' })
  const existing = join(dirname(file), '.turns.jsonl.collision.tmp')
  fs.writeFileSync(existing, 'do-not-touch')
  for (const turn of [1,2,3]) log.append(row(turn))
  assert.equal(log.health().lastFailure.code, 'EEXIST'); assert.equal(fs.readFileSync(existing, 'utf8'), 'do-not-touch')
  assert.deepEqual(log.read().rows.map(item => item.turn), [1,2,3])
})
