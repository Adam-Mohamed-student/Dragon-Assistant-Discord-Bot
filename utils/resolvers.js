// utils/resolvers.js
// Helpers for turning prefix-command arguments (mentions, IDs, names) into Discord objects.

function extractId(arg) {
    if (!arg) return null;
    const match = String(arg).match(/^<(?:@!?|@&|#)?(\d{17,20})>$|^(\d{17,20})$/);
    return match ? (match[1] || match[2]) : null;
}

/** Resolve a guild member from a mention, ID, username or display name. */
async function resolveMember(guild, arg) {
    if (!arg) return null;
    const id = extractId(arg);
    if (id) return guild.members.fetch(id).catch(() => null);

    const query = String(arg).toLowerCase();
    const matchFn = m =>
        m.user.username.toLowerCase() === query ||
        m.displayName.toLowerCase() === query ||
        m.user.tag?.toLowerCase() === query;

    const cached = guild.members.cache.find(matchFn);
    if (cached) return cached;

    // Only exact matches: Discord's search is prefix-based, and guessing could target the wrong member.
    const fetched = await guild.members.fetch({ query: String(arg), limit: 10 }).catch(() => null);
    return fetched?.find(matchFn) || null;
}

/** Resolve any Discord user (does not need to be in the guild) from a mention or ID. */
async function resolveUser(client, arg) {
    const id = extractId(arg);
    if (!id) return null;
    return client.users.fetch(id).catch(() => null);
}

/** Resolve a channel from a mention, ID or exact name. */
function resolveChannel(guild, arg) {
    if (!arg) return null;
    const id = extractId(arg);
    if (id) return guild.channels.cache.get(id) || null;
    const name = String(arg).toLowerCase().replace(/^#/, '');
    return guild.channels.cache.find(c => c.name.toLowerCase() === name) || null;
}

/** Resolve a role from a mention, ID or exact name. */
function resolveRole(guild, arg) {
    if (!arg) return null;
    const id = extractId(arg);
    if (id) return guild.roles.cache.get(id) || null;
    const name = String(arg).toLowerCase().replace(/^@/, '');
    return guild.roles.cache.find(r => r.name.toLowerCase() === name) || null;
}

module.exports = {
    extractId,
    resolveMember,
    resolveUser,
    resolveChannel,
    resolveRole
};
