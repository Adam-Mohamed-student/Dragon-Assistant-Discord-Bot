const { InteractionContextType, SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embedBuilder');
const manager = require('../../utils/autoPurgeManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('purgechannels')
        .setDescription('List this server’s automatic purge schedules')
        .setContexts(InteractionContextType.Guild),
    permission: 'admin',

    async execute(interaction) {
        const records = manager.list(interaction.guildId);
        if (!records.length) {
            return interaction.reply({ embeds: [infoEmbed('Auto Purge', 'No channels are configured.')] });
        }
        for (let start = 0; start < records.length; start += 10) {
            const text = records.slice(start, start + 10).map(record => {
                let line = `<#${record.channelId}> — every ${manager.formatInterval(manager.intervalOf(record))}\nNext: <t:${Math.floor(record.nextAt / 1000)}:F> (<t:${Math.floor(record.nextAt / 1000)}:R>)`;
                if (record.bannerUrl) line += '\nCustom banner: enabled';
                if (record.running) line += '\nClearing now…';
                if (record.lastPurgedAt) line += `\nLast cleared: <t:${Math.floor(record.lastPurgedAt / 1000)}:R>`;
                if (record.lastError) line += `\nIssue: ${record.lastError.slice(0, 150)}`;
                if (record.retryAt) line += `\nRetry: <t:${Math.floor(record.retryAt / 1000)}:R>`;
                return line;
            }).join('\n\n');
            const payload = {
                embeds: [infoEmbed('Auto Purge Channels', text, { footer: '© DragonSky • Auto Purge' })],
                allowedMentions: { parse: [] }
            };
            if (start === 0) await interaction.reply(payload);
            else await interaction.followUp(payload);
        }
    }
};
