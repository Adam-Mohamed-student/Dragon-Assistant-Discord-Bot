// utils/reminderManager.js
// Persistent reminders stored in data/reminders.json, keyed by reminder ID.
// A periodic sweep delivers due reminders, so they survive restarts and long durations.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { createEmbed, COLORS } = require('./embedBuilder');
const { parseTime, formatDuration, discordTimestamp } = require('./timeFormatter');

const FILE = path.join(__dirname, '../data/reminders.json');
const SWEEP_INTERVAL_MS = 10 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // keep finished reminders for 30 days
const MAX_ACTIVE_PER_USER = 10;
const MIN_DURATION = 10 * 1000;
const MAX_DURATION = 365 * 24 * 60 * 60 * 1000;

let reminders = {};
let botClient = null;
let sweepTimer = null;
const delivering = new Set();

// ---------- Storage ----------

function loadReminders() {
    try {
        const raw = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
        reminders = raw.trim() ? JSON.parse(raw) : {};
    } catch (error) {
        console.error('[reminders] Failed to read reminders.json:', error.message);
        reminders = {};
    }

    // Drop long-finished reminders so the file does not grow forever.
    const cutoff = Date.now() - RETENTION_MS;
    let pruned = 0;
    for (const [id, reminder] of Object.entries(reminders)) {
        reminder.deliverTo = reminder.deliverTo || 'dm';
        if (reminder.completed && (reminder.completedAt || reminder.cancelledAt || reminder.time) < cutoff) {
            delete reminders[id];
            pruned++;
        }
    }
    if (pruned) saveReminders();
    return reminders;
}

function saveReminders() {
    try {
        const tmp = `${FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(reminders, null, 2));
        fs.renameSync(tmp, FILE);
        return true;
    } catch (error) {
        console.error('[reminders] Failed to save reminders.json:', error.message);
        return false;
    }
}

// ---------- Queries ----------

function getReminder(id) {
    return reminders[id] || null;
}

/** Active reminders created by a user, soonest first. */
function getUserReminders(userId) {
    return Object.values(reminders)
        .filter(r => r.userId === userId && !r.completed)
        .sort((a, b) => a.time - b.time);
}

function getAllActiveReminders() {
    return Object.values(reminders).filter(r => !r.completed);
}

// ---------- Create / cancel ----------

/**
 * Validate a reminder request. Returns null when valid, otherwise an error message.
 */
function validateReminder(userId, durationMs) {
    if (!durationMs) return 'That is not a valid time. Use formats such as `10m`, `2h`, `1d` or `1h30m`.';
    if (durationMs < MIN_DURATION) return 'Reminders must be at least 10 seconds in the future.';
    if (durationMs > MAX_DURATION) return 'Reminders can be at most 365 days in the future.';
    if (getUserReminders(userId).length >= MAX_ACTIVE_PER_USER) {
        return `You already have ${MAX_ACTIVE_PER_USER} active reminders. Cancel one before adding another.`;
    }
    return null;
}

/**
 * options: { userId, userTag, channelId, channelName, guildId, guildName, time, message,
 *            targetUserId, targetUserTag, deliverTo: 'dm' | 'channel' }
 * Returns the created reminder.
 */
function createReminder(options) {
    const id = `${Date.now()}${crypto.randomInt(100, 999)}`;
    const reminder = {
        id,
        userId: options.userId,
        userTag: options.userTag,
        channelId: options.channelId || null,
        channelName: options.channelName || null,
        guildId: options.guildId || null,
        guildName: options.guildName || null,
        time: options.time,
        message: options.message,
        targetUserId: options.targetUserId || options.userId,
        targetUserTag: options.targetUserTag || options.userTag,
        deliverTo: options.deliverTo === 'channel' ? 'channel' : 'dm',
        createdAt: Date.now(),
        completed: false
    };
    reminders[id] = reminder;
    saveReminders();
    return reminder;
}

/**
 * Cancel a reminder. The creator can always cancel; pass { force: true } for staff overrides.
 */
function cancelReminder(id, userId, { force = false } = {}) {
    const reminder = reminders[id];
    if (!reminder) return { success: false, message: 'No reminder with that ID exists.' };
    if (!force && reminder.userId !== userId) return { success: false, message: 'You can only cancel reminders you created.' };
    if (reminder.completed) return { success: false, message: 'That reminder has already been delivered or cancelled.' };

    reminder.completed = true;
    reminder.cancelled = true;
    reminder.cancelledAt = Date.now();
    saveReminders();
    return { success: true, message: 'Reminder cancelled.', reminder };
}

// ---------- Delivery ----------

function buildReminderPayload(reminder) {
    const fields = [
        { name: 'Set', value: discordTimestamp(reminder.createdAt, 'R'), inline: true }
    ];
    if (reminder.userId !== reminder.targetUserId) {
        fields.push({ name: 'Set By', value: `<@${reminder.userId}>`, inline: true });
    }
    if (reminder.channelId && reminder.guildId) {
        fields.push({ name: 'Channel', value: `<#${reminder.channelId}>`, inline: true });
    }

    const embed = createEmbed({
        color: COLORS.PRIMARY,
        title: 'Reminder',
        description: reminder.message,
        fields,
        footer: `Reminder ID: ${reminder.id}${reminder.guildName ? ` | ${reminder.guildName}` : ''}`
    });

    const buttons = [];
    if (reminder.channelId && reminder.guildId) {
        buttons.push(new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel('Go to Channel')
            .setURL(`https://discord.com/channels/${reminder.guildId}/${reminder.channelId}`));
    }
    buttons.push(
        new ButtonBuilder().setCustomId(`reminder_snooze_${reminder.id}_10m`).setLabel('Snooze 10m').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`reminder_snooze_${reminder.id}_1h`).setLabel('Snooze 1h').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`dismiss_reminder_${reminder.id}`).setLabel('Dismiss').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)] };
}

/** Embed listing a user's active reminders. */
function buildReminderListEmbed(list, cancelHint) {
    return createEmbed({
        color: COLORS.PRIMARY,
        title: `Your Reminders (${list.length}/${MAX_ACTIVE_PER_USER})`,
        description: list.length ? undefined : 'You have no active reminders.',
        fields: list.map((r, i) => ({
            name: `${i + 1}. ${discordTimestamp(r.time, 'R')}`.slice(0, 256),
            value: [
                r.message.length > 150 ? `${r.message.slice(0, 147)}...` : r.message,
                `ID: \`${r.id}\` | ${r.deliverTo === 'channel' ? `In <#${r.channelId}>` : 'By DM'}` +
                    (r.targetUserId !== r.userId ? ` | For <@${r.targetUserId}>` : '')
            ].join('\n')
        })),
        footer: list.length ? cancelHint : undefined
    });
}

async function deliverReminder(id) {
    const reminder = reminders[id];
    if (!reminder || reminder.completed || delivering.has(id) || !botClient) return;

    delivering.add(id);
    try {
        reminder.completed = true;
        reminder.completedAt = Date.now();
        saveReminders();

        const payload = buildReminderPayload(reminder);
        let delivered = false;

        if (reminder.deliverTo !== 'channel') {
            const user = await botClient.users.fetch(reminder.targetUserId).catch(() => null);
            if (user) delivered = Boolean(await user.send(payload).catch(() => null));
        }

        // Channel delivery, or fallback when the user's DMs are closed.
        if (!delivered && reminder.channelId) {
            const channel = await botClient.channels.fetch(reminder.channelId).catch(() => null);
            if (channel?.isTextBased()) {
                delivered = Boolean(await channel.send({
                    content: `<@${reminder.targetUserId}>`,
                    ...payload,
                    allowedMentions: { users: [reminder.targetUserId] }
                }).catch(() => null));
            }
        }

        if (!delivered) console.warn(`[reminders] Could not deliver reminder ${id}`);
    } finally {
        delivering.delete(id);
    }
}

/** Create a copy of a delivered reminder that fires again after `durationMs`. */
function snoozeReminder(id, userId, durationMs) {
    const original = reminders[id];
    if (!original) return null;
    if (original.targetUserId !== userId && original.userId !== userId) return null;
    return createReminder({
        ...original,
        userId,
        userTag: original.targetUserId === userId ? original.targetUserTag : original.userTag,
        targetUserId: userId,
        targetUserTag: original.targetUserId === userId ? original.targetUserTag : original.userTag,
        time: Date.now() + durationMs
    });
}

async function sweep() {
    const now = Date.now();
    for (const reminder of Object.values(reminders)) {
        if (!reminder.completed && reminder.time <= now) {
            await deliverReminder(reminder.id).catch(error =>
                console.error(`[reminders] Failed to deliver ${reminder.id}:`, error.message));
        }
    }
}

/** Called once the client is ready: delivers overdue reminders and starts the sweep. */
async function init(client) {
    botClient = client;
    console.log(`[reminders] Tracking ${getAllActiveReminders().length} active reminder(s)`);
    await sweep();
    if (sweepTimer) clearInterval(sweepTimer);
    sweepTimer = setInterval(() => sweep().catch(() => {}), SWEEP_INTERVAL_MS);
    sweepTimer.unref?.();
}

// Legacy API
function setClient(client) {
    botClient = client;
}

function formatTimeRemaining(ms) {
    return formatDuration(ms);
}

loadReminders();

module.exports = {
    MAX_ACTIVE_PER_USER,
    init,
    setClient,
    loadReminders,
    saveReminders,
    getReminder,
    getUserReminders,
    getAllActiveReminders,
    validateReminder,
    createReminder,
    cancelReminder,
    snoozeReminder,
    buildReminderPayload,
    buildReminderListEmbed,
    parseTime,
    formatTimeRemaining
};
