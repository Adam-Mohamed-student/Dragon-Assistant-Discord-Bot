// utils/embedBuilder.js
// Shared embed styling for the whole bot. Every user-facing message should be
// built with these helpers so colours, footers and wording stay consistent.
const { EmbedBuilder } = require('discord.js');

const COLORS = {
    PRIMARY: 0x5865F2,
    NEUTRAL: 0x2B2D31,
    SUCCESS: 0x3BA55D,
    WARNING: 0xF0B232,
    ERROR: 0xED4245,
    INFO: 0x4F86F7,
    MOD: 0xE67E22,
    PAYPAL: 0x0070BA,
    CRYPTO: 0xF7931A,
    TOS_SERVER: 0x5865F2,
    TOS_SLOT: 0x3BA55D,
    TOS_SERVICE: 0xF0B232,
    TOS_MARKETING: 0xEB459E
};

// Discord hard limits
const LIMITS = {
    TITLE: 256,
    DESCRIPTION: 4096,
    FIELD_NAME: 256,
    FIELD_VALUE: 1024,
    FOOTER: 2048,
    FIELDS: 25
};

function truncate(text, max) {
    if (text === null || text === undefined) return text;
    const str = String(text);
    return str.length > max ? `${str.slice(0, max - 3)}...` : str;
}

/**
 * Build an embed.
 * options: { color, title, description, url, fields, footer (string|object),
 *            author, thumbnail, image, timestamp (default true) }
 */
function createEmbed(options = {}) {
    const embed = new EmbedBuilder().setColor(options.color ?? COLORS.PRIMARY);

    if (options.timestamp !== false) embed.setTimestamp(options.timestamp instanceof Date ? options.timestamp : undefined);
    if (options.title) embed.setTitle(truncate(options.title, LIMITS.TITLE));
    if (options.url) embed.setURL(options.url);
    if (options.description) embed.setDescription(truncate(options.description, LIMITS.DESCRIPTION));
    if (options.author) embed.setAuthor(options.author);
    if (options.thumbnail) embed.setThumbnail(options.thumbnail);
    if (options.image) embed.setImage(options.image);
    if (options.footer) {
        const footer = typeof options.footer === 'string' ? { text: options.footer } : options.footer;
        embed.setFooter({ ...footer, text: truncate(footer.text, LIMITS.FOOTER) });
    }
    if (options.fields?.length) {
        embed.addFields(
            options.fields
                .filter(f => f && f.name && f.value !== undefined && f.value !== null && f.value !== '')
                .slice(0, LIMITS.FIELDS)
                .map(f => ({
                    name: truncate(f.name, LIMITS.FIELD_NAME),
                    value: truncate(String(f.value), LIMITS.FIELD_VALUE),
                    inline: Boolean(f.inline)
                }))
        );
    }

    return embed;
}

function successEmbed(title, description, options = {}) {
    return createEmbed({ ...options, color: COLORS.SUCCESS, title, description });
}

function errorEmbed(title, description, options = {}) {
    return createEmbed({ ...options, color: COLORS.ERROR, title, description });
}

function warningEmbed(title, description, options = {}) {
    return createEmbed({ ...options, color: COLORS.WARNING, title, description });
}

function infoEmbed(title, description, options = {}) {
    return createEmbed({ ...options, color: COLORS.INFO, title, description });
}

/**
 * Standard "invalid usage" embed for prefix commands.
 * command: a prefix command module ({ name, usage, examples })
 */
function usageEmbed(command, prefix, note) {
    const lines = [];
    if (note) lines.push(note, '');
    lines.push(`**Usage:** \`${prefix}${command.name}${command.usage ? ` ${command.usage}` : ''}\``);
    if (command.examples?.length) {
        lines.push(`**Example${command.examples.length > 1 ? 's' : ''}:**`);
        for (const example of command.examples) lines.push(`\`${prefix}${command.name} ${example}\``);
    }
    lines.push('', '`<>` required, `[]` optional');
    return createEmbed({ color: COLORS.WARNING, title: 'Invalid Usage', description: lines.join('\n') });
}

module.exports = {
    COLORS,
    LIMITS,
    truncate,
    createEmbed,
    successEmbed,
    errorEmbed,
    warningEmbed,
    infoEmbed,
    usageEmbed
};
