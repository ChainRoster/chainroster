import React, { useState } from 'react'
import TabBar from './components/TabBar'
import StatusBar from './components/StatusBar'
import AddressesScreen from './components/addresses/AddressesScreen'
import XpubScreen from './components/xpub/XpubScreen'
import TokensScreen from './components/tokens/TokensScreen'
import ChainsScreen from './components/chains/ChainsScreen'
import SettingsScreen from './components/settings/SettingsScreen'
import UpdateLayer from './components/UpdateLayer'

const TABS = ['Addresses', 'xpub', 'Tokens', 'Chains', 'Settings']

export default function App() {
  const [activeTab, setActiveTab] = useState('Addresses')

  return (
    <div className="app">
      <TabBar tabs={TABS} active={activeTab} onChange={setActiveTab} />
      <div className="app-content">
        {activeTab === 'Addresses' && <AddressesScreen />}
        {/* Kept mounted so a running check and its results survive a tab switch. */}
        <div style={{ display: activeTab === 'xpub' ? 'block' : 'none' }}><XpubScreen /></div>
        {activeTab === 'Tokens' && <TokensScreen />}
        {activeTab === 'Chains' && <ChainsScreen />}
        {activeTab === 'Settings' && <SettingsScreen />}
      </div>
      <StatusBar />
      <UpdateLayer />
    </div>
  )
}
