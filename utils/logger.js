// utils/logger.js
// Sends audit-log embeds to the server's configured log channel
// (set with the setup command), falling back to LOG_CHANNEL_ID from .env.
const { createEmbed, COLORS } = require('./embedBuilder');
const { getServerConfig } = require('./serverConfig');
const { formatDuration } = require('./timeFormatter');

const ACTION_COLORS = {
    ban: COLORS.ERROR,
    softban: COLORS.ERROR,
    kick: COLORS.MOD,
    timeout: COLORS.WARNING,
    warn: COLORS.WARNING,
    unban: COLORS.SUCCESS,
    untimeout: COLORS.SUCCESS,
    broadcast: COLORS.INFO
};

async function getLogChannel(client, guild) {
    const configured = guild ? getServerConfig(guild.id).logChannel : null;
    const channelId = configured || process.env.LOG_CHANNEL_ID;
    if (!channelId) return null;

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return null;
    // Never leak one server's logs into another server's channel.
    if (guild && channel.guildId && channel.guildId !== guild.id) return null;
    return channel;
}

/**
 * Log an action to the guild's log channel.
 * entry: { action, moderator (User), target (User), reason, duration (ms), fields, color, description }
 */
async function logAction(guild, entry) {
    try {
        const channel = await getLogChannel(guild.client, guild);
        if (!channel) return;

        const action = entry.action || 'Action';
        const fields = [];
        if (entry.target) fields.push({ name: 'User', value: `${entry.target} (\`${entry.target.id}\`)`, inline: true });
        if (entry.moderator) fields.push({ name: 'Moderator', value: `${entry.moderator} (\`${entry.moderator.id}\`)`, inline: true });
        if (entry.duration) fields.push({ name: 'Duration', value: formatDuration(entry.duration), inline: true });
        if (entry.reason !== undefined) fields.push({ name: 'Reason', value: entry.reason || 'No reason provided' });
        if (entry.fields) fields.push(...entry.fields);

        const embed = createEmbed({
            color: entry.color ?? ACTION_COLORS[action.toLowerCase()] ?? COLORS.NEUTRAL,
            title: action.charAt(0).toUpperCase() + action.slice(1),
            description: entry.description,
            fields,
            thumbnail: entry.target?.displayAvatarURL?.(),
            footer: entry.target ? `User ID: ${entry.target.id}` : undefined
        });

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('[logger] Failed to write log entry:', error.message);
    }
}

// Legacy signature kept for older callers.
async function logToChannel(client, action, moderator, target, reason, duration = null, guild = null) {
    if (guild) return logAction(guild, { action, moderator, target, reason, duration });
    try {
        const channel = await getLogChannel(client, null);
        if (!channel) return;
        return logAction(channel.guild, { action, moderator, target, reason, duration });
    } catch (error) {
        console.error('[logger] Failed to write log entry:', error.message);
    }
}

module.exports = { logAction, logToChannel, getLogChannel };
