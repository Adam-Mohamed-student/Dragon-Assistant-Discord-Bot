// slashcommands/reminder/cancelremind.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embedBuilder');
const reminders = require('../../utils/reminderManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('cancelremind')
        .setDescription('Cancel one of your reminders')
        .addStringOption(option => option
            .setName('id')
            .setDescription('The reminder to cancel, or "all"')
            .setAutocomplete(true)),

    cooldown: 3,

    async execute(interaction) {
        const id = interaction.options.getString('id');
        const list = reminders.getUserReminders(interaction.user.id);

        if (!id) {
            return interaction.reply({
                embeds: [reminders.buildReminderListEmbed(list, 'Cancel one with /cancelremind id:<reminder>')],
                flags: MessageFlags.Ephemeral
            });
        }

        if (id.toLowerCase() === 'all') {
            if (!list.length) {
                return interaction.reply({ embeds: [errorEmbed('No Reminders', 'You have no active reminders.')], flags: MessageFlags.Ephemeral });
            }
            for (const reminder of list) reminders.cancelReminder(reminder.id, interaction.user.id);
            return interaction.reply({ embeds: [successEmbed('Reminders Cancelled', `Cancelled ${list.length} reminder(s).`)], flags: MessageFlags.Ephemeral });
        }

        const result = reminders.cancelReminder(id, interaction.user.id);
        if (!result.success) {
            return interaction.reply({ embeds: [errorEmbed('Could Not Cancel', result.message)], flags: MessageFlags.Ephemeral });
        }

        await interaction.reply({
            embeds: [successEmbed('Reminder Cancelled', `Cancelled the reminder: ${result.reminder.message.slice(0, 200)}`, {
                footer: `Reminder ID: ${result.reminder.id}`
            })],
            flags: MessageFlags.Ephemeral
        });
    },

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().toLowerCase();
        const list = reminders.getUserReminders(interaction.user.id);
        const choices = list
            .filter(r => !focused || r.id.includes(focused) || r.message.toLowerCase().includes(focused))
            .slice(0, 24)
            .map(r => {
                const minutes = Math.max(1, Math.round((r.time - Date.now()) / 60000));
                const due = minutes >= 1440 ? `${Math.round(minutes / 1440)}d` : minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
                return { name: `in ${due}: ${r.message}`.slice(0, 100), value: r.id };
            });
        if (list.length > 1 && (!focused || 'all'.startsWith(focused))) choices.push({ name: 'Cancel all reminders', value: 'all' });
        await interaction.respond(choices);
    }
};
