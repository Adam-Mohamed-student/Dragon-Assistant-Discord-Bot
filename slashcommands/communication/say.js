// slashcommands/communication/say.js
const { SlashCommandBuilder, ChannelType, InteractionContextType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embedBuilder');
const { mentionPolicy } = require('../../utils/communication');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('say')
        .setDescription('Make the bot send a message')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addStringOption(option =>
            option.setName('message')
                .setDescription('The message to send. Use \\n for a new line.')
                .setRequired(true)
                .setMaxLength(2000))
        .addChannelOption(option =>
            option.setName('channel')
                .setDescription('Channel to send the message in (defaults to this channel)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread)
                .setRequired(false)),
    permission: 'mod',
    cooldown: 3,

    async execute(interaction) {
        const content = interaction.options.getString('message').replace(/\\n/g, '\n');
        const channel = interaction.options.getChannel('channel') || interaction.channel;
        const ephemeral = { flags: MessageFlags.Ephemeral };

        if (!channel?.isTextBased()) {
            return interaction.reply({ embeds: [errorEmbed('Invalid Channel', 'Choose a text channel.')], ...ephemeral });
        }
        if (!interaction.member.permissionsIn(channel).has(PermissionFlagsBits.SendMessages)) {
            return interaction.reply({ embeds: [errorEmbed('Missing Permissions', `You cannot send messages in ${channel}.`)], ...ephemeral });
        }
        if (!channel.permissionsFor(interaction.guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
            return interaction.reply({ embeds: [errorEmbed('Missing Access', `I cannot send messages in ${channel}.`)], ...ephemeral });
        }

        try {
            const sent = await channel.send({ content, allowedMentions: mentionPolicy(interaction.member) });
            await interaction.reply({
                embeds: [successEmbed('Message Sent', `Posted in ${channel}. [Jump to message](${sent.url})`)],
                ...ephemeral
            });
        } catch (error) {
            console.error('[say] Failed to send message:', error.message);
            await interaction.reply({ embeds: [errorEmbed('Message Not Sent', 'Discord rejected the message. Please try again.')], ...ephemeral });
        }
    }
};
