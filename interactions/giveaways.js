// interactions/giveaways.js
// Giveaway entry/leave buttons and the /giveaway create modal.
const { MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../utils/embedBuilder');
const { parseTime, formatDuration, discordTimestamp } = require('../utils/timeFormatter');
const giveaways = require('../utils/giveawayManager');

const ephemeral = MessageFlags.Ephemeral;
const MIN_DURATION = 10 * 1000;
const MAX_DURATION = 60 * 24 * 60 * 60 * 1000;

module.exports = {
    name: 'giveaways',
    prefixes: ['giveaway_enter_', 'giveaway_leave_', 'giveaway_create_modal'],

    async execute(interaction) {
        const id = interaction.customId;
        if (id.startsWith('giveaway_create_modal')) return handleCreateModal(interaction);
        if (id.startsWith('giveaway_enter_')) return handleEnter(interaction, id.slice('giveaway_enter_'.length));
        if (id.startsWith('giveaway_leave_')) return handleLeave(interaction, id.slice('giveaway_leave_'.length));
    }
};

async function handleEnter(interaction, giveawayId) {
    const giveaway = giveaways.getGiveaway(giveawayId);
    if (!giveaway) {
        return interaction.reply({ embeds: [errorEmbed('Giveaway Unavailable', 'This giveaway no longer exists.')], flags: ephemeral });
    }
    if (giveaway.ended || giveaway.endsAt <= Date.now()) {
        return interaction.reply({ embeds: [errorEmbed('Giveaway Ended', 'This giveaway has already ended.')], flags: ephemeral });
    }

    if (giveaway.entries.includes(interaction.user.id)) {
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`giveaway_leave_${giveaway.id}`)
                .setLabel('Leave Giveaway')
                .setStyle(ButtonStyle.Danger)
        );
        return interaction.reply({
            embeds: [infoEmbed('Already Entered', `You are already entered in the giveaway for **${giveaway.prize}**. Press the button below if you want to withdraw.`)],
            components: [row],
            flags: ephemeral
        });
    }

    if (giveaway.requiredRoleId && !interaction.member?.roles.cache.has(giveaway.requiredRoleId)) {
        return interaction.reply({
            embeds: [errorEmbed('Not Eligible', `You need the <@&${giveaway.requiredRoleId}> role to enter this giveaway.`)],
            flags: ephemeral
        });
    }

    giveaways.addEntry(giveaway.id, interaction.user.id);
    await interaction.reply({
        embeds: [successEmbed('Entry Confirmed', `You have entered the giveaway for **${giveaway.prize}**. Winners will be drawn ${discordTimestamp(giveaway.endsAt, 'R')}.`)],
        flags: ephemeral
    });
}

async function handleLeave(interaction, giveawayId) {
    const giveaway = giveaways.getGiveaway(giveawayId);
    if (!giveaway || giveaway.ended) {
        return interaction.update({ embeds: [errorEmbed('Giveaway Ended', 'This giveaway has already ended.')], components: [] });
    }
    const removed = giveaways.removeEntry(giveaway.id, interaction.user.id);
    await interaction.update({
        embeds: [removed
            ? successEmbed('Entry Withdrawn', `You have left the giveaway for **${giveaway.prize}**.`)
            : infoEmbed('Not Entered', 'You are not entered in this giveaway.')],
        components: []
    });
}

async function handleCreateModal(interaction) {
    const [, channelId, roleId] = interaction.customId.split(':');
    const prize = interaction.fields.getTextInputValue('prize').trim();
    const durationInput = interaction.fields.getTextInputValue('duration').trim();
    const winnersInput = interaction.fields.getTextInputValue('winners').trim();
    const description = interaction.fields.getTextInputValue('description')?.trim() || null;

    const durationMs = parseTime(durationInput);
    if (!durationMs || durationMs < MIN_DURATION || durationMs > MAX_DURATION) {
        return interaction.reply({
            embeds: [errorEmbed('Invalid Duration', `\`${durationInput}\` is not a valid duration. Use a value between 10 seconds and 60 days, such as \`30m\`, \`2h\`, \`1d\` or \`1d12h\`.`)],
            flags: ephemeral
        });
    }

    const winnerCount = parseInt(winnersInput, 10);
    if (!Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > giveaways.MAX_WINNERS) {
        return interaction.reply({
            embeds: [errorEmbed('Invalid Winner Count', `The number of winners must be between 1 and ${giveaways.MAX_WINNERS}.`)],
            flags: ephemeral
        });
    }

    const channel = (channelId && interaction.guild.channels.cache.get(channelId)) || interaction.channel;
    if (!channel?.isTextBased() ||
        !channel.permissionsFor(interaction.guild.members.me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return interaction.reply({ embeds: [errorEmbed('Missing Access', 'I cannot send embeds in the selected channel.')], flags: ephemeral });
    }

    const giveaway = await giveaways.createGiveaway({
        channel,
        prize,
        description,
        winnerCount,
        durationMs,
        hostId: interaction.user.id,
        requiredRoleId: roleId || null
    });

    await interaction.reply({
        embeds: [successEmbed('Giveaway Started', `Your giveaway for **${prize}** is live in ${channel}.`, {
            fields: [
                { name: 'Giveaway ID', value: `\`${giveaway.id}\``, inline: true },
                { name: 'Ends', value: discordTimestamp(giveaway.endsAt, 'R'), inline: true },
                { name: 'Duration', value: formatDuration(durationMs), inline: true }
            ]
        })],
        flags: ephemeral
    });
}
