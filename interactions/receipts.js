// interactions/receipts.js
// "Email Receipt" button and the email address modal.
//   receipt_email_<transactionId>   button on a receipt message -> opens the modal
//   email_modal_<transactionId>     modal submit -> emails the receipt
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags
} = require('discord.js');
const nodemailer = require('nodemailer');
const config = require('../config.json');
const { createEmbed, errorEmbed, successEmbed, COLORS } = require('../utils/embedBuilder');
const { discordTimestamp } = require('../utils/timeFormatter');
const { isStaff } = require('../utils/permissions');
const { getReceipt, updateReceipt } = require('../utils/dataManager');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_COOLDOWN_MS = 60 * 1000;

let transporter = null;
function getTransporter() {
    const user = process.env.EMAIL_USER;
    const pass = process.env.EMAIL_PASS;
    if (!user || !pass) return null;
    if (!transporter) {
        transporter = nodemailer.createTransport({
            service: config.email?.service || 'gmail',
            auth: { user, pass }
        });
    }
    return transporter;
}

// ---------- Shared builders (also used by the receipt commands) ----------

function buildReceiptEmbed(receipt, guild) {
    return createEmbed({
        color: COLORS.SUCCESS,
        author: guild ? { name: guild.name, iconURL: guild.iconURL() || undefined } : undefined,
        title: 'Purchase Receipt',
        description: `Thank you for your purchase, <@${receipt.customerId}>. Keep this receipt for your records.`,
        fields: [
            { name: 'Product', value: receipt.product, inline: false },
            { name: 'Amount', value: receipt.price, inline: true },
            { name: 'Payment Method', value: receipt.paymentMethod, inline: true },
            { name: 'Seller', value: receipt.seller, inline: true },
            { name: 'Date', value: discordTimestamp(receipt.timestamp, 'F'), inline: true },
            { name: 'Transaction ID', value: `\`${receipt.transactionId}\``, inline: true }
        ],
        footer: `Transaction ${receipt.transactionId}`,
        timestamp: new Date(receipt.timestamp)
    });
}

function buildReceiptRow(transactionId) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`receipt_email_${transactionId}`)
            .setLabel('Email Receipt')
            .setStyle(ButtonStyle.Primary)
    );
}

// ---------- Email ----------

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Discord mentions mean nothing in an email; show plain names instead.
function plainSeller(receipt) {
    return receipt.sellerName || String(receipt.seller || '').replace(/<@!?(\d+)>/g, 'Staff member');
}

function buildEmailHtml(receipt, storeName) {
    const rows = [
        ['Transaction ID', receipt.transactionId],
        ['Product', receipt.product],
        ['Amount', receipt.price],
        ['Payment Method', receipt.paymentMethod],
        ['Seller', plainSeller(receipt)],
        ['Date', new Date(receipt.timestamp).toUTCString()]
    ].map(([label, value]) => `
            <tr>
                <td style="padding:10px 0;color:#6b7280;font-size:14px;border-bottom:1px solid #e5e7eb;width:40%;">${escapeHtml(label)}</td>
                <td style="padding:10px 0;color:#111827;font-size:14px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:600;">${escapeHtml(value)}</td>
            </tr>`).join('');

    return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
        <tr><td align="center">
            <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;">
                <tr><td style="background:#2b2d31;padding:24px 32px;">
                    <div style="color:#ffffff;font-size:20px;font-weight:700;">${escapeHtml(storeName)}</div>
                    <div style="color:#b5bac1;font-size:14px;margin-top:4px;">Purchase Receipt</div>
                </td></tr>
                <tr><td style="padding:24px 32px;">
                    <p style="margin:0 0 16px;color:#111827;font-size:15px;">Thank you for your purchase. Your receipt details are below.</p>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}
                    </table>
                    <p style="margin:24px 0 0;color:#6b7280;font-size:12px;">Please keep this email for your records. If you have any questions about this order, contact the seller in the Discord server and quote the transaction ID above.</p>
                </td></tr>
            </table>
        </td></tr>
    </table>
</body>
</html>`;
}

function buildEmailText(receipt, storeName) {
    return [
        `${storeName} - Purchase Receipt`,
        '',
        `Transaction ID: ${receipt.transactionId}`,
        `Product: ${receipt.product}`,
        `Amount: ${receipt.price}`,
        `Payment Method: ${receipt.paymentMethod}`,
        `Seller: ${plainSeller(receipt)}`,
        `Date: ${new Date(receipt.timestamp).toUTCString()}`,
        '',
        'Please keep this email for your records.'
    ].join('\n');
}

// ---------- Handlers ----------

function canAccess(interaction, receipt) {
    if (receipt.customerId === interaction.user.id) return true;
    return Boolean(interaction.member && isStaff(interaction.member));
}

async function handleButton(interaction, transactionId) {
    const receipt = getReceipt(transactionId);
    if (!receipt || !canAccess(interaction, receipt)) {
        return interaction.reply({
            embeds: [errorEmbed('Receipt Unavailable', 'This receipt could not be found, or it belongs to another customer.')],
            flags: MessageFlags.Ephemeral
        });
    }
    if (!getTransporter()) {
        return interaction.reply({
            embeds: [errorEmbed('Email Unavailable', 'Email receipts are not configured on this bot. Please contact a staff member.')],
            flags: MessageFlags.Ephemeral
        });
    }

    const modal = new ModalBuilder()
        .setCustomId(`email_modal_${receipt.transactionId}`)
        .setTitle('Email Receipt')
        .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId('email')
                .setLabel('Email address')
                .setStyle(TextInputStyle.Short)
                .setPlaceholder('name@example.com')
                .setRequired(true)
                .setMaxLength(254)
        ));

    return interaction.showModal(modal);
}

async function handleModal(interaction, transactionId) {
    const receipt = getReceipt(transactionId);
    const address = interaction.fields.getTextInputValue('email').trim();

    if (!receipt || !canAccess(interaction, receipt)) {
        return interaction.reply({
            embeds: [errorEmbed('Receipt Unavailable', 'This receipt could not be found, or it belongs to another customer.')],
            flags: MessageFlags.Ephemeral
        });
    }
    if (!EMAIL_REGEX.test(address)) {
        return interaction.reply({
            embeds: [errorEmbed('Invalid Email', 'Please enter a valid email address, for example `name@example.com`.')],
            flags: MessageFlags.Ephemeral
        });
    }
    if (receipt.emailedAt && Date.now() - receipt.emailedAt < EMAIL_COOLDOWN_MS) {
        return interaction.reply({
            embeds: [errorEmbed('Please Wait', 'This receipt was emailed moments ago. Please wait a minute before requesting it again.')],
            flags: MessageFlags.Ephemeral
        });
    }

    const mailer = getTransporter();
    if (!mailer) {
        return interaction.reply({
            embeds: [errorEmbed('Email Unavailable', 'Email receipts are not configured on this bot. Please contact a staff member.')],
            flags: MessageFlags.Ephemeral
        });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const storeName = receipt.guildName || interaction.guild?.name || 'Store';
    try {
        await mailer.sendMail({
            from: `"${storeName.replace(/"/g, '')} Receipts" <${process.env.EMAIL_USER}>`,
            to: address,
            subject: `Receipt ${receipt.transactionId} - ${receipt.product}`,
            text: buildEmailText(receipt, storeName),
            html: buildEmailHtml(receipt, storeName)
        });
    } catch (error) {
        console.error(`[receipts] Failed to email receipt ${receipt.transactionId}: ${error.message}`);
        return interaction.editReply({
            embeds: [errorEmbed('Email Failed', 'The receipt could not be sent. Please check the address and try again later.')]
        });
    }

    updateReceipt(receipt.transactionId, {
        emailedAt: Date.now(),
        emailCount: (receipt.emailCount || 0) + 1
    });

    return interaction.editReply({
        embeds: [successEmbed('Receipt Sent', `Your receipt has been emailed to **${address}**. Check your spam folder if it does not arrive within a few minutes.`)]
    });
}

module.exports = {
    name: 'receipts',
    prefixes: ['receipt_email_', 'email_modal_'],
    buildReceiptEmbed,
    buildReceiptRow,

    async execute(interaction) {
        const { customId } = interaction;
        if (interaction.isButton() && customId.startsWith('receipt_email_')) {
            return handleButton(interaction, customId.slice('receipt_email_'.length));
        }
        if (interaction.isModalSubmit() && customId.startsWith('email_modal_')) {
            return handleModal(interaction, customId.slice('email_modal_'.length));
        }
    }
};
