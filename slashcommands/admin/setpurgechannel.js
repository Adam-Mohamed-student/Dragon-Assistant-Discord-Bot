const {
    ChannelType,
    InteractionContextType,
    SlashCommandBuilder
} = require('discord.js');
const { errorEmbed, successEmbed } = require('../../utils/embedBuilder');
const manager = require('../../utils/autoPurgeManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('setpurgechannel')
        .setDescription('Schedule automatic channel clearing (default weekly) with an optional banner')
        .setContexts(InteractionContextType.Guild)
        .addChannelOption(option => option
            .setName('channel')
            .setDescription('Text channel to clear')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true))
        .addStringOption(option => option
            .setName('banner')
            .setDescription('HTTPS image URL, or "none" to clear the banner')
            .setMaxLength(2048))
        .addStringOption(option => option
            .setName('interval')
            .setDescription('How often, e.g. 12h, 3d, 1w (default 1w for new channels)')
            .setMaxLength(8)),
    permission: 'admin',
    cooldown: 5,

    async execute(interaction) {
        const channel = interaction.options.getChannel('channel');
        const bannerUrl = interaction.options.getString('banner');
        const intervalText = interaction.options.getString('interval');
        let result;
        try {
            const interval = intervalText ? manager.parseInterval(intervalText) : undefined;
            result = manager.configure(channel, interaction.user.id, bannerUrl, interval);
        } catch (error) {
            return interaction.reply({ embeds: [errorEmbed('Auto Purge Not Enabled', error.message)] });
        }

        const next = Math.floor(result.record.nextAt / 1000);
        const bannerText = result.record.bannerUrl
            ? 'A custom banner will appear above the purge notice.'
            : 'No banner image will be shown.';
        return interaction.reply({
            embeds: [successEmbed(
                `Auto Purge ${result.created ? 'Enabled' : 'Already Enabled'}`,
                `${channel} will be cleared every ${manager.formatInterval(manager.intervalOf(result.record))}, including pinned messages.\n${bannerText}\n\n**Next purge:** <t:${next}:F> (<t:${next}:R>)\nChange the timer any time with \`/purgeinterval\`.`
            )],
            allowedMentions: { parse: [] }
        });
    }
};
