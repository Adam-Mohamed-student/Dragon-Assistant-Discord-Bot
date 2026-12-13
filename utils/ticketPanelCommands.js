// utils/ticketPanelCommands.js
// Shared logic for the ticketpanel<name> and ticketpanel<name>category commands.
const { ChannelType, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { successEmbed, errorEmbed, usageEmbed } = require('./embedBuilder');
const { getPrefix, setServerConfig } = require('./serverConfig');
const { resolveChannel } = require('./resolvers');
const { TICKET_PANELS, TICKET_TYPES, buildPanel, getCategoryId, getTicketLogChannel, registerPanel } = require('./ticketManager');

// Permission names the bot lacks in a channel (all of them if its permissions cannot be resolved).
function missingIn(channel, me, permissions) {
    const resolved = channel.permissionsFor(me);
    return resolved ? resolved.missing(permissions) : new PermissionsBitField(permissions).toArray();
}

function readable(permissions) {
    return permissions.map(p => `\`${p.replace(/([a-z])([A-Z])/g, '$1 $2')}\``).join(', ');
}

/** `<command> [#channel]`: post the panel in the given channel (default: here). */
async function postPanel(command, message, args, panelKey) {
    const prefix = getPrefix(message.guild.id);
    const panel = TICKET_PANELS[panelKey];

    let channel = message.channel;
    if (args[0]) {
        channel = resolveChannel(message.guild, args[0]);
        if (!channel || !channel.isTextBased() || channel.type === ChannelType.GuildCategory) {
            return message.reply({ embeds: [usageEmbed(command, prefix, `\`${args[0]}\` is not a text channel.`)] });
        }
    }

    const me = message.guild.members.me;
    const missing = missingIn(channel, me, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]);
    if (missing.length) {
        return message.reply({ embeds: [errorEmbed('Missing Permissions', `I need ${readable(missing)} in ${channel}.`)] });
    }

    const panelMessage = await channel.send(buildPanel(panelKey, message.guild));
    registerPanel(panelMessage, panelKey);

    const notes = [];
    if (!getCategoryId(message.guild, panel.types[0])) {
        notes.push(`No category is set for these tickets yet. Use \`${prefix}ticketpanel${panelKey}category <category ID>\`.`);
    }
    if (!getTicketLogChannel(message.guild, panel.types[0])) {
        notes.push(`No transcript channel is set for these tickets yet. Use \`${prefix}ticketpanel${panelKey}-transcript #channel\`.`);
    }
    if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) notes.push('I need the **Manage Channels** permission to create tickets.');

    if (channel.id === message.channel.id && !notes.length) {
        return message.delete().catch(() => {});
    }
    return message.reply({
        embeds: [successEmbed('Panel Posted', `The ${panel.title.toLowerCase()} panel was posted in ${channel}.${notes.length ? `\n\n${notes.join('\n')}` : ''}`)]
    });
}

/** `<command> <category ID or name | reset>`: choose the Discord category where this panel's tickets are created. */
async function setPanelCategory(command, message, args, panelKey) {
    const prefix = getPrefix(message.guild.id);
    const panel = TICKET_PANELS[panelKey];
    const types = panel.types.map(key => TICKET_TYPES[key].label).join(', ');
    const input = args.join(' ');

    if (input.toLowerCase() === 'reset') {
        setServerConfig(message.guild.id, panel.categoryKey, null);
        return message.reply({ embeds: [successEmbed('Category Reset', `${panel.title} tickets (${types}) will use the default ticket category.`)] });
    }

    const category = resolveChannel(message.guild, input);
    if (!category || category.type !== ChannelType.GuildCategory) {
        return message.reply({ embeds: [usageEmbed(command, prefix, `\`${input}\` is not a category in this server. Right-click a category and choose **Copy Category ID**.`)] });
    }

    const missing = missingIn(category, message.guild.members.me, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels]);
    if (missing.length) {
        return message.reply({ embeds: [errorEmbed('Missing Permissions', `I need ${readable(missing)} in the **${category.name}** category to create tickets there.`)] });
    }

    setServerConfig(message.guild.id, panel.categoryKey, category.id);
    return message.reply({
        embeds: [successEmbed('Category Set', `New ${panel.title.toLowerCase()} tickets (${types}) will be created in the **${category.name}** category.`)]
    });
}

/** `<command> <#channel | reset>`: choose where this panel's manually requested transcripts are posted. */
async function setPanelTranscriptChannel(command, message, args, panelKey) {
    const prefix = getPrefix(message.guild.id);
    const panel = TICKET_PANELS[panelKey];
    const types = panel.types.map(key => TICKET_TYPES[key].label).join(', ');
    const input = args.join(' ');

    if (input.toLowerCase() === 'reset') {
        setServerConfig(message.guild.id, panel.logChannelKey, null);
        return message.reply({ embeds: [successEmbed('Transcript Channel Reset', `${panel.title} ticket transcripts (${types}) will use the default transcript channel.`)] });
    }

    const channel = resolveChannel(message.guild, input);
    if (!channel || !channel.isTextBased() || channel.type === ChannelType.GuildCategory) {
        return message.reply({ embeds: [usageEmbed(command, prefix, `\`${input}\` is not a text channel in this server.`)] });
    }

    const missing = missingIn(channel, message.guild.members.me,
        [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles]);
    if (missing.length) {
        return message.reply({ embeds: [errorEmbed('Missing Permissions', `I need ${readable(missing)} in ${channel} to post transcripts there.`)] });
    }

    setServerConfig(message.guild.id, panel.logChannelKey, channel.id);
    return message.reply({
        embeds: [successEmbed('Transcript Channel Set', `Transcripts for ${panel.title.toLowerCase()} tickets (${types}) will be posted in ${channel}.`)]
    });
}

module.exports = { postPanel, setPanelCategory, setPanelTranscriptChannel };
