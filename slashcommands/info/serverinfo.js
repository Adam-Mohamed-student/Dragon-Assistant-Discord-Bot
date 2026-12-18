// slashcommands/info/serverinfo.js
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const { buildServerInfoEmbed } = require('../../commands/info/serverinfo');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('serverinfo')
        .setDescription('Show information about this server')
        .setContexts(InteractionContextType.Guild),
    cooldown: 5,

    async execute(interaction) {
        await interaction.deferReply();
        const embed = await buildServerInfoEmbed(interaction.guild);
        await interaction.editReply({ embeds: [embed] });
    }
};
