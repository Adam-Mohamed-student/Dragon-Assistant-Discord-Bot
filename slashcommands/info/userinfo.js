// slashcommands/info/userinfo.js
const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require('discord.js');
const { buildUserInfoEmbed } = require('../../commands/info/userinfo');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('userinfo')
        .setDescription('Show detailed information about a member or user')
        .setContexts(InteractionContextType.Guild)
        .addUserOption(option => option.setName('user').setDescription('The user to look up (defaults to you)'))
        .addBooleanOption(option => option.setName('private').setDescription('Only show the result to you')),
    cooldown: 5,

    async execute(interaction) {
        const user = interaction.options.getUser('user') || interaction.user;
        const member = interaction.options.getMember('user') || (user.id === interaction.user.id ? interaction.member : null);
        const ephemeral = interaction.options.getBoolean('private');

        await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
        const embed = await buildUserInfoEmbed(interaction.guild, user, member);
        await interaction.editReply({ embeds: [embed] });
    }
};
