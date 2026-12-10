import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '9.9.9' } }))

import { handleCli } from '../src/main/cli'
import { resetDataDirCache } from '../src/main/data-store'
import { useTempDataDir, removeDataDir, writeJson } from './helpers'

const bookFile = (name) => `addressbook_${Buffer.from(name, 'utf-8').toString('base64url')}.json`

describe('CLI --data-dir <path>', () => {
  let envDir, otherDir, out, err

  beforeEach(() => {
    // envDir stands in for the directory the app would use by default.
    envDir = useTempDataDir({ [bookFile('env-book')]: [] })
    otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evmab-cli-'))
    writeJson(otherDir, bookFile('other-book'), [])
    writeJson(otherDir, 'addresses.json', [{ address: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', description: 'x' }])
    out = ''
    err = ''
    process.exitCode = undefined
    vi.spyOn(process.stdout, 'write').mockImplementation((s, cb) => { out += s; if (cb) cb(); return true })
    vi.spyOn(console, 'error').mockImplementation((s) => { err += s + '\n' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    process.exitCode = undefined
    fs.rmSync(otherDir, { recursive: true, force: true })
    removeDataDir(envDir)
    resetDataDirCache()
  })

  const run = (...args) => handleCli(['chainroster', ...args])

  it('lists the books of the given directory, in either argument order', async () => {
    await run('--list-books', '--data-dir', otherDir)
    expect(JSON.parse(out)).toEqual(['Default', 'other-book'])
    out = ''
    await run('--data-dir', otherDir, '--list-books')
    expect(JSON.parse(out)).toEqual(['Default', 'other-book'])
  })

  it('applies to other commands and to --book', async () => {
    await run('--addresses', '--data-dir', otherDir)
    expect(JSON.parse(out)).toHaveLength(1)
    out = ''
    await run('--addresses', '--book', 'other-book', '--data-dir', otherDir)
    expect(JSON.parse(out)).toEqual([])
    run('--addresses', '--book', 'env-book', '--data-dir', otherDir)
    expect(err).toMatch(/Unknown address book: env-book/)
  })

  it('without --data-dir <path> still uses the default directory', async () => {
    await run('--list-books')
    expect(JSON.parse(out)).toEqual(['Default', 'env-book'])
  })

  it('bare --data-dir prints the directory in use; with a path prints that path', async () => {
    await run('--data-dir')
    expect(out.trim()).toBe(envDir)
    out = ''
    await run('--data-dir', '--list-books') // next argument is an option, not a path
    expect(JSON.parse(out)).toEqual(['Default', 'env-book'])
    out = ''
    await run('--data-dir', otherDir, '--data-dir')
    expect(out.trim()).toBe(otherDir)
  })

  it('refuses a directory that does not exist, and does not create it', () => {
    const missing = path.join(otherDir, 'nope')
    expect(run('--list-books', '--data-dir', missing)).toBe(true)
    expect(err).toMatch(/Data directory not found/)
    expect(process.exitCode).toBe(1)
    expect(out).toBe('')
    expect(fs.existsSync(missing)).toBe(false)
  })

  it('given alone, selects the directory and lets the window open', () => {
    expect(run('--data-dir', otherDir)).toBe(false)
    expect(process.env.EVMADDRESSBOOK_DATADIR).toBe(otherDir)
  })
})
