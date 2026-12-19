// interactions/reminders.js
// Dismiss and snooze buttons on delivered reminders.
const { MessageFlags } = require('discord.js');
const { successEmbed, errorEmbed } = require('../utils/embedBuilder');
const { parseTime, formatDuration, discordTimestamp } = require('../utils/timeFormatter');
const reminders = require('../utils/reminderManager');

module.exports = {
    name: 'reminders',
    prefixes: ['dismiss_reminder_', 'reminder_snooze_'],

    async execute(interaction) {
        const id = interaction.customId;

        if (id.startsWith('dismiss_reminder_')) {
            const reminder = reminders.getReminder(id.slice('dismiss_reminder_'.length));
            if (reminder && interaction.user.id !== reminder.targetUserId && interaction.user.id !== reminder.userId) {
                return interaction.reply({ embeds: [errorEmbed('Not Your Reminder', 'Only the person being reminded can dismiss this.')], flags: MessageFlags.Ephemeral });
            }
            // Keep the reminder text, just remove the buttons.
            return interaction.update({ components: [] });
        }

        // reminder_snooze_<id>_<duration>
        const [reminderId, durationText] = id.slice('reminder_snooze_'.length).split('_');
        const reminder = reminders.getReminder(reminderId);
        if (!reminder) {
            return interaction.reply({ embeds: [errorEmbed('Reminder Unavailable', 'This reminder no longer exists.')], flags: MessageFlags.Ephemeral });
        }
        if (interaction.user.id !== reminder.targetUserId && interaction.user.id !== reminder.userId) {
            return interaction.reply({ embeds: [errorEmbed('Not Your Reminder', 'Only the person being reminded can snooze this.')], flags: MessageFlags.Ephemeral });
        }

        const durationMs = parseTime(durationText) || 10 * 60 * 1000;
        const problem = reminders.validateReminder(interaction.user.id, durationMs);
        if (problem) {
            return interaction.reply({ embeds: [errorEmbed('Cannot Snooze', problem)], flags: MessageFlags.Ephemeral });
        }

        const snoozed = reminders.snoozeReminder(reminderId, interaction.user.id, durationMs);
        await interaction.update({ components: [] });
        await interaction.followUp({
            embeds: [successEmbed('Reminder Snoozed', `I will remind you again in **${formatDuration(durationMs)}** (${discordTimestamp(snoozed.time, 'R')}).`)],
            flags: interaction.inGuild() ? MessageFlags.Ephemeral : undefined
        });
    }
};
