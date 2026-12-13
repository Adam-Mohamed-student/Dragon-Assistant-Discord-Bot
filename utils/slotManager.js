// utils/slotManager.js
// Seller slots: a channel owned by one member, with an optional expiry and a daily
// @everyone/@here ping allowance. Stored in data/slots.json, keyed by channel ID.
//
// Lifecycle: create -> (24h warning to owner) -> expire (owner locked, staff get
// Renew / Delete / Ignore buttons) -> renew or delete. Staff can also revoke/restore.
const fs = require('fs');
const path = require('path');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, OverwriteType } = require('discord.js');
const { createEmbed, COLORS } = require('./embedBuilder');
const { getServerConfig } = require('./serverConfig');
const { formatDuration, discordTimestamp } = require('./timeFormatter');

const FILE = path.join(__dirname, '../data/slots.json');
const SWEEP_INTERVAL_MS = 30 * 1000;
const PING_WINDOW_MS = 24 * 60 * 60 * 1000;
const WARN_BEFORE_MS = 24 * 60 * 60 * 1000;
const IGNORE_SNOOZE_MS = 24 * 60 * 60 * 1000;
const HISTORY_LIMIT = 25;

let slots = {};
let client = null;
let sweepTimer = null;
let sweeping = false;

// ---------- Storage ----------

function loadSlots() {
    try {
        const raw = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
        const parsed = raw.trim() ? JSON.parse(raw) : {};
        // Older versions kept an array of slots.
        slots = Array.isArray(parsed)
            ? Object.fromEntries(parsed.filter(s => s?.channelId).map(s => [s.channelId, s]))
            : parsed;
    } catch (error) {
        console.error('[slots] Failed to read slots.json:', error.message);
        slots = {};
    }

    for (const slot of Object.values(slots)) {
        slot.pingLimit = slot.pingLimit ?? (slot.allowedMentions?.['@everyone'] ? 1 : 0);
        slot.pingsUsed = slot.pingsUsed || 0;
        slot.history = slot.history || [];
        slot.isExpired = Boolean(slot.isExpired);
        slot.revoked = Boolean(slot.revoked);
    }
    return slots;
}

function saveSlots() {
    try {
        const tmp = `${FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(slots, null, 2));
        fs.renameSync(tmp, FILE);
        return true;
    } catch (error) {
        console.error('[slots] Failed to save slots.json:', error.message);
        return false;
    }
}

function addHistory(slot, action, byUserId, details) {
    slot.history.push({ action, by: byUserId || null, at: Date.now(), details: details || null });
    if (slot.history.length > HISTORY_LIMIT) slot.history.splice(0, slot.history.length - HISTORY_LIMIT);
}

// ---------- Lookups ----------

function getSlot(channelId) {
    return slots[channelId] || null;
}

function getGuildSlots(guildId) {
    return Object.values(slots)
        .filter(s => s.guildId === guildId)
        .sort((a, b) => (a.expirationTime ?? Infinity) - (b.expirationTime ?? Infinity));
}

function getUserSlots(guildId, userId) {
    return getGuildSlots(guildId).filter(s => s.userId === userId);
}

function statusOf(slot) {
    if (slot.revoked) return 'Revoked';
    if (slot.isExpired) return 'Expired';
    return 'Active';
}

// ---------- Permissions ----------

function ownerPermissions(slot, active) {
    return {
        ViewChannel: true,
        SendMessages: active,
        EmbedLinks: active,
        AttachFiles: active,
        MentionEveryone: active && slot.pingLimit > 0 && slot.pingsUsed < slot.pingLimit
    };
}

async function applyOwnerPermissions(slot, reason) {
    const channel = await client?.channels.fetch(slot.channelId).catch(() => null);
    if (!channel) return false;
    const active = !slot.isExpired && !slot.revoked;
    await channel.permissionOverwrites.edit(slot.userId, ownerPermissions(slot, active), { reason, type: OverwriteType.Member });
    return true;
}

// Start from the category's overwrites so slot channels keep the category's visibility rules.
function buildOverwrites(guild, parent, slot) {
    const merged = new Map();
    for (const overwrite of parent?.permissionOverwrites.cache.values() || []) {
        merged.set(overwrite.id, { id: overwrite.id, type: overwrite.type, allow: overwrite.allow.bitfield, deny: overwrite.deny.bitfield });
    }

    const add = (id, type, allow = [], deny = []) => {
        const current = merged.get(id) || { id, type, allow: 0n, deny: 0n };
        for (const flag of allow) { current.allow |= flag; current.deny &= ~flag; }
        for (const flag of deny) { current.deny |= flag; current.allow &= ~flag; }
        merged.set(id, current);
    };

    add(guild.roles.everyone.id, OverwriteType.Role, [], [PermissionFlagsBits.SendMessages, PermissionFlagsBits.MentionEveryone]);
    add(slot.userId, OverwriteType.Member, [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ReadMessageHistory,
        ...(slot.pingLimit > 0 ? [PermissionFlagsBits.MentionEveryone] : [])
    ]);
    add(guild.members.me.id, OverwriteType.Member, [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ReadMessageHistory
    ]);

    return [...merged.values()];
}

// ---------- Embeds ----------

function expiryText(slot) {
    if (!slot.expirationTime) return 'Never (lifetime)';
    return `${discordTimestamp(slot.expirationTime, 'f')} (${discordTimestamp(slot.expirationTime, 'R')})`;
}

function buildSlotInfoEmbed(slot) {
    const color = slot.revoked ? COLORS.ERROR : slot.isExpired ? COLORS.WARNING : COLORS.PRIMARY;
    return createEmbed({
        color,
        title: `Slot: ${slot.slotName}`,
        fields: [
            { name: 'Owner', value: `<@${slot.userId}>`, inline: true },
            { name: 'Status', value: statusOf(slot), inline: true },
            { name: 'Channel', value: `<#${slot.channelId}>`, inline: true },
            { name: 'Created', value: discordTimestamp(slot.createdAt, 'D'), inline: true },
            { name: 'Expires', value: expiryText(slot), inline: true },
            {
                name: 'Pings (24h)',
                value: slot.pingLimit > 0
                    ? `${slot.pingsUsed}/${slot.pingLimit} used${slot.pingsResetAt ? `, resets ${discordTimestamp(slot.pingsResetAt, 'R')}` : ''}`
                    : 'Not included',
                inline: true
            },
            slot.revoked && slot.revokedReason && { name: 'Revoke Reason', value: slot.revokedReason }
        ],
        footer: `Channel ID: ${slot.channelId}`
    });
}

function buildExpiryNotice(slot, { reminder = false } = {}) {
    const embed = createEmbed({
        color: COLORS.WARNING,
        title: reminder ? 'Reminder: Expired Slot Pending' : 'Slot Expired',
        description: reminder
            ? 'This expired slot still needs a decision.'
            : 'The owner can no longer post in this slot. Choose what to do with it.',
        fields: [
            { name: 'Slot', value: slot.slotName, inline: true },
            { name: 'Owner', value: `<@${slot.userId}>`, inline: true },
            { name: 'Channel', value: `<#${slot.channelId}>`, inline: true },
            { name: 'Expired', value: discordTimestamp(slot.expirationTime, 'f'), inline: true }
        ],
        footer: `Channel ID: ${slot.channelId}`
    });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`renew_slot_${slot.channelId}_7`).setLabel('Renew 7 Days').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`renew_slot_${slot.channelId}_30`).setLabel('Renew 30 Days').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`delete_slot_${slot.channelId}`).setLabel('Delete Slot').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`ignore_slot_${slot.channelId}`).setLabel('Remind Me in 24h').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row] };
}

// ---------- Staff notices ----------

async function getStaffChannel(guild) {
    const config = getServerConfig(guild.id);
    for (const id of [config.slotLogChannel, config.logChannel, process.env.LOG_CHANNEL_ID]) {
        if (!id) continue;
        const channel = await client.channels.fetch(id).catch(() => null);
        if (channel?.isTextBased() && channel.guildId === guild.id) return channel;
    }
    return null;
}

async function notifyStaff(guild, payload) {
    const channel = await getStaffChannel(guild);
    if (!channel) {
        console.warn(`[slots] No staff log channel configured for ${guild.name}; set slotLogChannel or logChannel.`);
        return null;
    }
    return channel.send(payload).catch(error => {
        console.error('[slots] Failed to send staff notice:', error.message);
        return null;
    });
}

// ---------- Actions ----------

function sanitizeName(name) {
    return String(name)
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9\-_]/g, '')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 90) || 'slot';
}

/**
 * Create a slot channel.
 * options: { guild, owner (GuildMember), durationMs (null = lifetime), name, pingLimit, createdBy (User), categoryId }
 */
async function createSlot(options) {
    const { guild, owner } = options;
    const parent = options.categoryId ? guild.channels.cache.get(options.categoryId) : null;

    const slot = {
        channelId: null,
        guildId: guild.id,
        userId: owner.id,
        slotName: sanitizeName(options.name || owner.user.username),
        createdAt: Date.now(),
        createdBy: options.createdBy.id,
        expirationTime: options.durationMs ? Date.now() + options.durationMs : null,
        isExpired: false,
        revoked: false,
        pingLimit: Math.max(0, options.pingLimit || 0),
        pingsUsed: 0,
        pingsResetAt: null,
        warnedAt: null,
        remindAt: null,
        history: []
    };

    const channel = await guild.channels.create({
        name: slot.slotName,
        type: ChannelType.GuildText,
        parent: parent?.id,
        topic: `Slot owned by ${owner.user.tag}`,
        permissionOverwrites: buildOverwrites(guild, parent, slot),
        reason: `Slot created by ${options.createdBy.tag}`
    });

    slot.channelId = channel.id;
    addHistory(slot, 'created', options.createdBy.id, options.durationMs ? formatDuration(options.durationMs) : 'lifetime');
    slots[channel.id] = slot;
    saveSlots();

    const welcome = await channel.send({
        content: `${owner}`,
        embeds: [createEmbed({
            color: COLORS.PRIMARY,
            title: 'Slot Information',
            description: `Welcome to your slot, ${owner}. Please follow the slot rules at all times; violations result in your slot being revoked without a refund.`,
            fields: buildSlotInfoEmbed(slot).data.fields
        })],
        allowedMentions: { users: [owner.id] }
    }).catch(() => null);
    if (welcome) await welcome.pin().catch(() => {});

    console.log(`[slots] Created #${channel.name} for ${owner.user.tag}`);
    return { slot, channel };
}

/** Extend a slot (from now if expired, otherwise from its current expiry) and restore access. */
async function renewSlot(channelId, durationMs, byUser) {
    const slot = slots[channelId];
    if (!slot) return null;

    if (durationMs === null) {
        slot.expirationTime = null;
    } else {
        const base = slot.expirationTime && slot.expirationTime > Date.now() ? slot.expirationTime : Date.now();
        slot.expirationTime = base + durationMs;
    }
    slot.isExpired = false;
    slot.expiredAt = null;
    slot.warnedAt = null;
    slot.remindAt = null;
    addHistory(slot, 'renewed', byUser?.id, durationMs === null ? 'lifetime' : formatDuration(durationMs));
    saveSlots();

    await applyOwnerPermissions(slot, `Slot renewed by ${byUser?.tag || 'system'}`).catch(() => {});

    const channel = await client?.channels.fetch(channelId).catch(() => null);
    await channel?.send({
        embeds: [createEmbed({
            color: COLORS.SUCCESS,
            title: 'Slot Renewed',
            description: durationMs === null
                ? 'This slot is now a lifetime slot.'
                : `This slot has been renewed for **${formatDuration(durationMs)}**.`,
            fields: [{ name: 'Expires', value: expiryText(slot) }]
        })]
    }).catch(() => {});

    return slot;
}

/** Expire a slot: lock the owner out and ask staff what to do. */
async function expireSlot(slot) {
    slot.isExpired = true;
    slot.expiredAt = Date.now();
    slot.remindAt = null;
    addHistory(slot, 'expired', null);
    saveSlots();

    await applyOwnerPermissions(slot, 'Slot expired').catch(() => {});

    const channel = await client.channels.fetch(slot.channelId).catch(() => null);
    await channel?.send({
        embeds: [createEmbed({
            color: COLORS.WARNING,
            title: 'Slot Expired',
            description: 'This slot has expired and posting has been disabled. Open a ticket to renew it.'
        })]
    }).catch(() => {});

    const owner = await client.users.fetch(slot.userId).catch(() => null);
    await owner?.send({
        embeds: [createEmbed({
            color: COLORS.WARNING,
            title: 'Your Slot Has Expired',
            description: `Your slot **${slot.slotName}** has expired and posting has been disabled. Contact staff to renew it.`
        })]
    }).catch(() => {});

    const guild = client.guilds.cache.get(slot.guildId);
    if (guild) await notifyStaff(guild, buildExpiryNotice(slot));
    console.log(`[slots] Expired #${slot.slotName} (${slot.channelId})`);
}

async function revokeSlot(channelId, byUser, reason) {
    const slot = slots[channelId];
    if (!slot) return null;
    slot.revoked = true;
    slot.revokedReason = reason || 'No reason provided';
    slot.revokedAt = Date.now();
    addHistory(slot, 'revoked', byUser.id, slot.revokedReason);
    saveSlots();

    await applyOwnerPermissions(slot, `Slot revoked by ${byUser.tag}`).catch(() => {});
    const channel = await client.channels.fetch(channelId).catch(() => null);
    await channel?.send({
        embeds: [createEmbed({
            color: COLORS.ERROR,
            title: 'Slot Revoked',
            description: 'This slot has been revoked by staff for breaking the slot rules.',
            fields: [{ name: 'Reason', value: slot.revokedReason }]
        })]
    }).catch(() => {});
    return slot;
}

async function restoreSlot(channelId, byUser) {
    const slot = slots[channelId];
    if (!slot) return null;
    slot.revoked = false;
    slot.revokedReason = null;
    addHistory(slot, 'restored', byUser.id);
    saveSlots();

    await applyOwnerPermissions(slot, `Slot restored by ${byUser.tag}`).catch(() => {});
    const channel = await client.channels.fetch(channelId).catch(() => null);
    await channel?.send({
        embeds: [createEmbed({ color: COLORS.SUCCESS, title: 'Slot Restored', description: 'This slot has been restored by staff.' })]
    }).catch(() => {});
    return slot;
}

/** Delete the slot channel (after `delayMs`) and its record. */
async function deleteSlot(channelId, byUser, reason, delayMs = 5000) {
    const slot = slots[channelId];
    if (!slot) return null;

    delete slots[channelId];
    saveSlots();

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (channel) {
        await channel.send({
            embeds: [createEmbed({
                color: COLORS.ERROR,
                title: 'Slot Closing',
                description: `This slot will be deleted in ${Math.round(delayMs / 1000)} seconds.`,
                fields: [{ name: 'Reason', value: reason || 'No reason provided' }]
            })]
        }).catch(() => {});
        setTimeout(() => channel.delete(`Slot deleted by ${byUser.tag}: ${reason || 'no reason'}`).catch(error =>
            console.error(`[slots] Failed to delete channel ${channelId}:`, error.message)), delayMs);
    }
    console.log(`[slots] Deleted #${slot.slotName} (${channelId}) by ${byUser.tag}`);
    return slot;
}

async function resetPings(channelId) {
    const slot = slots[channelId];
    if (!slot) return null;
    slot.pingsUsed = 0;
    slot.pingsResetAt = null;
    saveSlots();
    if (!slot.isExpired && !slot.revoked) await applyOwnerPermissions(slot, 'Slot pings reset').catch(() => {});
    return slot;
}

/** Mark an expiry notice as handled for 24 hours. */
function snoozeExpiryNotice(channelId, byUser) {
    const slot = slots[channelId];
    if (!slot) return null;
    slot.remindAt = Date.now() + IGNORE_SNOOZE_MS;
    addHistory(slot, 'notice-snoozed', byUser.id);
    saveSlots();
    return slot;
}

function forgetSlot(channelId) {
    if (!slots[channelId]) return false;
    delete slots[channelId];
    saveSlots();
    return true;
}

// ---------- Ping tracking ----------

/** Count @everyone/@here pings by the owner in their slot. Called from events/slotPings.js. */
async function handleSlotMessage(message) {
    const slot = slots[message.channelId];
    if (!slot || message.author.id !== slot.userId || !message.mentions.everyone) return;

    slot.pingsUsed += 1;
    if (!slot.pingsResetAt) slot.pingsResetAt = Date.now() + PING_WINDOW_MS;
    saveSlots();

    const remaining = slot.pingLimit - slot.pingsUsed;
    if (remaining <= 0) {
        await applyOwnerPermissions(slot, 'Slot ping limit reached').catch(() => {});
    }

    if (remaining < 0) {
        const guild = message.guild;
        await notifyStaff(guild, {
            embeds: [createEmbed({
                color: COLORS.ERROR,
                title: 'Slot Over-Ping',
                description: `<@${slot.userId}> pinged more than allowed in <#${slot.channelId}>.`,
                fields: [
                    { name: 'Pings Used', value: `${slot.pingsUsed}/${slot.pingLimit}`, inline: true },
                    { name: 'Message', value: `[Jump to message](${message.url})`, inline: true }
                ]
            })]
        });
    }

    await message.channel.send({
        embeds: [createEmbed({
            color: remaining > 0 ? COLORS.INFO : COLORS.WARNING,
            description: remaining > 0
                ? `Ping used (${slot.pingsUsed}/${slot.pingLimit}). Your allowance resets ${discordTimestamp(slot.pingsResetAt, 'R')}.`
                : `All pings used (${Math.min(slot.pingsUsed, slot.pingLimit)}/${slot.pingLimit}). Pinging is disabled until ${discordTimestamp(slot.pingsResetAt, 'R')}.`
        })]
    }).catch(() => {});
}

// ---------- Sweep ----------

async function sweep() {
    if (sweeping || !client) return;
    sweeping = true;
    try {
        const now = Date.now();
        for (const slot of Object.values(slots)) {
            const guild = client.guilds.cache.get(slot.guildId);
            if (!guild?.available) continue;

            // Channel was deleted manually.
            if (!guild.channels.cache.has(slot.channelId)) {
                forgetSlot(slot.channelId);
                console.log(`[slots] Removed record for deleted channel ${slot.channelId}`);
                continue;
            }

            if (slot.pingsResetAt && slot.pingsResetAt <= now) {
                await resetPings(slot.channelId);
            }

            if (!slot.expirationTime || slot.revoked) continue;

            if (!slot.isExpired && slot.expirationTime <= now) {
                await expireSlot(slot);
                continue;
            }

            // Warn the owner a day before expiry (only for slots longer than 36 hours).
            if (!slot.isExpired && !slot.warnedAt &&
                slot.expirationTime - now <= WARN_BEFORE_MS &&
                slot.expirationTime - slot.createdAt > 36 * 60 * 60 * 1000) {
                slot.warnedAt = now;
                saveSlots();
                const owner = await client.users.fetch(slot.userId).catch(() => null);
                await owner?.send({
                    embeds: [createEmbed({
                        color: COLORS.WARNING,
                        title: 'Slot Expiring Soon',
                        description: `Your slot **${slot.slotName}** in **${guild.name}** expires ${discordTimestamp(slot.expirationTime, 'R')}. Contact staff to renew it.`
                    })]
                }).catch(() => {});
            }

            if (slot.isExpired && slot.remindAt && slot.remindAt <= now) {
                slot.remindAt = null;
                saveSlots();
                await notifyStaff(guild, buildExpiryNotice(slot, { reminder: true }));
            }
        }
    } catch (error) {
        console.error('[slots] Sweep failed:', error);
    } finally {
        sweeping = false;
    }
}

async function init(readyClient) {
    client = readyClient;
    console.log(`[slots] Tracking ${Object.keys(slots).length} slot(s)`);
    await sweep();
    if (sweepTimer) clearInterval(sweepTimer);
    sweepTimer = setInterval(() => sweep().catch(() => {}), SWEEP_INTERVAL_MS);
    sweepTimer.unref?.();
}

loadSlots();

module.exports = {
    init,
    loadSlots,
    saveSlots,
    getSlot,
    getGuildSlots,
    getUserSlots,
    statusOf,
    expiryText,
    buildSlotInfoEmbed,
    buildExpiryNotice,
    createSlot,
    renewSlot,
    revokeSlot,
    restoreSlot,
    deleteSlot,
    resetPings,
    snoozeExpiryNotice,
    forgetSlot,
    handleSlotMessage,
    sanitizeName
};
