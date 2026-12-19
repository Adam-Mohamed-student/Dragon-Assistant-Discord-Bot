// slashcommands/utility/embed.js
const { SlashCommandBuilder, InteractionContextType, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { errorEmbed } = require('../../utils/embedBuilder');
const { buildEmbedModal } = require('../../interactions/embedCreator');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('embed')
        .setDescription('Build and post a custom embed using a form')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addChannelOption(option =>
            option.setName('channel')
                .setDescription('Channel to post the embed in (defaults to this channel)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        ),
    permission: 'staff',
    cooldown: 5,

    async execute(interaction) {
        const channel = interaction.options.getChannel('channel') || interaction.channel;

        if (!channel?.permissionsFor(interaction.guild.members.me)?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) {
            return interaction.reply({ embeds: [errorEmbed('Missing Permissions', `I cannot send embeds in ${channel}.`)], flags: MessageFlags.Ephemeral });
        }

        await interaction.showModal(buildEmbedModal(channel.id));
    }
};
