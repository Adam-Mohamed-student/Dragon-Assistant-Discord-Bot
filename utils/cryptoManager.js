// utils/cryptoManager.js
// Single owner of crypto wallet data.
//   data/crypto.json          userId  -> { coin: { address, setAt, updatedAt } }
//   data/server_payments.json guildId -> { crypto: { coin: { address, setAt, updatedAt, setBy } }, paypal: { email, setAt, updatedAt, setBy } }
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../data');
const CRYPTO_FILE = path.join(DATA_DIR, 'crypto.json');
const SERVER_FILE = path.join(DATA_DIR, 'server_payments.json');

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const EVM = new RegExp('^0x[a-fA-F0-9]{40}$');
const SOLANA = new RegExp(`^${BASE58}{32,44}$`);
const TRON = new RegExp(`^T${BASE58}{33}$`);

// Supported coins. `patterns` are basic sanity checks, not full checksum validation.
const COINS = {
    btc: {
        name: 'Bitcoin',
        network: 'Bitcoin',
        patterns: [/^(bc1|BC1)[a-zA-HJ-NP-Z0-9]{25,87}$/, new RegExp(`^[13]${BASE58}{25,34}$`)]
    },
    ltc: {
        name: 'Litecoin',
        network: 'Litecoin',
        patterns: [/^(ltc1|LTC1)[a-zA-HJ-NP-Z0-9]{25,87}$/, new RegExp(`^[LM3]${BASE58}{26,33}$`)]
    },
    eth: { name: 'Ethereum', network: 'Ethereum (ERC-20)', patterns: [EVM] },
    sol: { name: 'Solana', network: 'Solana', patterns: [SOLANA] },
    usdt: { name: 'Tether', network: 'ERC-20 / BEP-20 / TRC-20 / Solana', patterns: [EVM, TRON, SOLANA] },
    usdc: { name: 'USD Coin', network: 'ERC-20 / BEP-20 / Solana', patterns: [EVM, SOLANA] },
    bnb: { name: 'BNB', network: 'BNB Smart Chain (BEP-20)', patterns: [EVM, /^bnb1[a-z0-9]{38}$/] }
};

const ALIASES = {
    bitcoin: 'btc',
    litecoin: 'ltc',
    ethereum: 'eth',
    ether: 'eth',
    solana: 'sol',
    tether: 'usdt',
    binance: 'bnb'
};

let cryptoData = {};
let serverData = {};

// ---------- File helpers ----------

function readJson(file) {
    try {
        if (!fs.existsSync(file)) return {};
        const raw = fs.readFileSync(file, 'utf8');
        return raw.trim() ? JSON.parse(raw) : {};
    } catch (error) {
        console.error(`[crypto] Could not read ${path.basename(file)}: ${error.message}`);
        // Keep a copy of the unreadable file so it is never silently overwritten.
        try { fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* ignore */ }
        return {};
    }
}

function writeJson(file, data) {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, file);
        return true;
    } catch (error) {
        console.error(`[crypto] Could not write ${path.basename(file)}: ${error.message}`);
        return false;
    }
}

// Older versions stored either plain strings or { address, setAt }. Normalise to one shape.
function normaliseEntry(value) {
    if (typeof value === 'string') {
        return { address: value.trim(), setAt: null, updatedAt: null };
    }
    if (value && typeof value === 'object' && value.address) {
        return {
            ...value,
            address: String(value.address).trim(),
            setAt: value.setAt ?? null,
            updatedAt: value.updatedAt ?? value.setAt ?? null
        };
    }
    return null;
}

function normaliseUserData(data) {
    let changed = false;
    const result = {};
    for (const [userId, coins] of Object.entries(data || {})) {
        if (!coins || typeof coins !== 'object') { changed = true; continue; }
        const clean = {};
        for (const [rawCoin, value] of Object.entries(coins)) {
            const coin = normaliseCoin(rawCoin) || rawCoin.toLowerCase();
            const entry = normaliseEntry(value);
            if (!entry) { changed = true; continue; }
            if (coin !== rawCoin || typeof value === 'string' || value.updatedAt === undefined) changed = true;
            clean[coin] = entry;
        }
        if (Object.keys(clean).length) result[userId] = clean;
        else changed = true;
    }
    return { result, changed };
}

// ---------- Load / save ----------

function loadData() {
    const { result, changed } = normaliseUserData(readJson(CRYPTO_FILE));
    cryptoData = result;
    if (changed || !fs.existsSync(CRYPTO_FILE)) writeJson(CRYPTO_FILE, cryptoData);

    serverData = readJson(SERVER_FILE);
    console.log(`[crypto] Loaded wallets for ${Object.keys(cryptoData).length} users and ${Object.keys(serverData).length} servers.`);
    return cryptoData;
}

function saveData() {
    return writeJson(CRYPTO_FILE, cryptoData);
}

function saveServerData() {
    return writeJson(SERVER_FILE, serverData);
}

function reloadData() {
    return loadData();
}

// ---------- Coins / validation ----------

/** Map user input (e.g. "SOL", "solana") to a supported coin key, or null. */
function normaliseCoin(input) {
    if (!input) return null;
    const key = String(input).toLowerCase().trim();
    if (COINS[key]) return key;
    return ALIASES[key] || null;
}

function getCoinInfo(coin) {
    const key = normaliseCoin(coin);
    return key ? { key, ...COINS[key] } : null;
}

function getSupportedCoins() {
    return Object.keys(COINS);
}

/** Returns null if the address looks valid for the coin, otherwise a reason string. */
function validateAddress(coin, address) {
    const key = normaliseCoin(coin);
    if (!key) return `Unsupported coin. Supported coins: ${getSupportedCoins().map(c => c.toUpperCase()).join(', ')}.`;
    const value = String(address || '').trim();
    if (!value) return 'Please provide a wallet address.';
    if (/\s/.test(value)) return 'Wallet addresses cannot contain spaces.';
    if (!COINS[key].patterns.some(pattern => pattern.test(value))) {
        return `That does not look like a valid ${COINS[key].name} (${key.toUpperCase()}) address. Accepted networks: ${COINS[key].network}.`;
    }
    return null;
}

// ---------- User wallets ----------

/** A user's address for a coin, always a string or null. */
function getAddress(userId, coin) {
    const key = normaliseCoin(coin);
    if (!key) return null;
    return cryptoData[userId]?.[key]?.address || null;
}

function getEntry(userId, coin) {
    const key = normaliseCoin(coin);
    return key ? cryptoData[userId]?.[key] || null : null;
}

function setAddress(userId, coin, address) {
    const key = normaliseCoin(coin);
    if (!key) return false;
    const now = Date.now();
    const existing = cryptoData[userId]?.[key];
    const previousCoins = cryptoData[userId];
    cryptoData[userId] = { ...(previousCoins || {}), [key]: {
        address: String(address).trim(),
        setAt: existing?.setAt || now,
        updatedAt: now
    } };
    if (saveData()) return true;
    if (previousCoins) cryptoData[userId] = previousCoins;
    else delete cryptoData[userId];
    return false;
}

/** { coin: address } for a user (plain strings), or null when none are saved. */
function getAllAddresses(userId) {
    const coins = cryptoData[userId];
    if (!coins || !Object.keys(coins).length) return null;
    const out = {};
    for (const coin of getSupportedCoins()) {
        if (coins[coin]?.address) out[coin] = coins[coin].address;
    }
    // Keep any legacy coins that are no longer in the supported list.
    for (const [coin, entry] of Object.entries(coins)) {
        if (!out[coin] && entry?.address) out[coin] = entry.address;
    }
    return out;
}

function getAllEntries(userId) {
    return cryptoData[userId] ? { ...cryptoData[userId] } : {};
}

function removeAddress(userId, coin) {
    const key = normaliseCoin(coin) || String(coin).toLowerCase();
    if (!cryptoData[userId]?.[key]) return false;
    const previousCoins = cryptoData[userId];
    const nextCoins = { ...previousCoins };
    delete nextCoins[key];
    if (Object.keys(nextCoins).length) cryptoData[userId] = nextCoins;
    else delete cryptoData[userId];
    if (saveData()) return true;
    cryptoData[userId] = previousCoins;
    return false;
}

function removeAllAddresses(userId) {
    if (!cryptoData[userId]) return false;
    const previousCoins = cryptoData[userId];
    delete cryptoData[userId];
    if (saveData()) return true;
    cryptoData[userId] = previousCoins;
    return false;
}

/**
 * Move all wallets from one user to another.
 * mode: 'replace' (target's wallets are discarded) or 'merge' (source wins on conflicts).
 */
function transferCrypto(fromUserId, toUserId, mode = 'replace') {
    if (!cryptoData[fromUserId]) return false;
    const source = cryptoData[fromUserId];
    cryptoData[toUserId] = mode === 'merge' ? { ...(cryptoData[toUserId] || {}), ...source } : source;
    delete cryptoData[fromUserId];
    return saveData();
}

function getAllUserData() {
    return cryptoData;
}

// ---------- Server payment methods ----------

function getServerPayments(guildId) {
    return serverData[guildId] || { crypto: {}, paypal: null };
}

function ensureServer(guildId) {
    if (!serverData[guildId]) serverData[guildId] = { crypto: {}, paypal: null };
    if (!serverData[guildId].crypto) serverData[guildId].crypto = {};
    return serverData[guildId];
}

function getServerAddress(guildId, coin) {
    const key = normaliseCoin(coin);
    return key ? serverData[guildId]?.crypto?.[key]?.address || null : null;
}

function setServerAddress(guildId, coin, address, setBy) {
    const key = normaliseCoin(coin);
    if (!key) return false;
    const server = ensureServer(guildId);
    const now = Date.now();
    server.crypto[key] = {
        address: String(address).trim(),
        setAt: server.crypto[key]?.setAt || now,
        updatedAt: now,
        setBy: setBy || null
    };
    return saveServerData();
}

function removeServerAddress(guildId, coin) {
    const key = normaliseCoin(coin);
    if (!key || !serverData[guildId]?.crypto?.[key]) return false;
    delete serverData[guildId].crypto[key];
    return saveServerData();
}

function getServerPaypal(guildId) {
    return serverData[guildId]?.paypal?.email || null;
}

function setServerPaypal(guildId, email, setBy) {
    const server = ensureServer(guildId);
    const now = Date.now();
    server.paypal = { email, setAt: server.paypal?.setAt || now, updatedAt: now, setBy: setBy || null };
    return saveServerData();
}

function removeServerPaypal(guildId) {
    if (!serverData[guildId]?.paypal) return false;
    serverData[guildId].paypal = null;
    return saveServerData();
}

loadData();

module.exports = {
    COINS,
    loadData,
    saveData,
    reloadData,
    normaliseCoin,
    getCoinInfo,
    getSupportedCoins,
    validateAddress,
    getAddress,
    getEntry,
    setAddress,
    getAllAddresses,
    getAllEntries,
    removeAddress,
    removeAllAddresses,
    transferCrypto,
    getAllUserData,
    getServerPayments,
    getServerAddress,
    setServerAddress,
    removeServerAddress,
    getServerPaypal,
    setServerPaypal,
    removeServerPaypal
};
