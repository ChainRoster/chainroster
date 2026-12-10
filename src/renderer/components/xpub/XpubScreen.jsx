import React, { useState, useRef, useMemo } from 'react'
import { formatUnits } from 'ethers'
import { Button, Input, Spinner } from '../../evm-ui'
import { validateXpub } from '../../../shared/xpub'
import { scanBitcoin, scanEvm, EVM_ADDRESS_COUNT } from '../../../shared/balance-scan'

const warn = { color: 'var(--warning, #d19a26)' }
const muted = { color: 'var(--text-muted)', fontSize: 12 }

function amount(raw, decimals) {
  const s = formatUnits(BigInt(raw), decimals)
  const [whole, frac = ''] = s.split('.')
  const trimmed = frac.slice(0, 8).replace(/0+$/, '')
  const out = BigInt(whole).toLocaleString('en-US') + (trimmed ? '.' + trimmed : '')
  return out === '0' && BigInt(raw) > 0n ? '< 0.00000001' : out
}

const short = (k) => (k.length > 30 ? `${k.slice(0, 14)}…${k.slice(-8)}` : k)

function btcStatus(r) {
  if (r.failed) return 'Could not be checked (lookups failed)'
  if (r.aborted) return 'Stopped before finishing'
  const notes = []
  if (r.unchecked > 0) notes.push(`${r.unchecked} address${r.unchecked === 1 ? '' : 'es'} could not be checked`)
  if (r.hitCap) notes.push('still finding used addresses at the scan limit')
  return notes.join('; ')
}

function BitcoinResults({ results }) {
  const total = results.reduce((s, r) => s + r.balanceSats, 0)
  const incomplete = results.some(r => btcStatus(r))
  return (
    <div style={{ marginTop: 20 }}>
      <h3 style={{ marginBottom: 8 }}>
        Bitcoin: {amount(total, 8)} BTC
        {incomplete && <span style={{ ...warn, fontSize: 13, fontWeight: 400 }}> — incomplete, see below</span>}
      </h3>
      <div className="table-container">
        <table>
          <thead>
            <tr><th>Wallet type</th><th>Balance</th><th>Used addresses</th><th>Scanned</th><th>Notes</th></tr>
          </thead>
          <tbody>
            {results.map(r => (
              <React.Fragment key={r.kind}>
                <tr>
                  <td>{r.label}</td>
                  <td>{amount(r.balanceSats, 8)} BTC</td>
                  <td>{r.used.length}</td>
                  <td>{r.scanned}</td>
                  <td style={warn}>{btcStatus(r)}</td>
                </tr>
                {r.used.filter(u => u.balanceSats > 0).map(u => (
                  <tr key={u.address}>
                    <td colSpan={2} style={{ paddingLeft: 32 }}>
                      <span className="address-text">{u.address}</span> <span style={muted}>{u.path}</span>
                    </td>
                    <td colSpan={3}>{amount(u.balanceSats, 8)} BTC</td>
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function EvmResults({ result }) {
  const failed = result.chains.filter(c => c.error || c.skipped)
  const partial = result.chains.filter(c => !c.error && c.unknown > 0)
  const checked = result.chains.length - failed.length
  const rows = result.chains.flatMap(c => c.holdings.map(h => ({ ...h, chainname: c.chainname, chainid: c.chainid })))
  return (
    <div style={{ marginTop: 20 }}>
      <h3 style={{ marginBottom: 4 }}>
        EVM chains: {rows.length === 0 ? 'no balances found' : `${rows.length} balance${rows.length === 1 ? '' : 's'} found`}
      </h3>
      <div style={{ ...muted, marginBottom: 8 }}>
        Checked {checked} of {result.chains.length} chains for the first {result.addresses.length} addresses
        ({result.addresses[0].address} is 0/0): native coin and the tokens on the Tokens tab.
      </div>
      {rows.length > 0 && (
        <div className="table-container">
          <table>
            <thead><tr><th>Chain</th><th>Asset</th><th>Amount</th><th>Address</th></tr></thead>
            <tbody>
              {rows.map(h => (
                <tr key={`${h.chainid}:${h.token || 'native'}:${h.address}`}>
                  <td>{h.chainname}</td>
                  <td title={h.token || 'Native coin'}>{h.symbol}</td>
                  <td>{amount(h.raw, h.decimals)}</td>
                  <td><span className="address-text">{h.address}</span> <span style={muted}>{h.path}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {failed.length > 0 && (
        <div style={{ ...warn, fontSize: 13, marginTop: 10 }}>
          {failed.length} chain{failed.length === 1 ? '' : 's'} could not be checked, so balances there are unknown:
          <ul style={{ margin: '4px 0 0 18px' }}>
            {Object.entries(failed.reduce((groups, c) => {
              const why = c.skipped ? 'stopped before it was checked' : c.error
              ;(groups[why] = groups[why] || []).push(c.chainname)
              return groups
            }, {})).map(([why, names]) => <li key={why}><b>{names.join(', ')}</b>: {why}</li>)}
          </ul>
        </div>
      )}
      {partial.length > 0 && (
        <div style={{ ...warn, fontSize: 13, marginTop: 10 }}>
          Some token lookups failed on: {partial.map(c => `${c.chainname} (${c.unknown})`).join(', ')}.
          Check the token addresses on the Tokens tab.
        </div>
      )}
    </div>
  )
}

export default function XpubScreen() {
  const [text, setText] = useState('')
  const [doBitcoin, setDoBitcoin] = useState(true)
  const [doEvm, setDoEvm] = useState(true)
  const [vault, setVault] = useState(null) // { fileName, accounts } | { fileName, error }
  const [vaultPick, setVaultPick] = useState(null)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState('')
  const [btc, setBtc] = useState(null)
  const [evm, setEvm] = useState(null)
  const [checkedKey, setCheckedKey] = useState('')
  const [error, setError] = useState('')
  const abortRef = useRef(false)

  const key = text.trim()
  const info = useMemo(() => (key ? validateXpub(key) : null), [key])

  const clearResults = () => { setBtc(null); setEvm(null); setError(''); setCheckedKey('') }

  const handleText = (value) => {
    setText(value)
    setVaultPick(null)
    clearResults()
  }

  const handleOpenVault = async () => {
    const res = await window.api.openSeedVaultExport()
    if (!res) return
    setVault(res)
    setVaultPick(null)
  }

  const pickAccount = (a) => {
    setText(a.key)
    setVaultPick(a.id)
    setDoBitcoin(a.scope === 'bitcoin')
    setDoEvm(a.scope === 'evm')
    clearResults()
  }

  const handleCheck = async () => {
    abortRef.current = false
    clearResults()
    setRunning(true)
    setCheckedKey(key)
    const isAborted = () => abortRef.current
    try {
      if (doBitcoin) {
        setProgress('Bitcoin: starting…')
        const results = await scanBitcoin({
          key,
          probe: (addresses) => window.api.checkBitcoinBalances(addresses),
          isAborted,
          onProgress: ({ label, change, scanned }) =>
            setProgress(`${label}: ${scanned} addresses scanned${change ? ' (change)' : ''}`)
        })
        setBtc(results)
      }
      if (doEvm && !isAborted()) {
        setProgress('EVM chains: starting…')
        const all = await window.api.listChains()
        const chains = all.filter(c => (c.family || 'evm') === 'evm' && c.enabled !== false)
        if (chains.length === 0) throw new Error('No EVM chains are enabled — see the Chains tab.')
        const result = await scanEvm({
          key,
          chains,
          check: (chainId, addresses) => window.api.checkEvmBalances({ chainId, addresses }),
          isAborted,
          onProgress: ({ done, total, retrying }) =>
            setProgress(retrying ? `EVM chains: retrying ${retrying} that did not answer` : `EVM chains: ${done} of ${total} checked`)
        })
        setEvm(result)
      }
    } catch (err) {
      setError(err.message || 'Balance check failed')
    } finally {
      setRunning(false)
      setProgress('')
    }
  }

  const canCheck = info && info.ok && (doBitcoin || doEvm) && !running

  return (
    <div>
      <div className="screen-header">
        <h2>xpub balance check</h2>
        <Button variant="secondary" onClick={handleOpenVault} disabled={running}>
          Open Seed Vault export…
        </Button>
      </div>

      <div style={{ ...muted, marginBottom: 12, fontSize: 13 }}>
        Paste an extended <b>public</b> key to see what it currently holds. The key stays in this window:
        addresses are derived here, and only those addresses are sent to mempool.space and the chains' RPC
        providers. Nothing is saved.
      </div>

      {vault && (
        <div className="settings-section" style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 13, marginBottom: 8 }}>
            <b>{vault.fileName}</b>
            {vault.error
              ? <span style={{ color: 'var(--error)' }}> — {vault.error}</span>
              : <span style={muted}> — choose a key to check</span>}
            <Button variant="secondary" size="sm" style={{ marginLeft: 10 }} onClick={() => { setVault(null); setVaultPick(null) }}>
              Close file
            </Button>
          </div>
          {vault.accounts && (
            <div className="table-container" style={{ maxHeight: 260 }}>
              <table>
                <thead><tr><th></th><th>Label</th><th>Account</th><th>Path</th><th>Key</th></tr></thead>
                <tbody>
                  {vault.accounts.map(a => (
                    <tr key={a.id} style={a.scope ? { cursor: 'pointer' } : { opacity: 0.55 }} onClick={() => a.scope && !running && pickAccount(a)}>
                      <td>
                        <input type="radio" name="vault-account" checked={vaultPick === a.id} disabled={!a.scope || running} onChange={() => pickAccount(a)} />
                      </td>
                      <td>{a.wallet}</td>
                      <td>{a.name}</td>
                      <td>{a.path || (a.key ? 'unknown' : '')}</td>
                      <td>{a.key ? <span className="address-text">{short(a.key)}</span> : <span style={muted}>{a.reason}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="form-row" style={{ alignItems: 'center' }}>
        <div style={{ flex: 1 }}>
          <Input
            value={text}
            onChange={(e) => handleText(e.target.value)}
            placeholder="xpub… / ypub… / zpub…"
            spellCheck={false}
            disabled={running}
          />
        </div>
        <Button variant="primary" onClick={handleCheck} disabled={!canCheck}>
          {running ? 'Checking…' : 'Check'}
        </Button>
      </div>

      {info && !info.ok && <div className="form-error" style={{ marginTop: 6 }}>{info.error}</div>}
      {info && info.ok && (
        <div style={{ ...muted, marginTop: 4 }}>
          {info.format} · watch-only
          {info.depth !== 3 && (
            <span style={warn}>
              {' '}· depth {info.depth}: this is not an account-level key, so the derived addresses may not match your wallet
            </span>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 20, marginTop: 10, fontSize: 13, color: 'var(--text-secondary)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={doBitcoin} onChange={(e) => setDoBitcoin(e.target.checked)} disabled={running} />
          Bitcoin — native SegWit, Taproot, nested SegWit and legacy
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={doEvm} onChange={(e) => setDoEvm(e.target.checked)} disabled={running} />
          EVM chains — native coin and tokens, first {EVM_ADDRESS_COUNT} addresses
        </label>
      </div>

      {running && (
        <div style={{ marginTop: 14, fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <Spinner size={14} />
          <span>{progress}</span>
          <Button variant="secondary" size="sm" onClick={() => { abortRef.current = true }}>Stop</Button>
        </div>
      )}

      {error && <div className="form-error" style={{ marginTop: 12 }}>{error}</div>}
      {checkedKey && (btc || evm) && <div style={{ ...muted, marginTop: 16 }}>Results for {short(checkedKey)}</div>}
      {btc && <BitcoinResults results={btc} />}
      {evm && <EvmResults result={evm} />}
    </div>
  )
}
