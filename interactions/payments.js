// interactions/payments.js
// "Copy" buttons for PayPal emails and crypto addresses. Replies privately with the raw
// value in a code block so it can be copied easily on mobile.
//
// customIds:
//   copy_crypto_<userId>_<coin>     a member's crypto wallet
//   copy_paypal_<userId>            a member's PayPal email
//   copy_server_<guildId>_<coin>    the server's crypto wallet (coin may be "paypal")
//   copy_<userId>                   legacy PayPal button from older messages
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { errorEmbed } = require('../utils/embedBuilder');
const { getAddress, getServerAddress, getServerPaypal, getCoinInfo } = require('../utils/cryptoManager');
const { getPayPalEmail } = require('../utils/dataManager');

/** Build button rows (max 5 per row, 5 rows) from [{ customId, label }]. */
function buildCopyRows(buttons) {
    const rows = [];
    for (let i = 0; i < Math.min(buttons.length, 25); i += 5) {
        rows.push(new ActionRowBuilder().addComponents(
            buttons.slice(i, i + 5).map(b =>
                new ButtonBuilder().setCustomId(b.customId).setLabel(b.label).setStyle(ButtonStyle.Secondary)
            )
        ));
    }
    return rows;
}

function copyPayload(label, value) {
    return {
        content: `**${label}**\n\`\`\`\n${value}\n\`\`\``,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] }
    };
}

function notFound(interaction, what) {
    return interaction.reply({
        embeds: [errorEmbed('Not Available', `${what} is no longer saved. It may have been changed or removed.`)],
        flags: MessageFlags.Ephemeral
    });
}

module.exports = {
    name: 'payments',
    prefixes: ['copy_'],
    buildCopyRows,

    async execute(interaction) {
        if (!interaction.isButton()) return;
        const parts = interaction.customId.split('_');

        if (parts[1] === 'crypto') {
            const [, , userId, coin] = parts;
            const address = getAddress(userId, coin);
            const label = `${getCoinInfo(coin)?.name || coin.toUpperCase()} (${coin.toUpperCase()}) address`;
            if (!address) return notFound(interaction, `This ${coin.toUpperCase()} address`);
            return interaction.reply(copyPayload(label, address));
        }

        if (parts[1] === 'server') {
            const [, , guildId, coin] = parts;
            if (coin === 'paypal') {
                const email = getServerPaypal(guildId);
                if (!email) return notFound(interaction, 'This PayPal email');
                return interaction.reply(copyPayload('PayPal email', email));
            }
            const address = getServerAddress(guildId, coin);
            if (!address) return notFound(interaction, `This ${coin.toUpperCase()} address`);
            return interaction.reply(copyPayload(`${getCoinInfo(coin)?.name || coin.toUpperCase()} (${coin.toUpperCase()}) address`, address));
        }

        // copy_paypal_<userId> or legacy copy_<userId>
        const userId = parts[1] === 'paypal' ? parts[2] : parts[1];
        const email = getPayPalEmail(userId);
        if (!email) return notFound(interaction, 'This PayPal email');
        return interaction.reply(copyPayload('PayPal email', email));
    }
};
