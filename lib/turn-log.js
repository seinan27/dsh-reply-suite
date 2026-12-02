import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

const SAFE_CODES = new Set(['EACCES', 'EBUSY', 'EBADF', 'ECONCURRENT', 'EDQUOT', 'EEXIST', 'EFBIG', 'EINVAL', 'EIO', 'EISDIR', 'EMFILE', 'ENFILE', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'EPERM', 'EROFS'])
const utf8 = new TextDecoder('utf-8', { fatal: true })

function validRow(row) {
  return row !== null && typeof row === 'object' && !Array.isArray(row) &&
    typeof row.session === 'string' && row.session.length > 0 && Number.isSafeInteger(row.turn) && row.turn >= 0 && typeof row.outcome === 'string'
}

function scan(bytes) {
  const rows = [], offsets = []
  let invalidRows = 0
  for (let start = 0; start < bytes.length;) {
    const delimiter = bytes.indexOf(10, start)
    const end = delimiter < 0 ? bytes.length : delimiter
    try {
      const line = utf8.decode(bytes.subarray(start, end)).trim()
      if (line) {
        const row = JSON.parse(line)
        if (validRow(row)) { rows.push(row); offsets.push(start) }
        else invalidRows++
      }
    } catch { invalidRows++ }
    start = end + 1
  }
  return { rows, offsets, invalidRows }
}

function revision(stat) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
}

export function createTurnLog({ file, maxRows = 5000, trimEvery = 128, io = fs, tempId = randomUUID }) {
  if (!Number.isSafeInteger(maxRows) || maxRows < 1 || !Number.isSafeInteger(trimEvery) || trimEvery < 1) throw new RangeError('Invalid turn-log limits')
  const directory = dirname(file)
  const since = new Date().toISOString()
  const failures = { read: 0, append: 0, rotate: 0, cleanup: 0 }
  let lastFailure = null, snapshot = 'unread', invalidRows = null, everPresent = false
  let rotation = 'not-needed', untilCheck = 1

  function failed(operation, error) {
    failures[operation]++
    lastFailure = { operation, code: SAFE_CODES.has(error?.code) ? error.code : 'OTHER', at: new Date().toISOString() }
  }

  function health() {
    return { version: 1, since, snapshot, invalidRows, rotation, failures: { ...failures }, lastFailure: lastFailure ? { ...lastFailure } : null }
  }

  function read() {
    try {
      const result = scan(io.readFileSync(file))
      everPresent = true
      invalidRows = result.invalidRows
      snapshot = invalidRows ? 'partial' : 'ok'
      return { rows: result.rows, storage: health() }
    } catch (error) {
      if (error?.code === 'ENOENT' && !everPresent) {
        snapshot = 'new'; invalidRows = 0
        return { rows: [], storage: health() }
      }
      failed('read', error); snapshot = 'unavailable'; invalidRows = null
      return { rows: null, storage: health() }
    }
  }

  function maintain() {
    let ownedTemp = null
    try {
      const initial = revision(io.statSync(file, { bigint: true }))
      const bytes = io.readFileSync(file)
      const result = scan(bytes)
      invalidRows = result.invalidRows
      if (invalidRows) { rotation = 'deferred-bad-rows'; return }
      if (result.rows.length <= maxRows) { rotation = 'not-needed'; return }
      const temp = join(directory, `.${basename(file)}.${tempId()}.tmp`)
      const descriptor = io.openSync(temp, 'wx', 0o600)
      ownedTemp = temp
      try {
        const offset = result.offsets[result.rows.length - maxRows]
        io.writeFileSync(descriptor, bytes.subarray(offset))
        io.fsyncSync(descriptor)
      } finally { io.closeSync(descriptor) }
      if (revision(io.statSync(file, { bigint: true })) !== initial) throw Object.assign(new Error('Log changed'), { code: 'ECONCURRENT' })
      io.renameSync(temp, file)
      ownedTemp = null; rotation = 'replaced'
    } catch (error) { failed('rotate', error); rotation = 'failed' }
    finally {
      if (ownedTemp) {
        try { io.unlinkSync(ownedTemp) } catch (error) { if (error?.code !== 'ENOENT') failed('cleanup', error) }
      }
    }
  }

  function append(row) {
    let saved
    try {
      if (!validRow(row)) throw Object.assign(new Error('Invalid turn metadata'), { code: 'EINVAL' })
      saved = { ...row, schemaVersion: 2, at: new Date().toISOString() }
      const line = JSON.stringify(saved) + '\n'
      io.mkdirSync(directory, { recursive: true })
      const descriptor = io.openSync(file, 'a+', 0o600)
      try {
        const { size } = io.fstatSync(descriptor)
        let separator = ''
        if (size > 0) {
          const last = Buffer.allocUnsafe(1)
          if (io.readSync(descriptor, last, 0, 1, size - 1) !== 1) throw Object.assign(new Error('Log changed'), { code: 'ECONCURRENT' })
          if (last[0] !== 10) separator = '\n'
        }
        io.writeFileSync(descriptor, separator + line, 'utf8')
      } finally { io.closeSync(descriptor) }
      everPresent = true
    } catch (error) { failed('append', error); return null }
    if (--untilCheck <= 0) { untilCheck = trimEvery; maintain() }
    return saved
  }

  return { read, append, health }
}
