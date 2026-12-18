// slashcommands/info/avatar.js
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const { buildAvatarReply } = require('../../commands/info/avatar');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('avatar')
        .setDescription('Show a user\'s avatar in full size')
        .setContexts(InteractionContextType.Guild)
        .addUserOption(option => option.setName('user').setDescription('The user to show (defaults to you)'))
        .addBooleanOption(option => option.setName('global').setDescription('Show the global avatar instead of the server avatar')),
    cooldown: 3,

    async execute(interaction) {
        const user = interaction.options.getUser('user') || interaction.user;
        const member = interaction.options.getMember('user') || (user.id === interaction.user.id ? interaction.member : null);
        const preferGlobal = interaction.options.getBoolean('global') || false;

        await interaction.reply(buildAvatarReply(user, member, preferGlobal));
    }
};
