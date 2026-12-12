// utils/moderation.js
// Shared helpers for the moderation commands.
const { createEmbed, COLORS } = require('./embedBuilder');
const { formatDuration } = require('./timeFormatter');

const ACTION_TEXT = {
    ban: { verb: 'banned from', color: COLORS.ERROR },
    softban: { verb: 'soft-banned from', color: COLORS.ERROR },
    kick: { verb: 'kicked from', color: COLORS.MOD },
    timeout: { verb: 'timed out in', color: COLORS.WARNING },
    warn: { verb: 'warned in', color: COLORS.WARNING }
};

/**
 * DM the target about a moderation action. Returns true if the DM was delivered.
 */
async function notifyTarget(user, guild, action, { reason, duration, moderator } = {}) {
    const info = ACTION_TEXT[action] || { verb: `${action} in`, color: COLORS.NEUTRAL };
    const embed = createEmbed({
        color: info.color,
        author: { name: guild.name, iconURL: guild.iconURL() || undefined },
        title: 'Moderation Notice',
        description: `You have been **${info.verb} ${guild.name}**.`,
        fields: [
            { name: 'Reason', value: reason || 'No reason provided' },
            duration ? { name: 'Duration', value: formatDuration(duration), inline: true } : null,
            moderator ? { name: 'Moderator', value: moderator.tag || moderator.username, inline: true } : null
        ]
    });

    try {
        await user.send({ embeds: [embed] });
        return true;
    } catch {
        return false;
    }
}

// Text recorded in Discord's audit log for an action.
function auditReason(moderator, reason) {
    return `${moderator.tag || moderator.username}: ${reason || 'No reason provided'}`.slice(0, 512);
}

/**
 * Standard result embed shown in the channel after an action.
 */
function actionEmbed({ title, user, moderator, reason, duration, dmSent, color = COLORS.SUCCESS, extraFields = [] }) {
    return createEmbed({
        color,
        title,
        thumbnail: user?.displayAvatarURL?.(),
        fields: [
            user ? { name: 'User', value: `${user} (\`${user.id}\`)`, inline: true } : null,
            moderator ? { name: 'Moderator', value: `${moderator}`, inline: true } : null,
            duration ? { name: 'Duration', value: formatDuration(duration), inline: true } : null,
            reason !== undefined ? { name: 'Reason', value: reason || 'No reason provided' } : null,
            ...extraFields,
            dmSent !== undefined ? { name: 'Direct Message', value: dmSent ? 'Delivered' : 'Could not be delivered', inline: true } : null
        ]
    });
}

module.exports = { notifyTarget, auditReason, actionEmbed };
