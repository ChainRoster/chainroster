// Tokens the xpub balance check looks for out of the box: the major
// stablecoins on the largest EVM chains. Users edit the list on the Tokens tab.
//
// Every address here was read back from its chain (symbol, decimals) when it
// was added, and USDC addresses were checked against Circle's published list.
// `symbol` is the label shown in the app; a few contracts report a different
// on-chain symbol (e.g. USDT is "USDT0" / "USD₮0" on some chains) and bridged
// USDC reports plain "USDC", which is why the label is stored, not re-read.
export const DEFAULT_TOKENS = [
  // Ethereum
  { chainid: '1', symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
  { chainid: '1', symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
  { chainid: '1', symbol: 'DAI', address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18 },
  // BNB Smart Chain (18 decimals here, unlike everywhere else)
  { chainid: '56', symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
  { chainid: '56', symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
  { chainid: '56', symbol: 'DAI', address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18 },
  // Polygon
  { chainid: '137', symbol: 'USDT', address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 },
  { chainid: '137', symbol: 'USDC', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
  { chainid: '137', symbol: 'USDC.e', address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', decimals: 6 },
  { chainid: '137', symbol: 'DAI', address: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', decimals: 18 },
  // Arbitrum One
  { chainid: '42161', symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
  { chainid: '42161', symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  { chainid: '42161', symbol: 'USDC.e', address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', decimals: 6 },
  { chainid: '42161', symbol: 'DAI', address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18 },
  // OP Mainnet
  { chainid: '10', symbol: 'USDT', address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', decimals: 6 },
  { chainid: '10', symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
  { chainid: '10', symbol: 'USDC.e', address: '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', decimals: 6 },
  { chainid: '10', symbol: 'DAI', address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18 },
  // Base
  { chainid: '8453', symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
  { chainid: '8453', symbol: 'DAI', address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18 },
  // Avalanche C-Chain
  { chainid: '43114', symbol: 'USDT', address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', decimals: 6 },
  { chainid: '43114', symbol: 'USDC', address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', decimals: 6 },
  { chainid: '43114', symbol: 'DAI.e', address: '0xd586E7F844cEa2F87f50152665BCbc2C279D8d70', decimals: 18 }
]

// Ticker of each chain's native coin, for chains where it is not ETH. The
// chain list does not carry this. Anything unlisted is shown as "native coin"
// unless it is in ETH_CHAINS.
const NATIVE_SYMBOLS = {
  56: 'BNB', 204: 'BNB', 137: 'POL', 43114: 'AVAX', 100: 'xDAI', 42220: 'CELO',
  5000: 'MNT', 1284: 'GLMR', 1285: 'MOVR', 199: 'BTT', 50: 'XDC', 33139: 'APE',
  146: 'S', 80094: 'BERA', 143: 'MON', 999: 'HYPE', 1329: 'SEI', 9745: 'XPL'
}
const ETH_CHAINS = new Set([1, 10, 8453, 42161, 59144, 81457, 534352, 167000, 480, 130, 2741, 1923, 747474, 4326])

export function nativeSymbol(chainid) {
  const id = Number(chainid)
  if (NATIVE_SYMBOLS[id]) return NATIVE_SYMBOLS[id]
  return ETH_CHAINS.has(id) ? 'ETH' : 'native coin'
}
