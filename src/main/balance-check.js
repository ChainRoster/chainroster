// Balance lookups for the xpub tab. Receives ADDRESSES only — the extended
// key is derived in the window and never reaches this module.
import { Interface, getAddress, toUtf8String } from 'ethers'
import { loadChains } from './data-store'
import { providers, getFamilyProvider } from './providers/provider-registry'
import { normalizeAddress } from '../shared/address-validator'
import { debug } from './constants'

// Multicall3 lives at this address on virtually every EVM chain; one eth_call
// through it answers every native and token balance for a chain at once.
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'
const MAX_ADDRESSES = 50
const NO_ANSWER = 'no usable answer from this chain\'s RPC (it may be rate-limited or down, or the chain lacks Multicall3) — try again, or set another RPC URL on the Chains tab'

const multicall = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])',
  'function getEthBalance(address addr) view returns (uint256)'
])
const erc20 = new Interface([
  'function balanceOf(address owner) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)'
])

function addressList(addresses) {
  if (!Array.isArray(addresses) || addresses.length === 0) throw new Error('No addresses to check')
  if (addresses.length > MAX_ADDRESSES) throw new Error(`Too many addresses in one request (limit ${MAX_ADDRESSES})`)
  return addresses
}

// [{ address, active, txCount, balanceSats }] — active is null (with `error`)
// when an address could not be checked, so a failure is never read as "empty".
export async function checkBitcoinBalances(addresses, provider = getFamilyProvider('bitcoin')) {
  const list = addressList(addresses).map(a => {
    const n = normalizeAddress(String(a))
    if (n.family !== 'bitcoin') throw new Error('Not a Bitcoin address')
    return n.address
  })
  const chain = loadChains().find(c => c.family === 'bitcoin') || { chainid: 'bitcoin', family: 'bitcoin' }
  const out = []
  for (const address of list) {
    try {
      const { active, typeInfo } = await provider.checkActivity(chain, address)
      out.push({ address, active, txCount: typeInfo.txCount, balanceSats: typeInfo.balanceSats })
    } catch (err) {
      debug('Bitcoin balance lookup failed for', address, err.message)
      out.push({ address, active: null, error: err.message })
    }
  }
  return out
}

// Decodes a uint256 result, or null when the sub-call failed or returned junk.
function uintOrNull(result) {
  if (!result || !result.success || typeof result.returnData !== 'string' || result.returnData.length !== 66) return null
  return BigInt(result.returnData).toString()
}

// Native and token balances of `addresses` on one chain.
// Returns { native: [{ address, raw }], tokens: [{ symbol, address, decimals, balances: [{ address, raw }] }] }
// with raw = decimal string of base units, or null when that one lookup failed.
// Throws when the chain as a whole could not be checked.
export async function checkEvmBalances(chainId, addresses, tokens, ethCall = providers.ethCall) {
  const id = String(chainId)
  const list = addressList(addresses).map(a => getAddress(String(a)))
  const chainTokens = (tokens || []).filter(t => String(t.chainid) === id)

  const calls = list.map(a => ({ target: MULTICALL3, allowFailure: true, callData: multicall.encodeFunctionData('getEthBalance', [a]) }))
  for (const t of chainTokens) {
    for (const a of list) {
      calls.push({ target: t.address, allowFailure: true, callData: erc20.encodeFunctionData('balanceOf', [a]) })
    }
  }

  const raw = await ethCall(id, MULTICALL3, multicall.encodeFunctionData('aggregate3', [calls]))
  // An empty answer is ambiguous: a rate-limited or broken endpoint looks the
  // same as a chain without Multicall3, so the message claims neither.
  if (!raw || raw === '0x') throw new Error(NO_ANSWER)
  let results
  try {
    results = multicall.decodeFunctionResult('aggregate3', raw)[0]
  } catch {
    throw new Error('Unexpected response from the balance call')
  }
  if (results.length !== calls.length) throw new Error('Incomplete response from the balance call')

  const n = list.length
  return {
    native: list.map((address, i) => ({ address, raw: uintOrNull(results[i]) })),
    tokens: chainTokens.map((t, ti) => ({
      symbol: t.symbol,
      address: t.address,
      decimals: t.decimals,
      balances: list.map((address, i) => ({ address, raw: uintOrNull(results[n + ti * n + i]) }))
    }))
  }
}

function decodeSymbol(hex) {
  try {
    return erc20.decodeFunctionResult('symbol', hex)[0]
  } catch {
    // Old tokens (e.g. MKR) return bytes32 instead of string.
    return toUtf8String(hex.slice(0, 66)).replace(/\0+$/, '')
  }
}

// Reads a token contract's own symbol and decimals, to pre-fill the add form.
export async function lookupToken(chainId, address, ethCall = providers.ethCall) {
  const id = String(chainId)
  let token
  try {
    token = getAddress(String(address).trim())
  } catch {
    throw new Error('Not a valid contract address (check for typos)')
  }
  const decHex = await ethCall(id, token, erc20.encodeFunctionData('decimals'))
  if (!decHex || decHex === '0x') throw new Error('No token contract found at this address on this chain')
  const decimals = Number(BigInt(decHex))
  let symbol = ''
  try {
    symbol = String(decodeSymbol(await ethCall(id, token, erc20.encodeFunctionData('symbol')))).replace(/[^\x21-\x7e]/g, '').slice(0, 20)
  } catch {}
  return { address: token, symbol, decimals }
}
