// interactions/slots.js
// Staff buttons on expired-slot notices: renew_slot_<channelId>[_days], delete_slot_<channelId>, ignore_slot_<channelId>.
const { MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { createEmbed, successEmbed, errorEmbed, infoEmbed, COLORS } = require('../utils/embedBuilder');
const { isStaff } = require('../utils/permissions');
const { discordTimestamp } = require('../utils/timeFormatter');
const { logAction } = require('../utils/logger');
const slots = require('../utils/slotManager');

const ephemeral = MessageFlags.Ephemeral;
const DAY_MS = 24 * 60 * 60 * 1000;

module.exports = {
    name: 'slots',
    prefixes: ['renew_slot_', 'delete_slot_', 'ignore_slot_'],

    async execute(interaction) {
        if (!interaction.inGuild() || !isStaff(interaction.member)) {
            return interaction.reply({ embeds: [errorEmbed('Missing Permissions', 'Only staff can manage slots.')], flags: ephemeral });
        }

        const [action, , channelId, daysText] = interaction.customId.split('_');
        const slot = slots.getSlot(channelId);
        if (!slot) {
            await markHandled(interaction, 'This slot no longer exists.');
            return interaction.followUp({ embeds: [errorEmbed('Slot Not Found', 'This slot was already deleted.')], flags: ephemeral });
        }

        // Each expiry can produce several notices; once the slot is active again they are stale.
        if (!slot.isExpired) {
            await markHandled(interaction, 'This slot is active again, so this notice is no longer valid.');
            return interaction.followUp({
                embeds: [infoEmbed('Notice Outdated', `<#${slot.channelId}> has already been renewed or restored. Use the \`slot\` command to manage it.`)],
                flags: ephemeral
            });
        }

        if (action === 'renew') return renew(interaction, slot, parseInt(daysText, 10) || 30);
        if (action === 'delete') return remove(interaction, slot);
        if (action === 'ignore') return ignore(interaction, slot);
    }
};

/** Disable the buttons on the notice and record who handled it. */
async function markHandled(interaction, text) {
    const original = interaction.message.embeds[0];
    const embed = original ? EmbedBuilder.from(original) : createEmbed({ title: 'Slot Notice' });
    embed.setColor(COLORS.NEUTRAL).addFields({ name: 'Handled', value: text.slice(0, 1024) });
    await interaction.update({ embeds: [embed], components: [] }).catch(() => {});
}

async function renew(interaction, slot, days) {
    const renewed = await slots.renewSlot(slot.channelId, days * DAY_MS, interaction.user);
    await markHandled(interaction, `Renewed for ${days} days by ${interaction.user}. New expiry ${discordTimestamp(renewed.expirationTime, 'f')}.`);
    await logAction(interaction.guild, {
        action: 'Slot Renewed',
        color: COLORS.SUCCESS,
        moderator: interaction.user,
        fields: [
            { name: 'Slot', value: `<#${slot.channelId}> (owner <@${slot.userId}>)` },
            { name: 'Added', value: `${days} days`, inline: true },
            { name: 'Expires', value: slots.expiryText(renewed), inline: true }
        ]
    });
}

async function remove(interaction, slot) {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`slotdel_confirm_${interaction.id}`).setLabel('Delete Slot').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`slotdel_cancel_${interaction.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );
    const response = await interaction.reply({
        embeds: [createEmbed({
            color: COLORS.WARNING,
            title: 'Delete Slot',
            description: `This will permanently delete <#${slot.channelId}> (owner <@${slot.userId}>) and all of its messages.`
        })],
        components: [row],
        flags: ephemeral,
        withResponse: true
    });

    const choice = await response.resource.message.awaitMessageComponent({
        filter: i => i.user.id === interaction.user.id,
        time: 30000
    }).catch(() => null);

    if (!choice || choice.customId.startsWith('slotdel_cancel_')) {
        const embed = infoEmbed('Cancelled', 'The slot was not deleted.');
        return choice ? choice.update({ embeds: [embed], components: [] }) : interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
    }

    // The slot may have been renewed while the confirmation was open.
    const current = slots.getSlot(slot.channelId);
    if (!current || !current.isExpired) {
        return choice.update({ embeds: [infoEmbed('Not Deleted', 'This slot was renewed or removed in the meantime, so it was left untouched.')], components: [] });
    }

    await slots.deleteSlot(slot.channelId, interaction.user, 'Expired slot cleanup');
    await choice.update({ embeds: [successEmbed('Slot Deleted', 'The slot channel will be deleted in 5 seconds.')], components: [] });

    // Close out the original notice.
    const original = interaction.message.embeds[0];
    if (original) {
        const embed = EmbedBuilder.from(original)
            .setColor(COLORS.NEUTRAL)
            .addFields({ name: 'Handled', value: `Deleted by ${interaction.user}.` });
        await interaction.message.edit({ embeds: [embed], components: [] }).catch(() => {});
    }

    await logAction(interaction.guild, {
        action: 'Slot Deleted',
        color: COLORS.ERROR,
        moderator: interaction.user,
        reason: 'Expired slot cleanup',
        fields: [{ name: 'Slot', value: `#${slot.slotName} (owner <@${slot.userId}>)` }]
    });
}

async function ignore(interaction, slot) {
    const snoozed = slots.snoozeExpiryNotice(slot.channelId, interaction.user);
    await markHandled(interaction, `Snoozed by ${interaction.user}. A new reminder will be posted ${discordTimestamp(snoozed.remindAt, 'R')}.`);
}
