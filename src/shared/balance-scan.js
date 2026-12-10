// Orchestrates the xpub balance check. Derivation happens here, in the window;
// the callbacks passed in only ever receive derived addresses. Free of IPC and
// React so it can be unit-tested with fake lookups.
import { deriveAddresses, ADDRESS_KINDS } from './xpub'
import { discoverAddresses, DEFAULT_GAP_LIMIT } from './xpub-discovery'
import { nativeSymbol } from './default-tokens'

// Every single-key script type a wallet may have used with this key. The
// key's prefix (xpub/ypub/zpub) is only a hint — wallets differ — so all four
// are always checked.
export const BTC_SCRIPT_KINDS = ['btc-segwit', 'btc-taproot', 'btc-nested', 'btc-legacy']

// EVM wallets hand out addresses 0/0, 0/1, … and rarely go far; balances are
// read for this many without needing an activity scan.
export const EVM_ADDRESS_COUNT = 20

// probe(addresses) -> [{ address, active: bool|null, balanceSats, txCount }]
// Returns one result per script type:
//   { kind, label, balanceSats, used: [{ path, address, balanceSats, txCount }],
//     scanned, unchecked, failed, hitCap, aborted }
// `unchecked`/`failed`/`hitCap`/`aborted` all mean the total may be incomplete.
export async function scanBitcoin({ key, probe, isAborted = () => false, onProgress, gapLimit = DEFAULT_GAP_LIMIT }) {
  const out = []
  for (const kind of BTC_SCRIPT_KINDS) {
    const label = ADDRESS_KINDS.find(k => k.key === kind).label
    const res = { kind, label, balanceSats: 0, used: [], scanned: 0, unchecked: 0, failed: false, hitCap: false, aborted: false }
    out.push(res)
    if (isAborted()) {
      res.aborted = true
      continue
    }
    // Receive branch (0), then change (1). Change is skipped when the receive
    // branch was fully checked and has never been used: change outputs only
    // exist after a spend from a receive address.
    for (const change of [0, 1]) {
      const seen = new Map()
      const base = res.scanned
      const r = await discoverAddresses({
        derive: (start, n) => deriveAddresses(key, kind, n, { change, startIndex: start }),
        probe: async (addresses) => {
          let probed = await probe(addresses)
          // One more try for addresses that did not answer: an unchecked
          // address counts as unused, which could end the scan too early.
          const missed = probed.filter(p => p.active === null).map(p => p.address)
          if (missed.length > 0 && !isAborted()) {
            const again = new Map((await probe(missed)).map(p => [p.address, p]))
            probed = probed.map(p => again.get(p.address) || p)
          }
          for (const p of probed) seen.set(p.address, p)
          return probed
        },
        gapLimit,
        isAborted,
        onProgress: ({ scanned }) => onProgress && onProgress({ kind, label, change, scanned: base + scanned })
      })
      res.scanned += r.scanned
      res.unchecked += r.unchecked
      res.failed = res.failed || r.failed
      res.hitCap = res.hitCap || r.hitCap
      res.aborted = res.aborted || r.aborted
      for (const a of r.used) {
        const p = seen.get(a.address) || {}
        res.used.push({ path: a.path, address: a.address, balanceSats: p.balanceSats || 0, txCount: p.txCount || 0 })
        res.balanceSats += p.balanceSats || 0
      }
      const clean = !r.failed && !r.aborted && r.unchecked === 0
      if (!clean || r.used.length === 0) break
    }
  }
  return out
}

// check(chainid, addresses) -> { native, tokens } (see main/balance-check.js); may throw.
// Returns { addresses, chains: [{ chainid, chainname, error, unknown, holdings }] } where
// holdings = [{ symbol, token (contract or null), decimals, address, path, raw }] with raw > 0,
// and `unknown` counts individual lookups that failed on an otherwise working chain.
export async function scanEvm({ key, chains, check, isAborted = () => false, onProgress, count = EVM_ADDRESS_COUNT, concurrency = 4, retryDelayMs = 400 }) {
  const derived = deriveAddresses(key, 'evm', count)
  const pathOf = new Map(derived.map(d => [d.address.toLowerCase(), d.path]))
  const addresses = derived.map(d => d.address)
  const results = new Array(chains.length)
  let next = 0
  let done = 0

  async function checkChain(i) {
      const chain = chains[i]
      const res = { chainid: String(chain.chainid), chainname: chain.chainname, error: null, skipped: false, unknown: 0, holdings: [] }
      results[i] = res
      if (isAborted()) {
        res.skipped = true
        return
      }
      try {
        const data = await check(res.chainid, addresses)
        const add = (symbol, token, decimals, balances) => {
          for (const b of balances) {
            if (b.raw === null || b.raw === undefined) res.unknown++
            else if (BigInt(b.raw) > 0n) {
              res.holdings.push({ symbol, token, decimals, address: b.address, path: pathOf.get(b.address.toLowerCase()) || '', raw: String(b.raw) })
            }
          }
        }
        add(nativeSymbol(res.chainid), null, 18, data.native)
        for (const t of data.tokens) add(t.symbol, t.address, t.decimals, t.balances)
      } catch (err) {
        res.error = String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      }
  }

  async function worker() {
    while (next < chains.length) {
      await checkChain(next++)
      done++
      if (onProgress) onProgress({ done, total: chains.length, retrying: 0 })
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, chains.length) }, worker))

  // Public RPC endpoints throttle bursts; give each failed chain one more,
  // unhurried attempt before reporting it as unchecked.
  const failed = results.map((r, i) => (r.error ? i : -1)).filter(i => i >= 0)
  for (let n = 0; n < failed.length && !isAborted(); n++) {
    if (onProgress) onProgress({ done, total: chains.length, retrying: failed.length - n })
    if (retryDelayMs) await new Promise(r => setTimeout(r, retryDelayMs))
    await checkChain(failed[n])
  }
  return { addresses: derived, chains: results }
}
