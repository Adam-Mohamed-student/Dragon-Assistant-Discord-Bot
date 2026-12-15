// utils/warningManager.js
// Per-guild warning storage.
// data/warnings.json layout: { "<guildId>": { "<userId>": [warning, ...] }, "legacy": { "<userId>": [...] } }
// "legacy" holds warnings from the old global format (no guild recorded); they are shown in every guild.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '../data/warnings.json');
const LEGACY = 'legacy';

let store = {};

function save() {
    try {
        // Write to a temp file first so a crash mid-write cannot truncate warnings.json.
        const tmp = `${FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
        fs.renameSync(tmp, FILE);
        return true;
    } catch (error) {
        console.error('[warnings] Failed to save warnings:', error.message);
        return false;
    }
}

function load() {
    try {
        const raw = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
        store = raw.trim() ? JSON.parse(raw) : {};
    } catch (error) {
        console.error('[warnings] Failed to read warnings.json, starting empty:', error.message);
        store = {};
        return;
    }

    // Migrate the old global format: top-level userId -> [warnings]
    let migrated = 0;
    for (const [key, value] of Object.entries(store)) {
        if (key !== LEGACY && Array.isArray(value)) {
            store[LEGACY] = store[LEGACY] || {};
            store[LEGACY][key] = [...(store[LEGACY][key] || []), ...value];
            delete store[key];
            migrated++;
        }
    }
    if (migrated) {
        console.log(`[warnings] Migrated warnings for ${migrated} users to the legacy bucket.`);
        save();
    }
}

function nextId(guildId) {
    let max = 0;
    for (const list of Object.values(store[guildId] || {})) {
        for (const warning of list) {
            const n = parseInt(warning.id, 10);
            if (Number.isInteger(n) && n < 1e9 && n > max) max = n;
        }
    }
    return String(max + 1);
}

function addWarning(guildId, userId, moderatorId, reason) {
    store[guildId] = store[guildId] || {};
    store[guildId][userId] = store[guildId][userId] || [];

    const warning = {
        id: nextId(guildId),
        moderatorId,
        reason: reason || 'No reason provided',
        timestamp: Date.now()
    };
    store[guildId][userId].push(warning);
    save();
    return warning;
}

// Guild warnings plus any legacy warnings (flagged with legacy: true), oldest first.
function getUserWarnings(guildId, userId) {
    const own = store[guildId]?.[userId] || [];
    const legacy = (store[LEGACY]?.[userId] || []).map(w => ({ ...w, legacy: true }));
    return [...legacy, ...own].sort((a, b) => a.timestamp - b.timestamp);
}

function getWarningCount(guildId, userId) {
    return getUserWarnings(guildId, userId).length;
}

function removeWarning(guildId, userId, warningId) {
    for (const bucket of [guildId, LEGACY]) {
        const list = store[bucket]?.[userId];
        if (!list) continue;
        const index = list.findIndex(w => String(w.id) === String(warningId));
        if (index === -1) continue;

        const [removed] = list.splice(index, 1);
        if (!list.length) delete store[bucket][userId];
        save();
        return removed;
    }
    return null;
}

// Clears guild and legacy warnings for the user. Returns how many were removed.
function clearWarnings(guildId, userId) {
    let removed = 0;
    for (const bucket of [guildId, LEGACY]) {
        if (store[bucket]?.[userId]) {
            removed += store[bucket][userId].length;
            delete store[bucket][userId];
        }
    }
    if (removed) save();
    return removed;
}

function getTotalWarnings(guildId = null) {
    const buckets = guildId ? [store[guildId] || {}] : Object.values(store);
    let total = 0;
    for (const users of buckets) {
        for (const list of Object.values(users)) total += list.length;
    }
    return total;
}

load();

module.exports = {
    addWarning,
    getUserWarnings,
    getWarningCount,
    removeWarning,
    clearWarnings,
    getTotalWarnings,
    reloadWarnings: load
};
