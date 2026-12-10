// Reads a Seed Vault "watch-only" export (.json): labels and extended PUBLIC
// keys only. The file is someone else's output, so every field is checked
// before use and nothing in it is trusted to be what it claims.
import { validateXpub } from './xpub'

// Seed Vault chain key -> what this app can check with that key.
const CHAIN_SCOPE = {
  'btc-segwit': 'bitcoin',
  'btc-nested': 'bitcoin',
  'btc-legacy': 'bitcoin',
  eth: 'evm'
}

const MAX_WALLETS = 500
const MAX_ACCOUNTS = 20

const text = (v, max = 200) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '')

// Returns { accounts: [{ id, wallet, name, chain, path, key, scope, reason }] }.
// `scope` is 'bitcoin' | 'evm', or null with a `reason` when the entry cannot
// be checked here. Throws with a readable message when the file is not a
// Seed Vault watch-only export.
export function parseSeedVaultWatchOnly(raw) {
  let doc
  try {
    doc = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    throw new Error('Not a JSON file. Encrypted exports (.json.enc) must be decrypted first.')
  }
  if (!doc || typeof doc !== 'object' || doc.format !== 'seedvault-watch-only') {
    throw new Error('Not a Seed Vault watch-only export (expected "format": "seedvault-watch-only").')
  }
  if (doc.version !== 1) throw new Error(`Unsupported Seed Vault export version: ${text(String(doc.version), 20)}`)
  if (!Array.isArray(doc.wallets)) throw new Error('The export has no wallets list.')

  const accounts = []
  doc.wallets.slice(0, MAX_WALLETS).forEach((w, wi) => {
    if (!w || typeof w !== 'object' || !Array.isArray(w.accounts)) return
    const wallet = text(w.label) || `Wallet ${wi + 1}`
    w.accounts.slice(0, MAX_ACCOUNTS).forEach((a, ai) => {
      if (!a || typeof a !== 'object') return
      const chain = text(a.chain, 40)
      const entry = {
        id: `${wi}:${ai}`,
        wallet,
        name: text(a.name) || chain,
        chain,
        path: typeof a.path === 'string' ? text(a.path, 60) : null,
        key: null,
        scope: null,
        reason: null
      }
      if (typeof a.key !== 'string') {
        entry.reason = 'No extended public key (addresses only)'
      } else {
        const info = validateXpub(a.key)
        if (!info.ok) {
          entry.reason = info.isPrivate ? 'Refused: this is a PRIVATE key' : 'Not a valid extended public key'
        } else if (!CHAIN_SCOPE[chain]) {
          entry.reason = 'Balance check is not available for this chain yet'
        } else {
          entry.key = a.key.trim()
          entry.scope = CHAIN_SCOPE[chain]
        }
      }
      accounts.push(entry)
    })
  })
  if (accounts.length === 0) throw new Error('The export contains no accounts.')
  return { accounts }
}
