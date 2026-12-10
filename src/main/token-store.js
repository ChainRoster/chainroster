import { getAddress } from 'ethers'
import { loadTokensFile, saveTokensFile } from './data-store'
import { DEFAULT_TOKENS } from '../shared/default-tokens'

const MAX_TOKENS = 500

// Normalizes one token entry or throws with a message naming the problem.
export function normalizeToken(t) {
  if (!t || typeof t !== 'object') throw new Error('Token entry is not an object')
  const chainid = String(t.chainid ?? '').trim()
  if (!/^\d{1,12}$/.test(chainid)) throw new Error('Token needs an EVM chain id')
  const symbol = String(t.symbol ?? '').trim()
  if (!/^[\x21-\x7e]{1,20}$/.test(symbol)) throw new Error('Token symbol must be 1–20 printable characters without spaces')
  let address
  try {
    // Accepts all-lowercase input; rejects a mixed-case address whose EIP-55
    // checksum is wrong, which is what a mistyped address looks like.
    address = getAddress(String(t.address ?? '').trim())
  } catch {
    throw new Error(`${symbol}: not a valid contract address (check for typos)`)
  }
  const decimals = Number(t.decimals)
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error(`${symbol}: decimals must be a whole number from 0 to 36`)
  return { chainid, symbol, address, decimals }
}

export function normalizeTokens(list) {
  if (!Array.isArray(list)) throw new Error('Token list must be an array')
  if (list.length > MAX_TOKENS) throw new Error(`Too many tokens (limit ${MAX_TOKENS})`)
  const seen = new Set()
  const out = []
  for (const raw of list) {
    const t = normalizeToken(raw)
    const key = `${t.chainid}:${t.address.toLowerCase()}`
    if (seen.has(key)) throw new Error(`${t.symbol}: this contract is already in the list for chain ${t.chainid}`)
    seen.add(key)
    out.push(t)
  }
  return out
}

// The saved list, or the built-in defaults when nothing has been saved (or the
// file is damaged — a broken file must not silently mean "check no tokens").
export function loadTokens() {
  const saved = loadTokensFile()
  if (saved) {
    try {
      return normalizeTokens(saved)
    } catch {}
  }
  return DEFAULT_TOKENS.map(t => ({ ...t }))
}

export function saveTokens(list) {
  const tokens = normalizeTokens(list)
  saveTokensFile(tokens)
  return tokens
}

export function resetTokens() {
  return saveTokens(DEFAULT_TOKENS)
}
