const {
    ChannelType,
    InteractionContextType,
    SlashCommandBuilder
} = require('discord.js');
const { errorEmbed, successEmbed } = require('../../utils/embedBuilder');
const manager = require('../../utils/autoPurgeManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('removepurgechannel')
        .setDescription('Disable automatic clearing for a text channel')
        .setContexts(InteractionContextType.Guild)
        .addChannelOption(option => option
            .setName('channel')
            .setDescription('Configured purge channel')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true)),
    permission: 'admin',

    async execute(interaction) {
        const channel = interaction.options.getChannel('channel');
        if (!manager.remove(channel.id, interaction.guildId)) {
            return interaction.reply({ embeds: [errorEmbed('Not Enabled', 'That channel has no auto purge schedule in this server.')] });
        }
        return interaction.reply({
            embeds: [successEmbed('Auto Purge Disabled', `Automatic clearing is disabled for ${channel}. Any deletion request already sent to Discord may finish.`)],
            allowedMentions: { parse: [] }
        });
    }
};
