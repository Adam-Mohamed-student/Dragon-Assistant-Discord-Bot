// interactions/embedCreator.js
// Embed creator: the "Open Embed Creator" button and the form (modal) it opens.
// customIds:
//   embed_open_modal                 button posted by the embed command
//   embed_create_modal               modal, sends to the channel it was opened in
//   embed_create_modal:<channelId>   modal, sends to a specific channel (from /embed channel:)
const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, MessageFlags } = require('discord.js');
const { createEmbed, successEmbed, errorEmbed, COLORS } = require('../utils/embedBuilder');
const { isStaff } = require('../utils/permissions');

function buildEmbedModal(channelId) {
    const input = (id, label, style, placeholder, required, max) =>
        new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId(id)
                .setLabel(label)
                .setStyle(style)
                .setPlaceholder(placeholder)
                .setRequired(required)
                .setMaxLength(max)
        );

    return new ModalBuilder()
        .setCustomId(channelId ? `embed_create_modal:${channelId}` : 'embed_create_modal')
        .setTitle('Create Embed')
        .addComponents(
            input('embed_title', 'Title', TextInputStyle.Short, 'Announcement title', true, 256),
            input('embed_description', 'Description', TextInputStyle.Paragraph, 'Main content. Markdown is supported.', true, 4000),
            input('embed_color', 'Color (hex, optional)', TextInputStyle.Short, '#5865F2', false, 7),
            input('embed_footer', 'Footer (optional)', TextInputStyle.Short, 'Footer text', false, 256),
            input('embed_image', 'Image URL (optional)', TextInputStyle.Short, 'https://example.com/image.png', false, 500)
        );
}

function parseColor(value) {
    if (!value) return { color: COLORS.PRIMARY };
    const hex = value.trim().replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(hex)) return { color: parseInt(hex, 16) };
    if (/^[0-9a-f]{3}$/i.test(hex)) return { color: parseInt(hex.split('').map(c => c + c).join(''), 16) };
    return { color: COLORS.PRIMARY, warning: `\`${value}\` is not a valid hex color, so the default color was used.` };
}

function parseImage(value) {
    if (!value) return {};
    try {
        const url = new URL(value.trim());
        if (url.protocol === 'http:' || url.protocol === 'https:') return { image: url.href };
    } catch {
        // fall through
    }
    return { warning: 'The image URL was not a valid http(s) link, so no image was added.' };
}

async function handleModal(interaction) {
    const targetId = interaction.customId.split(':')[1];
    const channel = targetId ? interaction.guild.channels.cache.get(targetId) : interaction.channel;

    if (!channel?.isTextBased()) {
        return interaction.reply({ embeds: [errorEmbed('Channel Unavailable', 'The target channel no longer exists.')], flags: MessageFlags.Ephemeral });
    }

    const permissions = channel.permissionsFor(interaction.guild.members.me);
    if (!permissions?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) {
        return interaction.reply({ embeds: [errorEmbed('Missing Permissions', `I cannot send embeds in ${channel}.`)], flags: MessageFlags.Ephemeral });
    }

    const field = id => interaction.fields.getTextInputValue(id)?.trim();
    const { color, warning: colorWarning } = parseColor(field('embed_color'));
    const { image, warning: imageWarning } = parseImage(field('embed_image'));

    const embed = createEmbed({
        color,
        title: field('embed_title'),
        description: field('embed_description'),
        footer: field('embed_footer') || undefined,
        image
    });

    await channel.send({ embeds: [embed] });

    const notes = [colorWarning, imageWarning].filter(Boolean);
    return interaction.reply({
        embeds: [successEmbed('Embed Sent', [`Your embed was posted in ${channel}.`, ...notes].join('\n\n'))],
        flags: MessageFlags.Ephemeral
    });
}

module.exports = {
    name: 'embedCreator',
    customIds: ['embed_open_modal', 'embed_create_modal'],
    prefixes: ['embed_create_modal:'],
    buildEmbedModal,

    async execute(interaction) {
        // Anyone can click a posted button, so check staff access on every step.
        if (!isStaff(interaction.member)) {
            return interaction.reply({ embeds: [errorEmbed('Missing Permissions', 'Only staff can use the embed creator.')], flags: MessageFlags.Ephemeral });
        }

        if (interaction.isButton()) {
            return interaction.showModal(buildEmbedModal());
        }

        if (interaction.isModalSubmit()) {
            return handleModal(interaction);
        }
    }
};
