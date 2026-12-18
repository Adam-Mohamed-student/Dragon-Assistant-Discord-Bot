// slashcommands/giveaway/giveaway.js
const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');
const { createEmbed, successEmbed, errorEmbed, infoEmbed, COLORS } = require('../../utils/embedBuilder');
const { discordTimestamp } = require('../../utils/timeFormatter');
const giveaways = require('../../utils/giveawayManager');

const ephemeral = MessageFlags.Ephemeral;

const idOption = (description) => opt => opt
    .setName('id')
    .setDescription(description)
    .setRequired(true)
    .setAutocomplete(true);

module.exports = {
    data: new SlashCommandBuilder()
        .setName('giveaway')
        .setDescription('Create and manage giveaways')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setDMPermission(false)
        .addSubcommand(sub => sub
            .setName('create')
            .setDescription('Create a new giveaway (opens a form)')
            .addChannelOption(opt => opt
                .setName('channel')
                .setDescription('Channel to post the giveaway in (defaults to this channel)')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
            .addRoleOption(opt => opt
                .setName('required_role')
                .setDescription('Only members with this role can enter')))
        .addSubcommand(sub => sub
            .setName('end')
            .setDescription('End a giveaway early and draw winners')
            .addStringOption(idOption('The giveaway to end')))
        .addSubcommand(sub => sub
            .setName('reroll')
            .setDescription('Draw new winners for an ended giveaway')
            .addStringOption(idOption('The giveaway to reroll'))
            .addIntegerOption(opt => opt
                .setName('winners')
                .setDescription('How many new winners to draw (defaults to the original count)')
                .setMinValue(1)
                .setMaxValue(giveaways.MAX_WINNERS)))
        .addSubcommand(sub => sub
            .setName('list')
            .setDescription('Show active giveaways in this server'))
        .addSubcommand(sub => sub
            .setName('delete')
            .setDescription('Delete a giveaway and its message')
            .addStringOption(idOption('The giveaway to delete'))),

    permission: 'staff',
    cooldown: 3,

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        if (sub === 'create') return showCreateModal(interaction);
        if (sub === 'list') return listGiveaways(interaction);

        const giveaway = giveaways.findGiveaway(interaction.guildId, interaction.options.getString('id'));
        if (!giveaway) {
            return interaction.reply({ embeds: [errorEmbed('Giveaway Not Found', 'No giveaway with that ID exists in this server.')], flags: ephemeral });
        }

        if (sub === 'end') return endGiveaway(interaction, giveaway);
        if (sub === 'reroll') return rerollGiveaway(interaction, giveaway);
        if (sub === 'delete') return deleteGiveaway(interaction, giveaway);
    },

    async autocomplete(interaction) {
        const sub = interaction.options.getSubcommand();
        const focused = interaction.options.getFocused().toLowerCase();
        const filter = sub === 'end' ? 'active' : sub === 'reroll' ? 'ended' : 'all';

        const choices = giveaways.getGuildGiveaways(interaction.guildId, filter)
            .filter(g => !focused || g.id.includes(focused) || g.prize.toLowerCase().includes(focused))
            .slice(0, 25)
            .map(g => ({
                name: `${g.prize.slice(0, 70)} (${g.ended ? 'ended' : 'active'}, ${g.entries.length} entries)`,
                value: g.id
            }));

        await interaction.respond(choices);
    }
};

async function showCreateModal(interaction) {
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const role = interaction.options.getRole('required_role');

    const perms = channel.permissionsFor(interaction.guild.members.me);
    if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return interaction.reply({ embeds: [errorEmbed('Missing Access', `I cannot send embeds in ${channel}.`)], flags: ephemeral });
    }

    // Channel and role are carried in the customId: giveaway_create_modal:<channelId>:<roleId>
    const modal = new ModalBuilder()
        .setCustomId(`giveaway_create_modal:${channel.id}:${role?.id || ''}`)
        .setTitle('Create Giveaway');

    modal.addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder()
            .setCustomId('prize')
            .setLabel('Prize')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('e.g. Discord Nitro, $10 Gift Card')
            .setRequired(true)
            .setMaxLength(200)),
        new ActionRowBuilder().addComponents(new TextInputBuilder()
            .setCustomId('duration')
            .setLabel('Duration')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('e.g. 30m, 2h, 1d, 1w or 1d12h')
            .setRequired(true)
            .setMaxLength(20)),
        new ActionRowBuilder().addComponents(new TextInputBuilder()
            .setCustomId('winners')
            .setLabel('Number of Winners')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(`1-${giveaways.MAX_WINNERS}`)
            .setValue('1')
            .setRequired(true)
            .setMaxLength(2)),
        new ActionRowBuilder().addComponents(new TextInputBuilder()
            .setCustomId('description')
            .setLabel('Description (optional)')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Any details about the prize or how to claim it')
            .setRequired(false)
            .setMaxLength(1000))
    );

    await interaction.showModal(modal);
}

async function listGiveaways(interaction) {
    const active = giveaways.getGuildGiveaways(interaction.guildId, 'active');
    if (!active.length) {
        return interaction.reply({ embeds: [infoEmbed('No Active Giveaways', 'There are no running giveaways. Start one with `/giveaway create`.')], flags: ephemeral });
    }

    const embed = createEmbed({
        color: COLORS.PRIMARY,
        title: `Active Giveaways (${active.length})`,
        fields: active.slice(0, 25).map(g => ({
            name: g.prize,
            value: [
                `ID: \`${g.id}\``,
                `Channel: <#${g.channelId}>`,
                `Ends: ${discordTimestamp(g.endsAt, 'R')}`,
                `Entries: ${g.entries.length} | Winners: ${g.winnerCount}`
            ].join('\n')
        })),
        footer: active.length > 25 ? `Showing 25 of ${active.length}` : undefined
    });
    await interaction.reply({ embeds: [embed], flags: ephemeral });
}

async function endGiveaway(interaction, giveaway) {
    if (giveaway.ended) {
        return interaction.reply({ embeds: [errorEmbed('Already Ended', 'This giveaway has already ended. Use `/giveaway reroll` to draw new winners.')], flags: ephemeral });
    }
    await interaction.deferReply({ flags: ephemeral });
    const result = await giveaways.endGiveaway(giveaway.id);
    if (!result) return interaction.editReply({ embeds: [errorEmbed('Could Not End', 'This giveaway is already being ended.')] });
    await interaction.editReply({ embeds: [successEmbed('Giveaway Ended', `The giveaway for **${giveaway.prize}** has ended with ${result.winners.length} winner(s).`)] });
}

async function rerollGiveaway(interaction, giveaway) {
    if (!giveaway.ended) {
        return interaction.reply({ embeds: [errorEmbed('Still Running', 'This giveaway has not ended yet. Use `/giveaway end` first.')], flags: ephemeral });
    }
    if (!giveaway.entries.length) {
        return interaction.reply({ embeds: [errorEmbed('No Entries', 'Nobody entered this giveaway, so there is no one to draw.')], flags: ephemeral });
    }
    await interaction.deferReply({ flags: ephemeral });
    const result = await giveaways.rerollGiveaway(giveaway.id, interaction.options.getInteger('winners') || undefined);
    await interaction.editReply({
        embeds: [successEmbed('Giveaway Rerolled', result.winners.length
            ? `New winner(s): ${result.winners.map(id => `<@${id}>`).join(', ')}`
            : 'No eligible entrants were left to draw from.')]
    });
}

async function deleteGiveaway(interaction, giveaway) {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`gwdel_confirm_${interaction.id}`).setLabel('Delete Giveaway').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`gwdel_cancel_${interaction.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );
    const response = await interaction.reply({
        embeds: [createEmbed({
            color: COLORS.WARNING,
            title: 'Delete Giveaway',
            description: `This will permanently delete the giveaway for **${giveaway.prize}** and its message. Entries cannot be recovered.`
        })],
        components: [row],
        flags: ephemeral,
        withResponse: true
    });

    const choice = await response.resource.message.awaitMessageComponent({
        filter: i => i.user.id === interaction.user.id,
        time: 30000
    }).catch(() => null);

    if (!choice || choice.customId.startsWith('gwdel_cancel_')) {
        const embed = infoEmbed('Cancelled', 'The giveaway was not deleted.');
        return choice ? choice.update({ embeds: [embed], components: [] }) : interaction.editReply({ embeds: [embed], components: [] }).catch(() => {});
    }

    await giveaways.deleteGiveaway(giveaway.id);
    await choice.update({ embeds: [successEmbed('Giveaway Deleted', `The giveaway for **${giveaway.prize}** has been deleted.`)], components: [] });
}
