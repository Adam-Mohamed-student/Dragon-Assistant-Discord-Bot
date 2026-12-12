// utils/dataManager.js
// JSON storage for receipts, PayPal emails and (legacy) warnings.
// Crypto wallets are owned by utils/cryptoManager.js; the crypto helpers below only delegate to it.
const fs = require('fs');
const path = require('path');
const cryptoManager = require('./cryptoManager');

const dataPath = path.join(__dirname, '../data');
if (!fs.existsSync(dataPath)) fs.mkdirSync(dataPath, { recursive: true });

let warnings = {};
let receipts = {};
let paypalData = {};

function safeReadJSON(filePath) {
    try {
        if (!fs.existsSync(filePath)) return {};
        const data = fs.readFileSync(filePath, 'utf8');
        return data.trim() ? JSON.parse(data) : {};
    } catch (error) {
        console.error(`[data] Could not read ${path.basename(filePath)}: ${error.message}`);
        try { fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
        return {};
    }
}

function safeWriteJSON(filePath, data) {
    try {
        const tmp = `${filePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, filePath);
        return true;
    } catch (error) {
        console.error(`[data] Could not write ${path.basename(filePath)}: ${error.message}`);
        return false;
    }
}

function loadData() {
    warnings = safeReadJSON(path.join(dataPath, 'warnings.json'));
    receipts = safeReadJSON(path.join(dataPath, 'receipts.json'));
    paypalData = safeReadJSON(path.join(dataPath, 'paypal.json'));
    console.log(`[data] Loaded ${Object.keys(receipts).length} receipts and ${Object.keys(paypalData).length} PayPal records.`);
}

/** Save one of the managed data sets. `crypto` is forwarded to cryptoManager. */
function saveData(type, data) {
    if (type === 'crypto') return cryptoManager.saveData();
    if (type === 'warnings' && data) warnings = data;
    if (type === 'receipts' && data) receipts = data;
    if (type === 'paypal' && data) paypalData = data;
    return safeWriteJSON(path.join(dataPath, `${type}.json`), data);
}

// ---------- Warnings (legacy; see utils/warningManager.js) ----------

function addWarning(userId, moderatorId, reason) {
    if (!warnings[userId]) warnings[userId] = [];
    const warning = {
        id: Date.now().toString(),
        moderatorId,
        reason: reason || 'No reason provided',
        timestamp: Date.now(),
        date: new Date().toISOString()
    };
    warnings[userId].push(warning);
    saveData('warnings', warnings);
    return warning;
}

function getUserWarnings(userId) {
    return warnings[userId] || [];
}

function getWarningCount(userId) {
    return warnings[userId]?.length || 0;
}

function clearWarnings(userId) {
    if (!warnings[userId]) return false;
    delete warnings[userId];
    saveData('warnings', warnings);
    return true;
}

function removeWarning(userId, warningId) {
    if (!warnings[userId]) return false;
    const before = warnings[userId].length;
    warnings[userId] = warnings[userId].filter(w => w.id !== warningId);
    const removed = warnings[userId].length !== before;
    if (!warnings[userId].length) delete warnings[userId];
    saveData('warnings', warnings);
    return removed;
}

function getAllWarnings() {
    return warnings;
}

// ---------- Receipts ----------

function addReceipt(receiptData) {
    const receiptId = receiptData.transactionId || Date.now().toString(36).toUpperCase();
    receipts[receiptId] = {
        ...receiptData,
        timestamp: receiptData.timestamp || Date.now(),
        transactionId: receiptId
    };
    saveData('receipts', receipts);
    return receipts[receiptId];
}

function getReceipt(receiptId) {
    if (!receiptId) return null;
    return receipts[receiptId] || receipts[String(receiptId).toUpperCase()] || receipts[String(receiptId).toLowerCase()] || null;
}

function updateReceipt(receiptId, changes) {
    const receipt = getReceipt(receiptId);
    if (!receipt) return null;
    Object.assign(receipt, changes);
    saveData('receipts', receipts);
    return receipt;
}

/** Receipts for a customer, newest first. Optionally limited to one guild. */
function getUserReceipts(userId, guildId = null) {
    return Object.values(receipts)
        .filter(r => r.customerId === userId && (!guildId || !r.guildId || r.guildId === guildId))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

function deleteReceipt(receiptId) {
    const receipt = getReceipt(receiptId);
    if (!receipt) return false;
    delete receipts[receipt.transactionId];
    saveData('receipts', receipts);
    return true;
}

function getAllReceipts() {
    return receipts;
}

// ---------- PayPal ----------

function setPayPalEmail(userId, email) {
    const now = Date.now();
    paypalData[userId] = {
        ...(paypalData[userId] || {}),
        email,
        setAt: paypalData[userId]?.setAt || now,
        updatedAt: now
    };
    saveData('paypal', paypalData);
    return true;
}

function getPayPalEmail(userId) {
    return paypalData[userId]?.email || null;
}

function getPayPalData(userId) {
    return paypalData[userId] || null;
}

function removePayPalEmail(userId) {
    if (!paypalData[userId]?.email) return false;
    delete paypalData[userId];
    saveData('paypal', paypalData);
    return true;
}

function setPayPalTOS(userId, moderatorId) {
    if (!paypalData[userId]) paypalData[userId] = {};
    paypalData[userId].tosSetBy = moderatorId;
    paypalData[userId].tosSetAt = Date.now();
    saveData('paypal', paypalData);
    return true;
}

function getAllPayPalData() {
    return paypalData;
}

// ---------- Crypto (delegates to cryptoManager) ----------

function setCryptoAddress(userId, type, address) {
    return cryptoManager.setAddress(userId, type, address);
}

function getCryptoAddress(userId, type) {
    return cryptoManager.getAddress(userId, type);
}

/** All crypto data when called without arguments, otherwise one user's (or one coin's) data. */
function getCryptoData(userId, type) {
    if (!userId) return cryptoManager.getAllUserData();
    if (type) return cryptoManager.getEntry(userId, type);
    return cryptoManager.getAllEntries(userId);
}

function getAllCryptoData() {
    return cryptoManager.getAllUserData();
}

// ---------- Legacy getters / setters ----------

function getWarnings() { return warnings; }
function getReceipts() { return receipts; }
function getPaypalData() { return paypalData; }

function setWarnings(data) { saveData('warnings', data); }
function setReceipts(data) { saveData('receipts', data); }
function setPaypalData(data) { saveData('paypal', data); }

for (const file of ['warnings.json', 'receipts.json', 'paypal.json']) {
    const filePath = path.join(dataPath, file);
    if (!fs.existsSync(filePath)) safeWriteJSON(filePath, {});
}

loadData();

module.exports = {
    loadData,
    saveData,

    addWarning,
    getUserWarnings,
    getWarningCount,
    clearWarnings,
    removeWarning,
    getAllWarnings,

    addReceipt,
    getReceipt,
    updateReceipt,
    getUserReceipts,
    deleteReceipt,
    getAllReceipts,

    setPayPalEmail,
    getPayPalEmail,
    getPayPalData,
    removePayPalEmail,
    setPayPalTOS,
    getAllPayPalData,

    setCryptoAddress,
    getCryptoAddress,
    getCryptoData,
    getAllCryptoData,

    getWarnings,
    getReceipts,
    getPaypalData,
    setWarnings,
    setReceipts,
    setPaypalData
};
