// utils/timeFormatter.js
const UNITS = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000
};

/**
 * Parse a duration string into milliseconds.
 * Accepts single or combined units: "30s", "10m", "2h", "1d", "1w", "1h30m", "1d 12h".
 * Returns null when the input is not a valid duration.
 */
function parseTime(input) {
    if (!input) return null;
    const str = String(input).toLowerCase().replace(/\s+/g, '');
    if (!/^(\d+[smhdw])+$/.test(str)) return null;

    let total = 0;
    for (const [, value, unit] of str.matchAll(/(\d+)([smhdw])/g)) {
        total += parseInt(value, 10) * UNITS[unit];
    }
    return total > 0 ? total : null;
}

/**
 * Human readable duration, e.g. "1 day, 3 hours". `parts` limits how many units are shown.
 */
function formatDuration(ms, parts = 2) {
    if (ms === Infinity) return 'Lifetime';
    if (!ms || ms < 1000) return '0 seconds';

    const segments = [
        ['week', UNITS.w],
        ['day', UNITS.d],
        ['hour', UNITS.h],
        ['minute', UNITS.m],
        ['second', UNITS.s]
    ];

    const out = [];
    let remaining = ms;
    for (const [label, size] of segments) {
        const amount = Math.floor(remaining / size);
        if (amount > 0) {
            out.push(`${amount} ${label}${amount !== 1 ? 's' : ''}`);
            remaining -= amount * size;
        }
        if (out.length >= parts) break;
    }
    return out.join(', ');
}

/**
 * Discord timestamp markup. style: t, T, d, D, f, F, R
 */
function discordTimestamp(dateOrMs, style = 'f') {
    const ms = dateOrMs instanceof Date ? dateOrMs.getTime() : Number(dateOrMs);
    return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

function generateTransactionId() {
    const random = Math.random().toString(36).substring(2, 8);
    return `${Date.now().toString(36)}${random}`.toUpperCase();
}

module.exports = {
    parseTime,
    formatDuration,
    discordTimestamp,
    generateTransactionId
};
