// slashcommands/reminder/reminders.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const reminders = require('../../utils/reminderManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('reminders')
        .setDescription('List your active reminders'),

    cooldown: 3,

    async execute(interaction) {
        const list = reminders.getUserReminders(interaction.user.id);
        await interaction.reply({
            embeds: [reminders.buildReminderListEmbed(list, 'Cancel one with /cancelremind')],
            flags: MessageFlags.Ephemeral
        });
    }
};
