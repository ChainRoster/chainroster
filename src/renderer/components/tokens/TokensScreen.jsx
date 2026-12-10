import React, { useState, useEffect, useMemo } from 'react'
import { Button, Input, Select, Field, EmptyState } from '../../evm-ui'
import useChains from '../../hooks/useChains'

const clean = (err) => String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export default function TokensScreen() {
  const { chains } = useChains()
  const [tokens, setTokens] = useState(null)
  const [error, setError] = useState('')
  const [chainId, setChainId] = useState('1')
  const [address, setAddress] = useState('')
  const [symbol, setSymbol] = useState('')
  const [decimals, setDecimals] = useState('')
  const [looking, setLooking] = useState(false)

  useEffect(() => {
    window.api.listTokens().then(setTokens).catch(err => setError(clean(err)))
  }, [])

  const evmChains = useMemo(
    () => chains.filter(c => (c.family || 'evm') === 'evm' && c.enabled !== false),
    [chains]
  )
  const chainName = (id) => (chains.find(c => String(c.chainid) === String(id)) || {}).chainname || `Chain ${id}`

  const save = async (next) => {
    setError('')
    try {
      setTokens(await window.api.saveTokens(next))
      return true
    } catch (err) {
      setError(clean(err))
      return false
    }
  }

  const handleLookup = async () => {
    setLooking(true)
    setError('')
    try {
      const t = await window.api.lookupToken({ chainId, address })
      setAddress(t.address)
      setSymbol(t.symbol)
      setDecimals(String(t.decimals))
    } catch (err) {
      setError(clean(err))
    } finally {
      setLooking(false)
    }
  }

  const handleAdd = async () => {
    const ok = await save([...tokens, { chainid: chainId, symbol, address, decimals: decimals === '' ? NaN : Number(decimals) }])
    if (ok) { setAddress(''); setSymbol(''); setDecimals('') }
  }

  const handleReset = async () => {
    if (!window.confirm('Replace the token list with the built-in stablecoin defaults? Tokens you added will be removed.')) return
    setError('')
    try {
      setTokens(await window.api.resetTokens())
    } catch (err) {
      setError(clean(err))
    }
  }

  if (!tokens) return <EmptyState title={error || 'Loading tokens…'} />

  const sorted = [...tokens].sort((a, b) => Number(a.chainid) - Number(b.chainid) || a.symbol.localeCompare(b.symbol))

  return (
    <div>
      <div className="screen-header">
        <h2>Tokens ({tokens.length})</h2>
        <Button variant="secondary" onClick={handleReset}>Reset to defaults</Button>
      </div>
      <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 12 }}>
        Token contracts the xpub balance check looks for, per chain, in addition to each chain's native coin.
        A wrong contract address shows a wrong balance, so copy addresses from the issuer or a block explorer.
      </div>

      <div className="form-row" style={{ alignItems: 'flex-end', marginBottom: 6 }}>
        <div style={{ flex: 2 }}>
          <Field label="Chain">
            <Select value={chainId} onChange={(e) => setChainId(e.target.value)}>
              {evmChains.map(c => <option key={c.chainid} value={String(c.chainid)}>{c.chainname}</option>)}
            </Select>
          </Field>
        </div>
        <div style={{ flex: 4 }}>
          <Field label="Contract address">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" spellCheck={false} />
          </Field>
        </div>
        <div style={{ flex: 1 }}>
          <Field label="Symbol">
            <Input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="USDC" />
          </Field>
        </div>
        <div style={{ flex: 1 }}>
          <Field label="Decimals">
            <Input value={decimals} onChange={(e) => setDecimals(e.target.value.replace(/\D/g, ''))} placeholder="6" />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="secondary" onClick={handleLookup} disabled={looking || !address.trim()} title="Read the symbol and decimals from the contract">
            {looking ? 'Reading…' : 'Look up'}
          </Button>
          <Button variant="primary" onClick={handleAdd} disabled={!address.trim() || !symbol.trim() || decimals === ''}>
            Add
          </Button>
        </div>
      </div>
      {error && <div className="form-error" style={{ marginBottom: 10 }}>{error}</div>}

      {sorted.length === 0 ? (
        <EmptyState title="No tokens" description="Only native coins will be checked. Add a token above or reset to the defaults." />
      ) : (
        <div className="table-container" style={{ marginTop: 10 }}>
          <table>
            <thead><tr><th>Chain</th><th>Symbol</th><th>Contract</th><th>Decimals</th><th></th></tr></thead>
            <tbody>
              {sorted.map(t => (
                <tr key={`${t.chainid}:${t.address}`}>
                  <td>{chainName(t.chainid)}</td>
                  <td>{t.symbol}</td>
                  <td><span className="address-text">{t.address}</span></td>
                  <td>{t.decimals}</td>
                  <td style={{ textAlign: 'right' }}>
                    <Button variant="secondary" size="sm" onClick={() => save(tokens.filter(x => x !== t))}>Remove</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
