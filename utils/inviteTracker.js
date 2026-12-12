// utils/inviteTracker.js
// Keeps a cache of each guild's invite uses so we can tell which invite a new member used.
// Requires the bot to have Manage Server in the guild; otherwise tracking is silently skipped.
const { PermissionsBitField } = require('discord.js');

// guildId -> Map(code -> { uses, maxUses, inviterId })
const cache = new Map();

function canTrack(guild) {
    return Boolean(guild.members.me?.permissions.has(PermissionsBitField.Flags.ManageGuild));
}

function snapshot(invite) {
    return { uses: invite.uses ?? 0, maxUses: invite.maxUses ?? 0, inviterId: invite.inviter?.id || invite.inviterId || null };
}

async function cacheGuild(guild) {
    if (!canTrack(guild)) return false;
    const invites = await guild.invites.fetch().catch(() => null);
    if (!invites) return false;
    cache.set(guild.id, new Map(invites.map(invite => [invite.code, snapshot(invite)])));
    return true;
}

async function init(client) {
    const results = await Promise.all(client.guilds.cache.map(guild => cacheGuild(guild)));
    const tracked = results.filter(Boolean).length;
    console.log(`[invites] Tracking invites in ${tracked}/${client.guilds.cache.size} servers.`);
}

function handleInviteCreate(invite) {
    if (!invite.guild) return;
    if (!cache.has(invite.guild.id)) cache.set(invite.guild.id, new Map());
    cache.get(invite.guild.id).set(invite.code, snapshot(invite));
}

// Invites that hit their max uses are deleted the moment they are used, so the entry is kept
// until the next refresh in findUsedInvite; only expired/manually revoked ones are dropped here.
function handleInviteDelete(invite) {
    if (!invite.guild) return;
    const entries = cache.get(invite.guild.id);
    const entry = entries?.get(invite.code);
    if (entry && !(entry.maxUses && entry.uses + 1 >= entry.maxUses)) entries.delete(invite.code);
}

function removeGuild(guildId) {
    cache.delete(guildId);
}

/**
 * Works out which invite a member joined with.
 * Returns { code, inviter (User|null), uses } or null when unknown.
 */
async function findUsedInvite(member) {
    const guild = member.guild;
    if (!canTrack(guild)) return null;

    const previous = cache.get(guild.id);
    const current = await guild.invites.fetch().catch(() => null);
    if (!current) return null;

    let used = null;
    if (previous) {
        for (const invite of current.values()) {
            const before = previous.get(invite.code);
            if ((before?.uses ?? 0) < (invite.uses ?? 0)) {
                used = { code: invite.code, inviter: invite.inviter || null, uses: invite.uses };
                break;
            }
        }

        // An invite that hit its max uses is deleted, so it no longer appears in `current`.
        if (!used) {
            for (const [code, before] of previous) {
                if (current.has(code)) continue;
                if (before.maxUses && before.uses + 1 >= before.maxUses) {
                    const inviter = before.inviterId
                        ? await member.client.users.fetch(before.inviterId).catch(() => null)
                        : null;
                    used = { code, inviter, uses: before.uses + 1 };
                    break;
                }
            }
        }
    }

    cache.set(guild.id, new Map(current.map(invite => [invite.code, snapshot(invite)])));
    return used;
}

module.exports = {
    init,
    cacheGuild,
    removeGuild,
    handleInviteCreate,
    handleInviteDelete,
    findUsedInvite
};
