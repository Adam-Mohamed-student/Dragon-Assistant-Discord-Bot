const {
    ChannelType,
    InteractionContextType,
    SlashCommandBuilder
} = require('discord.js');
const { errorEmbed, successEmbed } = require('../../utils/embedBuilder');
const manager = require('../../utils/autoPurgeManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('purgeinterval')
        .setDescription('Change how often a channel is automatically purged')
        .setContexts(InteractionContextType.Guild)
        .addChannelOption(option => option
            .setName('channel')
            .setDescription('Configured purge channel')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true))
        .addStringOption(option => option
            .setName('every')
            .setDescription('How often, e.g. 12h, 3d, 1w (1 hour to 90 days)')
            .setMaxLength(8)
            .setRequired(true)),
    permission: 'admin',
    cooldown: 5,

    async execute(interaction) {
        const channel = interaction.options.getChannel('channel');
        let record;
        try {
            const interval = manager.parseInterval(interaction.options.getString('every'));
            record = manager.reschedule(channel.id, interaction.guildId, interval);
        } catch (error) {
            return interaction.reply({ embeds: [errorEmbed('Interval Not Changed', error.message)] });
        }
        if (!record) {
            return interaction.reply({ embeds: [errorEmbed('Not Enabled', 'That channel has no auto purge schedule. Use `/setpurgechannel` first.')] });
        }
        const next = Math.floor(record.nextAt / 1000);
        return interaction.reply({
            embeds: [successEmbed(
                'Purge Interval Updated',
                `${channel} will now be cleared **every ${manager.formatInterval(record.intervalMs)}**.\n\n**Next purge:** <t:${next}:F> (<t:${next}:R>)`
            )],
            allowedMentions: { parse: [] }
        });
    }
};
