// utils/giveawayManager.js
// Persistent giveaways stored in data/giveaways.json, keyed by giveaway ID.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { createEmbed, COLORS } = require('./embedBuilder');
const { discordTimestamp, formatDuration } = require('./timeFormatter');

const FILE = path.join(__dirname, '../data/giveaways.json');
const SWEEP_INTERVAL_MS = 15 * 1000;
const MESSAGE_UPDATE_DELAY_MS = 3000;
const MAX_WINNERS = 20;

let giveaways = {};
let client = null;
let sweepTimer = null;
const pendingUpdates = new Map();
const ending = new Set();

// ---------- Storage ----------

function loadGiveaways() {
    try {
        const raw = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
        giveaways = raw.trim() ? JSON.parse(raw) : {};
    } catch (error) {
        console.error('[giveaways] Failed to read giveaways.json:', error.message);
        giveaways = {};
    }

    // Migrate the old format: entries/winners were { userId, userTag, enteredAt } objects, host was createdBy.
    for (const giveaway of Object.values(giveaways)) {
        giveaway.entries = (giveaway.entries || []).map(e => (typeof e === 'string' ? e : e.userId)).filter(Boolean);
        giveaway.winners = (giveaway.winners || []).map(w => (typeof w === 'string' ? w : w.userId)).filter(Boolean);
        giveaway.rerollWinners = giveaway.rerollWinners || [];
        giveaway.hostId = giveaway.hostId || giveaway.createdBy || null;
        giveaway.requiredRoleId = giveaway.requiredRoleId || null;
        giveaway.ended = Boolean(giveaway.ended);
    }
    return giveaways;
}

function saveGiveaways() {
    try {
        const tmp = `${FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(giveaways, null, 2));
        fs.renameSync(tmp, FILE);
        return true;
    } catch (error) {
        console.error('[giveaways] Failed to save giveaways.json:', error.message);
        return false;
    }
}

// ---------- Lookups ----------

function getGiveaway(id) {
    return giveaways[id] || null;
}

function getAllGiveaways() {
    return giveaways;
}

function guildIdOf(giveaway) {
    return giveaway.guildId || client?.channels.cache.get(giveaway.channelId)?.guildId || null;
}

/** Giveaways belonging to a guild, newest first. filter: 'active' | 'ended' | 'all' */
function getGuildGiveaways(guildId, filter = 'all') {
    return Object.values(giveaways)
        .filter(g => guildIdOf(g) === guildId)
        .filter(g => filter === 'all' || (filter === 'active' ? !g.ended : g.ended))
        .sort((a, b) => b.createdAt - a.createdAt);
}

/** Find a giveaway in a guild by giveaway ID or by its message ID. */
function findGiveaway(guildId, idOrMessageId) {
    if (!idOrMessageId) return null;
    const giveaway = giveaways[idOrMessageId] ||
        Object.values(giveaways).find(g => g.messageId === idOrMessageId);
    if (!giveaway) return null;
    const ownerGuild = guildIdOf(giveaway);
    return !ownerGuild || ownerGuild === guildId ? giveaway : null;
}

// ---------- Message rendering ----------

function buildGiveawayMessage(giveaway) {
    const fields = [
        { name: 'Winners', value: String(giveaway.winnerCount), inline: true },
        { name: 'Entries', value: String(giveaway.entries.length), inline: true },
        giveaway.ended
            ? { name: 'Ended', value: discordTimestamp(giveaway.endedAt || giveaway.endsAt, 'R'), inline: true }
            : { name: 'Ends', value: `${discordTimestamp(giveaway.endsAt, 'R')} (${discordTimestamp(giveaway.endsAt, 'f')})`, inline: true },
        giveaway.hostId && { name: 'Hosted By', value: `<@${giveaway.hostId}>`, inline: true },
        giveaway.requiredRoleId && { name: 'Required Role', value: `<@&${giveaway.requiredRoleId}>`, inline: true }
    ];

    if (giveaway.ended) {
        fields.push({
            name: giveaway.winners.length === 1 ? 'Winner' : 'Winners',
            value: giveaway.winners.length ? giveaway.winners.map(id => `<@${id}>`).join(', ') : 'No valid entries'
        });
        if (giveaway.rerollWinners?.length) {
            fields.push({ name: 'Rerolled Winners', value: giveaway.rerollWinners.map(id => `<@${id}>`).join(', ') });
        }
    }

    const embed = createEmbed({
        color: giveaway.ended ? COLORS.NEUTRAL : COLORS.PRIMARY,
        title: giveaway.prize,
        description: giveaway.ended
            ? 'This giveaway has ended.'
            : (giveaway.description || 'Press the button below to enter.'),
        fields,
        footer: `Giveaway ID: ${giveaway.id}`,
        timestamp: new Date(giveaway.ended ? (giveaway.endedAt || giveaway.endsAt) : giveaway.endsAt)
    });

    const button = new ButtonBuilder()
        .setCustomId(`giveaway_enter_${giveaway.id}`)
        .setStyle(giveaway.ended ? ButtonStyle.Secondary : ButtonStyle.Primary)
        .setLabel(giveaway.ended ? 'Giveaway Ended' : 'Enter Giveaway')
        .setDisabled(giveaway.ended);

    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button)] };
}

// Legacy helper kept for compatibility.
function createGiveawayEmbed(giveaway) {
    const { embeds, components } = buildGiveawayMessage(giveaway);
    return { embed: embeds[0], row: components[0] };
}

async function fetchGiveawayMessage(giveaway) {
    if (!client || !giveaway.messageId) return null;
    const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
    if (!channel?.isTextBased()) return null;
    return channel.messages.fetch(giveaway.messageId).catch(() => null);
}

// Entry counts change often; batch message edits to avoid rate limits.
function scheduleMessageUpdate(id) {
    if (pendingUpdates.has(id)) return;
    pendingUpdates.set(id, setTimeout(async () => {
        pendingUpdates.delete(id);
        const giveaway = giveaways[id];
        if (!giveaway) return;
        const message = await fetchGiveawayMessage(giveaway);
        if (message) await message.edit(buildGiveawayMessage(giveaway)).catch(() => {});
    }, MESSAGE_UPDATE_DELAY_MS));
}

// ---------- Lifecycle ----------

/**
 * Create and post a giveaway.
 * options: { channel, prize, description, winnerCount, durationMs, hostId, requiredRoleId }
 */
async function createGiveaway(options) {
    const id = `${Date.now()}${crypto.randomInt(100, 999)}`;
    const giveaway = {
        id,
        guildId: options.channel.guildId,
        channelId: options.channel.id,
        messageId: null,
        prize: options.prize,
        description: options.description || null,
        winnerCount: Math.min(Math.max(1, options.winnerCount), MAX_WINNERS),
        hostId: options.hostId,
        requiredRoleId: options.requiredRoleId || null,
        entries: [],
        winners: [],
        createdAt: Date.now(),
        endsAt: Date.now() + options.durationMs,
        ended: false
    };

    const message = await options.channel.send(buildGiveawayMessage(giveaway));
    giveaway.messageId = message.id;
    giveaways[id] = giveaway;
    saveGiveaways();
    console.log(`[giveaways] Created ${id} in #${options.channel.name} (${formatDuration(options.durationMs)})`);
    return giveaway;
}

function addEntry(id, userId) {
    const giveaway = giveaways[id];
    if (!giveaway || giveaway.ended || giveaway.entries.includes(userId)) return false;
    giveaway.entries.push(userId);
    saveGiveaways();
    scheduleMessageUpdate(id);
    return true;
}

function removeEntry(id, userId) {
    const giveaway = giveaways[id];
    if (!giveaway || giveaway.ended || !giveaway.entries.includes(userId)) return false;
    giveaway.entries = giveaway.entries.filter(e => e !== userId);
    saveGiveaways();
    scheduleMessageUpdate(id);
    return true;
}

/** Pick up to `count` random winners from `pool`, skipping users that left the server. */
async function pickWinners(giveaway, count, pool) {
    const candidates = [...pool];
    for (let i = candidates.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    const guild = client?.guilds.cache.get(guildIdOf(giveaway));
    const winners = [];
    for (const userId of candidates) {
        if (winners.length >= count) break;
        if (guild) {
            const member = await guild.members.fetch(userId).catch(() => null);
            if (!member) continue;
            if (giveaway.requiredRoleId && !member.roles.cache.has(giveaway.requiredRoleId)) continue;
        }
        winners.push(userId);
    }
    return winners;
}

async function announce(giveaway, winners, rerolled = false) {
    const channel = await client?.channels.fetch(giveaway.channelId).catch(() => null);
    if (!channel?.isTextBased()) return;

    const link = giveaway.messageId
        ? `https://discord.com/channels/${guildIdOf(giveaway)}/${giveaway.channelId}/${giveaway.messageId}`
        : null;

    const embed = createEmbed({
        color: winners.length ? COLORS.SUCCESS : COLORS.WARNING,
        title: rerolled ? 'Giveaway Rerolled' : 'Giveaway Ended',
        description: winners.length
            ? `Congratulations ${winners.map(id => `<@${id}>`).join(', ')}! You won **${giveaway.prize}**.`
            : `No valid entries were found for **${giveaway.prize}**, so no winner could be chosen.`,
        fields: [
            { name: 'Entries', value: String(giveaway.entries.length), inline: true },
            giveaway.hostId && { name: 'Hosted By', value: `<@${giveaway.hostId}>`, inline: true },
            link && { name: 'Giveaway', value: `[Jump to message](${link})`, inline: true }
        ],
        footer: `Giveaway ID: ${giveaway.id}`
    });

    await channel.send({
        content: winners.length ? winners.map(id => `<@${id}>`).join(' ') : undefined,
        embeds: [embed],
        allowedMentions: { users: winners }
    }).catch(error => console.error(`[giveaways] Failed to announce ${giveaway.id}:`, error.message));

    for (const userId of winners) {
        const user = await client.users.fetch(userId).catch(() => null);
        if (!user) continue;
        await user.send({
            embeds: [createEmbed({
                color: COLORS.SUCCESS,
                title: 'You Won a Giveaway',
                description: `You won **${giveaway.prize}**${channel.guild ? ` in **${channel.guild.name}**` : ''}.` +
                    (giveaway.hostId ? `\nContact <@${giveaway.hostId}> to claim your prize.` : ''),
                fields: [link && { name: 'Giveaway', value: `[Jump to message](${link})` }]
            })]
        }).catch(() => {});
    }
}

/** End a giveaway now. Returns { giveaway, winners } or null when not found / already ended. */
async function endGiveaway(id) {
    const giveaway = giveaways[id];
    if (!giveaway || giveaway.ended || ending.has(id)) return null;

    ending.add(id);
    try {
        const winners = await pickWinners(giveaway, giveaway.winnerCount, giveaway.entries);
        giveaway.ended = true;
        giveaway.endedAt = Date.now();
        giveaway.winners = winners;
        saveGiveaways();

        clearTimeout(pendingUpdates.get(id));
        pendingUpdates.delete(id);
        const message = await fetchGiveawayMessage(giveaway);
        if (message) await message.edit(buildGiveawayMessage(giveaway)).catch(() => {});

        await announce(giveaway, winners);
        console.log(`[giveaways] Ended ${id} with ${winners.length} winner(s)`);
        return { giveaway, winners };
    } finally {
        ending.delete(id);
    }
}

/** Reroll an ended giveaway. Previous winners are excluded when possible. */
async function rerollGiveaway(id, count) {
    const giveaway = giveaways[id];
    if (!giveaway || !giveaway.ended) return null;

    const wanted = Math.min(Math.max(1, count || giveaway.winnerCount), MAX_WINNERS);
    // Original winners are kept; rerolled winners are recorded separately and never drawn twice.
    giveaway.rerollWinners = giveaway.rerollWinners || [];
    const previous = new Set([...giveaway.winners, ...giveaway.rerollWinners]);
    const fresh = giveaway.entries.filter(e => !previous.has(e));
    const winners = await pickWinners(giveaway, wanted, fresh);

    giveaway.rerollWinners.push(...winners);
    giveaway.rerolledAt = Date.now();
    saveGiveaways();

    const message = await fetchGiveawayMessage(giveaway);
    if (message) await message.edit(buildGiveawayMessage(giveaway)).catch(() => {});
    await announce(giveaway, winners, true);
    return { giveaway, winners };
}

/** Delete a giveaway and its message. */
async function deleteGiveaway(id) {
    const giveaway = giveaways[id];
    if (!giveaway) return false;
    const message = await fetchGiveawayMessage(giveaway);
    if (message) await message.delete().catch(() => {});
    clearTimeout(pendingUpdates.get(id));
    pendingUpdates.delete(id);
    delete giveaways[id];
    saveGiveaways();
    return true;
}

async function sweep() {
    const now = Date.now();
    for (const giveaway of Object.values(giveaways)) {
        if (!giveaway.ended && giveaway.endsAt <= now) {
            await endGiveaway(giveaway.id).catch(error =>
                console.error(`[giveaways] Failed to end ${giveaway.id}:`, error.message));
        }
    }
}

/** Called once the client is ready: backfills guild IDs and ends overdue giveaways. */
async function init(readyClient) {
    client = readyClient;
    let changed = false;
    for (const giveaway of Object.values(giveaways)) {
        if (!giveaway.guildId) {
            const guildId = guildIdOf(giveaway);
            if (guildId) {
                giveaway.guildId = guildId;
                changed = true;
            }
        }
    }
    if (changed) saveGiveaways();

    const active = Object.values(giveaways).filter(g => !g.ended).length;
    console.log(`[giveaways] Tracking ${active} active giveaway(s)`);

    await sweep();
    if (sweepTimer) clearInterval(sweepTimer);
    sweepTimer = setInterval(() => sweep().catch(() => {}), SWEEP_INTERVAL_MS);
    sweepTimer.unref?.();
}

loadGiveaways();

module.exports = {
    MAX_WINNERS,
    init,
    loadGiveaways,
    saveGiveaways,
    getGiveaway,
    getAllGiveaways,
    getGuildGiveaways,
    findGiveaway,
    buildGiveawayMessage,
    createGiveawayEmbed,
    createGiveaway,
    addEntry,
    removeEntry,
    endGiveaway,
    rerollGiveaway,
    deleteGiveaway
};
