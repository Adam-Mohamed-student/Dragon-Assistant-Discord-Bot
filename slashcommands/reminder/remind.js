// slashcommands/reminder/remind.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embedBuilder');
const { isStaff } = require('../../utils/permissions');
const { parseTime, formatDuration, discordTimestamp } = require('../../utils/timeFormatter');
const reminders = require('../../utils/reminderManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('remind')
        .setDescription('Set a reminder')
        .addStringOption(option => option
            .setName('time')
            .setDescription('When to remind you, e.g. 10m, 2h, 1d or 1h30m')
            .setRequired(true)
            .setMaxLength(20))
        .addStringOption(option => option
            .setName('message')
            .setDescription('What to remind you about')
            .setRequired(true)
            .setMaxLength(1000))
        .addUserOption(option => option
            .setName('user')
            .setDescription('Remind another member instead (staff only)'))
        .addBooleanOption(option => option
            .setName('here')
            .setDescription('Deliver the reminder in this channel instead of by DM (staff only)'))
        .addBooleanOption(option => option
            .setName('private')
            .setDescription('Only show the confirmation to you (default: yes)')),

    cooldown: 5,

    async execute(interaction) {
        const timeInput = interaction.options.getString('time');
        const text = interaction.options.getString('message');
        const target = interaction.options.getUser('user');
        const here = interaction.options.getBoolean('here') ?? false;
        const isPrivate = interaction.options.getBoolean('private') ?? true;
        const flags = isPrivate ? MessageFlags.Ephemeral : undefined;

        const remindingOther = target && target.id !== interaction.user.id;
        if ((remindingOther || here) && !(interaction.inGuild() && isStaff(interaction.member))) {
            return interaction.reply({
                embeds: [errorEmbed('Staff Only', 'Only staff can set reminders for other members or deliver reminders in a channel.')],
                flags: MessageFlags.Ephemeral
            });
        }
        if (target?.bot) {
            return interaction.reply({ embeds: [errorEmbed('Invalid User', 'You cannot set reminders for bots.')], flags: MessageFlags.Ephemeral });
        }

        const durationMs = parseTime(timeInput);
        const problem = reminders.validateReminder(interaction.user.id, durationMs);
        if (problem) {
            return interaction.reply({ embeds: [errorEmbed('Cannot Set Reminder', problem)], flags: MessageFlags.Ephemeral });
        }

        const reminder = reminders.createReminder({
            userId: interaction.user.id,
            userTag: interaction.user.tag,
            channelId: interaction.channelId,
            channelName: interaction.channel?.name,
            guildId: interaction.guildId,
            guildName: interaction.guild?.name,
            time: Date.now() + durationMs,
            message: text,
            targetUserId: target?.id,
            targetUserTag: target?.tag,
            deliverTo: here ? 'channel' : 'dm'
        });

        const who = remindingOther ? `${target}` : 'you';
        const where = here ? 'in this channel' : 'by DM';
        await interaction.reply({
            embeds: [successEmbed('Reminder Set', `I will remind ${who} ${where} in **${formatDuration(durationMs)}**.`, {
                fields: [
                    { name: 'Message', value: text.length > 200 ? `${text.slice(0, 197)}...` : text },
                    { name: 'Due', value: `${discordTimestamp(reminder.time, 'f')} (${discordTimestamp(reminder.time, 'R')})`, inline: true },
                    { name: 'Reminder ID', value: `\`${reminder.id}\``, inline: true }
                ],
                footer: 'Use /reminders to view or /cancelremind to cancel.'
            })],
            flags
        });
    }
};
