// utils/communication.js
// Shared helpers for the communication commands (say, msg, broadcast, announce...).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { getPrefix } = require('./serverConfig');
const { isAdmin } = require('./permissions');
const { infoEmbed, warningEmbed } = require('./embedBuilder');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Raw message text after the command name and the first `skip` arguments.
 * Unlike args.join(' '), this keeps line breaks and spacing intact.
 */
function rawText(message, skip = 0) {
    const prefix = getPrefix(message.guild.id);
    let rest = message.content.trim().slice(prefix.length).trim();
    for (let i = 0; i <= skip; i++) rest = rest.replace(/^\S+\s*/, '');
    return rest.trim();
}

/** Which mentions a member is allowed to trigger through the bot. */
function mentionPolicy(member) {
    return isAdmin(member)
        ? { parse: ['users', 'roles', 'everyone'] }
        : { parse: ['users'] };
}

/** Attachments of a message, ready to pass as `files` (the bot re-uploads them). */
function attachmentFiles(message) {
    return message.attachments.map(a => ({ attachment: a.url, name: a.name }));
}

/**
 * Ask the command author to confirm an action with Confirm / Cancel buttons.
 * Resolves to { confirmed, interaction, prompt }. On confirm, `interaction` is the
 * un-acknowledged button interaction so the caller can update the prompt.
 */
async function confirmPrompt(message, { embeds, confirmLabel = 'Confirm', danger = true, time = 60000 }) {
    const base = `comm_${message.id}`;
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${base}_confirm`).setLabel(confirmLabel).setStyle(danger ? ButtonStyle.Danger : ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`${base}_cancel`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );

    const prompt = await message.reply({ embeds, components: [row] });

    const filter = i => {
        if (!i.customId.startsWith(base)) return false;
        if (i.user.id !== message.author.id) {
            i.reply({ content: 'Only the person who ran this command can use these buttons.', flags: MessageFlags.Ephemeral }).catch(() => {});
            return false;
        }
        return true;
    };

    try {
        const interaction = await prompt.awaitMessageComponent({ filter, time });
        if (interaction.customId === `${base}_confirm`) return { confirmed: true, interaction, prompt };

        await interaction.update({ embeds: [infoEmbed('Cancelled', 'No messages were sent.')], components: [] });
        return { confirmed: false, interaction, prompt };
    } catch {
        await prompt.edit({
            embeds: [warningEmbed('Confirmation Expired', 'No response was received in time. Run the command again if you still want to send it.')],
            components: []
        }).catch(() => {});
        return { confirmed: false, interaction: null, prompt };
    }
}

module.exports = {
    sleep,
    rawText,
    mentionPolicy,
    attachmentFiles,
    confirmPrompt
};
