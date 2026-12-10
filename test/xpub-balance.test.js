import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { Interface, AbiCoder, getAddress } from 'ethers'
import { deriveAddresses, validateXpub } from '../src/shared/xpub'
import { normalizeAddress } from '../src/shared/address-validator'
import { scanBitcoin, scanEvm, BTC_SCRIPT_KINDS, EVM_ADDRESS_COUNT } from '../src/shared/balance-scan'
import { parseSeedVaultWatchOnly } from '../src/shared/seedvault-import'
import { DEFAULT_TOKENS, nativeSymbol } from '../src/shared/default-tokens'
import { checkEvmBalances, checkBitcoinBalances, lookupToken, MULTICALL3 } from '../src/main/balance-check'
import { loadTokens, saveTokens, resetTokens, normalizeTokens } from '../src/main/token-store'
import { useTempDataDir, removeDataDir, readJson, writeJson } from './helpers'

const ZPUB = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
// BIP-86 test vector: account key at m/86'/0'/0' of the "abandon … about" mnemonic.
const TAPROOT_XPUB = 'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ'
const XPRV = 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'
const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'seedvault-watch-only.json'), 'utf-8')

describe('Taproot (BIP-86) derivation', () => {
  it('matches the BIP-86 test vectors', () => {
    const receive = deriveAddresses(TAPROOT_XPUB, 'btc-taproot', 2)
    expect(receive[0].address).toBe('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr')
    expect(receive[1].address).toBe('bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh')
    const change = deriveAddresses(TAPROOT_XPUB, 'btc-taproot', 1, { change: 1 })
    expect(change[0].address).toBe('bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7')
  })

  it('produces addresses the validator recognises as Bitcoin P2TR', () => {
    const [a] = deriveAddresses(ZPUB, 'btc-taproot', 1)
    expect(normalizeAddress(a.address)).toMatchObject({ family: 'bitcoin', subtype: 'p2tr' })
  })
})

describe('scanBitcoin', () => {
  // Fake chain state: address -> { txCount, balanceSats }
  const prober = (state, log = []) => async (addresses) => {
    log.push(addresses)
    return addresses.map(address => {
      const s = state[address]
      if (s === 'error') return { address, active: null, error: 'boom' }
      return { address, active: !!s, txCount: s ? s.txCount : 0, balanceSats: s ? s.balanceSats : 0 }
    })
  }
  const addr = (kind, i, change = 0) => deriveAddresses(ZPUB, kind, 1, { change, startIndex: i })[0].address

  it('checks all four wallet types and totals balances on receive and change branches', async () => {
    const state = {
      [addr('btc-segwit', 0)]: { txCount: 2, balanceSats: 0 },
      [addr('btc-segwit', 3)]: { txCount: 1, balanceSats: 5000 },
      [addr('btc-segwit', 1, 1)]: { txCount: 1, balanceSats: 700 },
      [addr('btc-taproot', 25)]: { txCount: 1, balanceSats: 42 },
      [addr('btc-legacy', 0)]: { txCount: 1, balanceSats: 9 }
    }
    const res = await scanBitcoin({ key: ZPUB, probe: prober(state) })
    expect(res.map(r => r.kind)).toEqual(BTC_SCRIPT_KINDS)
    const by = Object.fromEntries(res.map(r => [r.kind, r]))
    expect(by['btc-segwit'].balanceSats).toBe(5700)
    expect(by['btc-segwit'].used.map(u => u.path)).toEqual(['0/0', '0/3', '1/1'])
    // 0/25 is beyond the gap limit of 20 from index 0, so it is NOT found —
    // standard wallets would not have issued it either.
    expect(by['btc-taproot'].balanceSats).toBe(0)
    expect(by['btc-legacy'].balanceSats).toBe(9)
    expect(by['btc-nested']).toMatchObject({ balanceSats: 0, used: [], failed: false, unchecked: 0 })
  })

  it('skips the change branch only when the receive branch is cleanly unused', async () => {
    const log = []
    const res = await scanBitcoin({ key: ZPUB, probe: prober({}, log) })
    expect(res.every(r => r.scanned === 20)).toBe(true)
    expect(log).toHaveLength(4)
  })

  it('reports failed lookups instead of calling the wallet empty', async () => {
    const state = {}
    for (let i = 0; i < 20; i++) state[addr('btc-nested', i)] = 'error'
    state[addr('btc-legacy', 5)] = 'error'
    const res = await scanBitcoin({ key: ZPUB, probe: prober(state) })
    const by = Object.fromEntries(res.map(r => [r.kind, r]))
    expect(by['btc-nested'].failed).toBe(true)
    expect(by['btc-legacy'].unchecked).toBe(1)
    expect(by['btc-segwit']).toMatchObject({ failed: false, unchecked: 0 })
  })

  it('retries an address that did not answer before counting it as unchecked', async () => {
    const flaky = addr('btc-segwit', 4)
    let failures = 0
    const res = await scanBitcoin({
      key: ZPUB,
      probe: async (addresses) => addresses.map(address => {
        if (address === flaky && failures++ === 0) return { address, active: null, error: 'HTTP 429' }
        return { address, active: address === flaky, txCount: address === flaky ? 1 : 0, balanceSats: address === flaky ? 321 : 0 }
      })
    })
    expect(res[0]).toMatchObject({ kind: 'btc-segwit', balanceSats: 321, unchecked: 0 })
  })

  it('stops when aborted and marks the remaining types', async () => {
    let calls = 0
    const res = await scanBitcoin({ key: ZPUB, probe: prober({}), isAborted: () => ++calls > 2 })
    expect(res).toHaveLength(4)
    expect(res.some(r => r.aborted)).toBe(true)
  })
})

describe('scanEvm', () => {
  const chains = [{ chainid: '1', chainname: 'Ethereum Mainnet' }, { chainid: '56', chainname: 'BNB Smart Chain Mainnet' }, { chainid: '999999', chainname: 'Broken' }]

  it('collects non-zero native and token balances per chain and surfaces failures', async () => {
    const seen = []
    const res = await scanEvm({
      key: ZPUB,
      chains,
      retryDelayMs: 0,
      check: async (chainid, addresses) => {
        seen.push([chainid, addresses.length])
        if (chainid === '999999') throw new Error("Error invoking remote method 'balances:evm': Error: ethCall failed")
        return {
          native: addresses.map((address, i) => ({ address, raw: i === 0 && chainid === '56' ? '1500000000000000000' : '0' })),
          tokens: chainid === '1'
            ? [{ symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, balances: addresses.map((address, i) => ({ address, raw: i === 2 ? '2500000' : i === 3 ? null : '0' })) }]
            : []
        }
      }
    })
    expect(res.addresses).toHaveLength(EVM_ADDRESS_COUNT)
    expect(seen.every(([, n]) => n === EVM_ADDRESS_COUNT)).toBe(true)
    // The failing chain is tried twice (one retry); working chains once.
    expect(seen.map(s => s[0]).sort()).toEqual(['1', '56', '999999', '999999'])
    const [eth, bnb, broken] = res.chains
    expect(eth.holdings).toEqual([{ symbol: 'USDC', token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, address: res.addresses[2].address, path: '0/2', raw: '2500000' }])
    expect(eth.unknown).toBe(1)
    expect(bnb.holdings).toMatchObject([{ symbol: 'BNB', token: null, path: '0/0', raw: '1500000000000000000' }])
    expect(broken).toMatchObject({ error: 'ethCall failed', holdings: [] })
  })

  it('recovers a chain whose first attempt was throttled', async () => {
    let n = 0
    const res = await scanEvm({
      key: ZPUB,
      chains: [chains[0]],
      retryDelayMs: 0,
      check: async (_c, addresses) => {
        if (n++ === 0) throw new Error('HTTP 429')
        return { native: addresses.map(address => ({ address, raw: '7' })), tokens: [] }
      }
    })
    expect(res.chains[0].error).toBeNull()
    expect(res.chains[0].holdings).toHaveLength(EVM_ADDRESS_COUNT)
  })

  it('derives standard EVM addresses (m/44\'/60\'/0\' key → 0/i)', async () => {
    const eth = parseSeedVaultWatchOnly(FIXTURE).accounts.find(a => a.chain === 'eth')
    const res = await scanEvm({ key: eth.key, chains: [], check: async () => ({ native: [], tokens: [] }) })
    // First address of the "abandon … about" mnemonic, as shown by every wallet.
    expect(res.addresses[0].address).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94')
  })
})

describe('checkEvmBalances (Multicall3)', () => {
  const mc = new Interface([
    'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])'
  ])
  const A = ['0x9858EfFD232B4033E47d90003D41EC34EcaEda94', '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0']
  const tokens = DEFAULT_TOKENS
  const u = (n) => AbiCoder.defaultAbiCoder().encode(['uint256'], [n])

  it('asks for native + every configured token of that chain in one call and decodes the answers', async () => {
    const calls = []
    const ethCall = async (chainId, to, data) => {
      const [list] = mc.decodeFunctionData('aggregate3', data)
      calls.push({ chainId, to, n: list.length, targets: list.map(c => c.target) })
      // native: 1, 2 wei; then tokens: (index+1)*10, with one failed sub-call
      return mc.encodeFunctionResult('aggregate3', [list.map((c, i) => (i === 3 ? [false, '0x'] : [true, u(i < 2 ? i + 1 : (i + 1) * 10)]))])
    }
    const res = await checkEvmBalances('1', A.map(a => a.toLowerCase()), tokens, ethCall)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ chainId: '1', to: MULTICALL3, n: 2 + 3 * 2 })
    expect(calls[0].targets.slice(2)).toEqual([
      '0xdAC17F958D2ee523a2206206994597C13D831ec7', '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      '0x6B175474E89094C44Da98b954EedeAC495271d0F', '0x6B175474E89094C44Da98b954EedeAC495271d0F'])
    expect(res.native).toEqual([{ address: A[0], raw: '1' }, { address: A[1], raw: '2' }])
    expect(res.tokens.map(t => t.symbol)).toEqual(['USDT', 'USDC', 'DAI'])
    expect(res.tokens[0].balances).toEqual([{ address: A[0], raw: '30' }, { address: A[1], raw: null }])
    expect(res.tokens[2].balances[1]).toEqual({ address: A[1], raw: '80' })
  })

  it('checks native only on a chain with no configured tokens', async () => {
    const ethCall = async (_c, _t, data) => {
      const [list] = mc.decodeFunctionData('aggregate3', data)
      expect(list).toHaveLength(2)
      return mc.encodeFunctionResult('aggregate3', [list.map(() => [true, u(0)])])
    }
    expect((await checkEvmBalances('4326', A, tokens, ethCall)).tokens).toEqual([])
  })

  it('fails loudly when Multicall3 is missing or the answer is malformed', async () => {
    await expect(checkEvmBalances('1', A, tokens, async () => '0x')).rejects.toThrow(/no usable answer/)
    await expect(checkEvmBalances('1', A, tokens, async () => '0x1234')).rejects.toThrow(/Unexpected response/)
    await expect(checkEvmBalances('1', ['not-an-address'], tokens, async () => '0x')).rejects.toThrow()
    await expect(checkEvmBalances('1', [], tokens, async () => '0x')).rejects.toThrow(/No addresses/)
  })
})

describe('checkBitcoinBalances', () => {
  let dir
  afterEach(() => dir && removeDataDir(dir))

  it('returns balances, and null (not zero) for an address that could not be checked', async () => {
    dir = useTempDataDir()
    const [a, b] = deriveAddresses(ZPUB, 'btc-segwit', 2).map(x => x.address)
    const provider = {
      checkActivity: async (_chain, address) => {
        if (address === b) throw new Error('HTTP 429')
        return { active: true, typeInfo: { txCount: 3, balanceSats: 1234 } }
      }
    }
    expect(await checkBitcoinBalances([a, b], provider)).toEqual([
      { address: a, active: true, txCount: 3, balanceSats: 1234 },
      { address: b, active: null, error: 'HTTP 429' }
    ])
    await expect(checkBitcoinBalances(['0x9858EfFD232B4033E47d90003D41EC34EcaEda94'], provider)).rejects.toThrow()
  })
})

describe('lookupToken', () => {
  const erc20 = new Interface(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
  it('reads symbol and decimals, and rejects a non-contract or mistyped address', async () => {
    const ethCall = async (_c, _to, data) =>
      data === erc20.encodeFunctionData('decimals') ? erc20.encodeFunctionResult('decimals', [6]) : erc20.encodeFunctionResult('symbol', ['USDC'])
    expect(await lookupToken('1', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', ethCall))
      .toEqual({ address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 })
    await expect(lookupToken('1', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', async () => '0x')).rejects.toThrow(/No token contract/)
    // One character changed: EIP-55 checksum no longer matches.
    await expect(lookupToken('1', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB49', ethCall)).rejects.toThrow(/typos/)
  })
})

describe('token store', () => {
  let dir
  afterEach(() => dir && removeDataDir(dir))

  it('ships checksummed, unique defaults limited to stablecoins', () => {
    expect(normalizeTokens(DEFAULT_TOKENS)).toEqual(DEFAULT_TOKENS)
    for (const t of DEFAULT_TOKENS) {
      expect(t.address).toBe(getAddress(t.address))
      expect(t.symbol).toMatch(/^(USDT|USDC|USDC\.e|DAI|DAI\.e)$/)
    }
    // BNB Chain stablecoins use 18 decimals; a 6 here would overstate balances a trillion-fold.
    expect(DEFAULT_TOKENS.filter(t => t.chainid === '56').every(t => t.decimals === 18)).toBe(true)
    expect(DEFAULT_TOKENS.find(t => t.chainid === '1' && t.symbol === 'USDT').decimals).toBe(6)
  })

  it('returns defaults until saved, persists edits, and resets', () => {
    dir = useTempDataDir()
    expect(loadTokens()).toEqual(DEFAULT_TOKENS)
    expect(fs.existsSync(path.join(dir, 'tokens.json'))).toBe(false)
    const mine = [{ chainid: 1, symbol: ' PYUSD ', address: '0x6c3ea9036406852006290770bedfcaba0e23a0e8', decimals: '6' }]
    expect(saveTokens(mine)).toEqual([{ chainid: '1', symbol: 'PYUSD', address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8', decimals: 6 }])
    expect(readJson(dir, 'tokens.json')).toHaveLength(1)
    expect(loadTokens()).toHaveLength(1)
    expect(saveTokens([])).toEqual([])
    expect(loadTokens()).toEqual([])
    expect(resetTokens()).toEqual(DEFAULT_TOKENS)
  })

  it('rejects bad entries and falls back to defaults on a damaged file', () => {
    dir = useTempDataDir()
    const ok = DEFAULT_TOKENS[0]
    expect(() => saveTokens([{ ...ok, address: '0xdAC17F958D2ee523a2206206994597C13D831ec8' }])).toThrow(/typos/)
    expect(() => saveTokens([{ ...ok, decimals: 6.5 }])).toThrow(/decimals/)
    expect(() => saveTokens([{ ...ok, symbol: '' }])).toThrow(/symbol/)
    expect(() => saveTokens([{ ...ok, chainid: 'bitcoin' }])).toThrow(/chain id/)
    expect(() => saveTokens([ok, { ...ok, symbol: 'DUP', address: ok.address.toLowerCase() }])).toThrow(/already in the list/)
    expect(fs.existsSync(path.join(dir, 'tokens.json'))).toBe(false)
    writeJson(dir, 'tokens.json', [{ nonsense: true }])
    expect(loadTokens()).toEqual(DEFAULT_TOKENS)
  })

  it('names native coins', () => {
    expect([1, 56, 137, 43114, 8453, 123456789].map(nativeSymbol)).toEqual(['ETH', 'BNB', 'POL', 'AVAX', 'ETH', 'native coin'])
  })
})

describe('Seed Vault watch-only import', () => {
  it('reads a real export: keys are selectable, address-only and unsupported entries are explained', () => {
    const { accounts } = parseSeedVaultWatchOnly(FIXTURE)
    expect(accounts.map(a => [a.wallet, a.chain, a.scope])).toEqual([
      ['Test vector wallet', 'btc-segwit', 'bitcoin'],
      ['Test vector wallet', 'eth', 'evm'],
      ['Test vector wallet', 'tron', null],
      ['Test vector wallet', 'sol', null],
      ['Pasted key', 'btc-legacy', 'bitcoin']
    ])
    expect(accounts[0]).toMatchObject({ key: ZPUB, path: "m/84'/0'/0'", name: 'Bitcoin -- Native SegWit (BIP84)' })
    expect(accounts[2].reason).toMatch(/not available/)
    expect(accounts[3]).toMatchObject({ key: null, reason: expect.stringMatching(/addresses only/) })
    expect(accounts[4].path).toBeNull()
    for (const a of accounts.filter(x => x.key)) expect(validateXpub(a.key).ok).toBe(true)
  })

  it('refuses other files, encrypted exports, and private keys', () => {
    expect(() => parseSeedVaultWatchOnly('U2FsdGVkX1+abc')).toThrow(/Not a JSON file/)
    expect(() => parseSeedVaultWatchOnly('[{"address":"0x"}]')).toThrow(/Not a Seed Vault watch-only export/)
    expect(() => parseSeedVaultWatchOnly(JSON.stringify({ format: 'seedvault-watch-only', version: 2, wallets: [] }))).toThrow(/version/)
    expect(() => parseSeedVaultWatchOnly(JSON.stringify({ format: 'seedvault-watch-only', version: 1, wallets: [] }))).toThrow(/no accounts/)
    const doc = JSON.parse(FIXTURE)
    doc.wallets[0].accounts[0].key = XPRV
    doc.wallets[0].label = 'evil\nlabel'
    const [first] = parseSeedVaultWatchOnly(JSON.stringify(doc)).accounts
    expect(first).toMatchObject({ key: null, scope: null, wallet: 'evil label', reason: expect.stringMatching(/PRIVATE/) })
  })
})
