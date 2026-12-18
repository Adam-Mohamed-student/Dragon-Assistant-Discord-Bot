// slashcommands/info/ping.js
const { SlashCommandBuilder } = require('discord.js');
const { createEmbed, COLORS } = require('../../utils/embedBuilder');
const { buildPingEmbed } = require('../../commands/fun/ping');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Check the bot\'s response time and connection latency'),
    cooldown: 5,

    async execute(interaction, client) {
        const response = await interaction.reply({
            embeds: [createEmbed({ color: COLORS.NEUTRAL, description: 'Measuring latency...' })],
            withResponse: true
        });
        const roundTrip = response.resource.message.createdTimestamp - interaction.createdTimestamp;
        await interaction.editReply({ embeds: [buildPingEmbed(client, roundTrip)] });
    }
};
