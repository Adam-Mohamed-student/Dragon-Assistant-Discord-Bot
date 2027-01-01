// interactions/tickets.js
// Buttons, category menus and forms for the ticket system.
// Partnership tickets were retired, but their old panel buttons still exist in servers:
// they now answer that the ticket type is unavailable, and old partnership tickets can still be closed.
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    ModalBuilder,
    PermissionsBitField,
    TextInputBuilder
} = require('discord.js');
const { createEmbed, errorEmbed, successEmbed, infoEmbed, COLORS } = require('../utils/embedBuilder');
const tickets = require('../utils/ticketManager');

const EPHEMERAL = { flags: MessageFlags.Ephemeral };

const TICKET_BOT_PERMISSIONS = [
    PermissionsBitField.Flags.ManageChannels,
    PermissionsBitField.Flags.ManageRoles,
    PermissionsBitField.Flags.ManageMessages,
    PermissionsBitField.Flags.ViewChannel,
    PermissionsBitField.Flags.SendMessages,
    PermissionsBitField.Flags.ReadMessageHistory,
    PermissionsBitField.Flags.EmbedLinks,
    PermissionsBitField.Flags.AttachFiles
];

function typeFromId(customId) {
    const key = customId.split(':')[1];
    return tickets.getType(key) ? key : null;
}

function buildModal(typeKey) {
    const type = tickets.getType(typeKey);
    const modal = new ModalBuilder()
        .setCustomId(`ticket_modal:${typeKey}`)
        .setTitle(`${type.label} Ticket`);

    for (const field of type.fields) {
        const input = new TextInputBuilder()
            .setCustomId(field.id)
            .setLabel(field.label)
            .setStyle(field.style)
            .setRequired(field.required !== false)
            .setMaxLength(field.max);
        if (field.placeholder) input.setPlaceholder(field.placeholder);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
    }
    return modal;
}

function preflight(interaction, typeKey) {
    // Discord rejects channel overwrites that grant permissions the bot does not have itself.
    const missing = interaction.guild.members.me.permissions.missing(TICKET_BOT_PERMISSIONS);
    if (missing.length) {
        const names = missing.map(p => `**${p.replace(/([a-z])([A-Z])/g, '$1 $2')}**`).join(', ');
        return `I am missing these permissions needed to create tickets: ${names}. Please contact a server administrator.`;
    }
    const existing = tickets.findOpenTicket(interaction.guild, interaction.user.id, typeKey);
    if (existing) return `You already have an open ${tickets.getType(typeKey).label.toLowerCase()} ticket: ${existing}`;
    return null;
}

async function handleOpen(interaction) {
    const typeKey = typeFromId(interaction.customId);
    if (!typeKey) return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Unavailable', 'This ticket type no longer exists.')] });

    const problem = preflight(interaction, typeKey);
    if (problem) return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Cannot Open Ticket', problem)] });

    return interaction.showModal(buildModal(typeKey));
}

// Category picked from the dropdown on a multi-category panel.
async function handleSelect(interaction) {
    const typeKey = interaction.values[0];
    const panel = tickets.getPanel(interaction.customId.split(':')[1]);
    // Re-send the menu so it resets and the member can pick the same category again later.
    const resetMenu = () => {
        if (panel) interaction.message.edit({ components: [tickets.panelMenu(panel)] }).catch(() => {});
    };

    if (!tickets.getType(typeKey)) {
        resetMenu();
        return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Unavailable', 'This ticket category no longer exists.')] });
    }

    const problem = preflight(interaction, typeKey);
    if (problem) {
        resetMenu();
        return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Cannot Open Ticket', problem)] });
    }

    await interaction.showModal(buildModal(typeKey));
    resetMenu();
}

async function handleModal(interaction) {
    const typeKey = typeFromId(interaction.customId);
    if (!typeKey) return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Unavailable', 'This ticket type no longer exists.')] });

    await interaction.deferReply(EPHEMERAL);

    const problem = preflight(interaction, typeKey);
    if (problem) return interaction.editReply({ embeds: [errorEmbed('Cannot Open Ticket', problem)] });

    const answers = tickets.getType(typeKey).fields.map(field => {
        let value = '';
        try { value = interaction.fields.getTextInputValue(field.id); } catch { /* field missing on old modals */ }
        return { name: field.label, value: value || 'Not provided' };
    });

    try {
        const channel = await tickets.createTicket(interaction.member, typeKey, answers);
        return interaction.editReply({ embeds: [successEmbed('Ticket Created', `Your ticket has been created: ${channel}`)] });
    } catch (error) {
        console.error('[tickets] Failed to create ticket:', error);
        return interaction.editReply({
            embeds: [errorEmbed('Ticket Not Created', 'I could not create your ticket channel. Please contact a staff member. (The ticket category may be full or my permissions may be missing.)')]
        });
    }
}

function canClose(interaction, record) {
    return record.ownerId === interaction.user.id || tickets.isSupport(interaction.member);
}

async function handleCloseRequest(interaction) {
    const record = tickets.getTicket(interaction.channel);
    if (!record) return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Not a Ticket', 'This channel is not an open ticket.')] });
    if (!canClose(interaction, record)) {
        return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Missing Permissions', 'Only the ticket owner or support staff can close this ticket.')] });
    }
    if (record.status === 'closed') {
        return interaction.reply({ ...EPHEMERAL, embeds: [infoEmbed('Already Closed', 'This ticket is already closed. Support staff can use the Reopen or Delete buttons.')] });
    }

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_close_confirm').setLabel('Close Ticket').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ticket_close_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );
    return interaction.reply({
        ...EPHEMERAL,
        embeds: [createEmbed({
            color: COLORS.WARNING,
            title: 'Close Ticket',
            description: 'Are you sure you want to close this ticket? You will lose access to it, and the support team can then save a transcript, reopen it or delete it.'
        })],
        components: [row]
    });
}

async function handleCloseConfirm(interaction) {
    const record = tickets.getTicket(interaction.channel);
    if (!record) return interaction.update({ embeds: [errorEmbed('Not a Ticket', 'This channel is not an open ticket.')], components: [] });
    if (!canClose(interaction, record)) {
        return interaction.update({ embeds: [errorEmbed('Missing Permissions', 'Only the ticket owner or support staff can close this ticket.')], components: [] });
    }

    await interaction.update({ embeds: [infoEmbed('Closing Ticket', 'This ticket is being closed.')], components: [] });
    const result = await tickets.closeTicket(interaction.channel, interaction.user, null);
    if (!result.ok) await interaction.followUp({ ...EPHEMERAL, embeds: [errorEmbed('Could Not Close', result.error)] });
}

// ---------- Support team controls on a closed ticket ----------

async function requireSupport(interaction) {
    const record = tickets.getTicket(interaction.channel);
    if (!record) {
        await interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Not a Ticket', 'This channel is not a ticket.')] });
        return null;
    }
    if (!tickets.isSupport(interaction.member)) {
        await interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Missing Permissions', 'Only support staff can use these controls.')] });
        return null;
    }
    return record;
}

async function handleTranscript(interaction) {
    if (!(await requireSupport(interaction))) return;
    await interaction.deferReply(EPHEMERAL); // rendering can take a few seconds

    const result = await tickets.sendTranscript(interaction.channel, interaction.user);
    if (!result.ok) return interaction.editReply({ embeds: [errorEmbed('Transcript Not Saved', result.error)] });
    return interaction.editReply({
        embeds: [successEmbed('Transcript Saved', `The transcript was saved in ${result.channel}.` + (result.url ? `\n[Open in browser](${result.url})` : ''))]
    });
}

async function handleReopen(interaction) {
    if (!(await requireSupport(interaction))) return;
    await interaction.deferUpdate();
    const result = await tickets.reopenTicket(interaction.channel, interaction.user);
    if (!result.ok) return interaction.followUp({ ...EPHEMERAL, embeds: [errorEmbed('Could Not Reopen', result.error)] });
}

async function handleDelete(interaction) {
    if (!(await requireSupport(interaction))) return;
    await interaction.update({ components: [] });
    const result = await tickets.deleteTicket(interaction.channel, interaction.user);
    if (!result.ok) return interaction.followUp({ ...EPHEMERAL, embeds: [errorEmbed('Could Not Delete', result.error)] });
}

async function handleClaim(interaction) {
    const record = tickets.getTicket(interaction.channel);
    if (!record) return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Not a Ticket', 'This channel is not an open ticket.')] });
    if (!tickets.isSupport(interaction.member)) {
        return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Missing Permissions', 'Only support staff can claim tickets.')] });
    }
    if (record.claimedBy && record.claimedBy !== interaction.user.id) {
        return interaction.reply({ ...EPHEMERAL, embeds: [errorEmbed('Already Claimed', `This ticket is already claimed by <@${record.claimedBy}>.`)] });
    }

    const claimedBy = tickets.toggleClaim(interaction.channel, interaction.member);
    if (interaction.message?.components?.length && interaction.message.author.id === interaction.client.user.id) {
        await interaction.message.edit({ components: [tickets.ticketControls(Boolean(claimedBy))] }).catch(() => {});
    }
    return interaction.reply({
        embeds: [claimedBy
            ? successEmbed('Ticket Claimed', `${interaction.user} will be handling this ticket.`)
            : infoEmbed('Ticket Unclaimed', `${interaction.user} is no longer handling this ticket.`)],
        allowedMentions: { parse: [] }
    });
}

module.exports = {
    name: 'tickets',
    customIds: [
        'open_partner_ticket', 'partner_more_info', 'partnership_modal',
        'close_partner_ticket', 'confirm_close_ticket', 'cancel_close_ticket',
        'ticket_close', 'ticket_close_confirm', 'ticket_close_cancel', 'ticket_claim',
        'ticket_transcript', 'ticket_reopen', 'ticket_delete'
    ],
    prefixes: ['ticket_open:', 'ticket_modal:', 'ticket_select:'],

    async execute(interaction) {
        if (!interaction.inGuild()) return;
        const id = interaction.customId;

        if (interaction.isModalSubmit()) return handleModal(interaction);
        if (interaction.isStringSelectMenu()) return handleSelect(interaction);

        switch (id) {
            case 'ticket_close':
            case 'close_partner_ticket':
                return handleCloseRequest(interaction);
            case 'ticket_close_confirm':
            case 'confirm_close_ticket':
                return handleCloseConfirm(interaction);
            case 'ticket_close_cancel':
            case 'cancel_close_ticket':
                return interaction.update({ embeds: [infoEmbed('Cancelled', 'The ticket will stay open.')], components: [], content: null });
            case 'ticket_claim':
                return handleClaim(interaction);
            case 'ticket_transcript':
                return handleTranscript(interaction);
            case 'ticket_reopen':
                return handleReopen(interaction);
            case 'ticket_delete':
                return handleDelete(interaction);
            default:
                return handleOpen(interaction);
        }
    }
};
