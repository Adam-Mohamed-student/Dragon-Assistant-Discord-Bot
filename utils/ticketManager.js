// utils/ticketManager.js
// Ticket system: panels, ticket channels, claiming, transcripts. Records live in data/tickets.json.
const fs = require('fs');
const path = require('path');
const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    OverwriteType,
    PermissionsBitField,
    StringSelectMenuBuilder,
    TextInputStyle
} = require('discord.js');
const { createEmbed, COLORS } = require('./embedBuilder');
const { getServerConfig } = require('./serverConfig');
const { isStaff } = require('./permissions');
const { discordTimestamp, formatDuration } = require('./timeFormatter');
const { generateFromMessages, ExportReturnType } = require('discord-html-transcripts');
const transcriptServer = require('./transcriptServer');
const { ticketName } = require('./ticketNaming');

const TICKETS_FILE = path.join(__dirname, '../data/tickets.json');
const TRANSCRIPT_MESSAGE_LIMIT = 2000;
const MAX_HTML_BYTES = 9.5 * 1024 * 1024; // stay under Discord's 10 MB upload limit
const DELETE_DELAY_MS = 5000;

// IDs used by the original partnership system. Only used when they still exist in the guild
// and nothing has been configured with the setup command.
const LEGACY = {
    category: process.env.LEGACY_TICKET_CATEGORY_ID || '',
    staffRole: process.env.LEGACY_STAFF_ROLE_ID || '',
    staffChannel: process.env.LEGACY_STAFF_CHANNEL_ID || ''
};

// Ticket categories. Each one has its own form (shown before the ticket is created) and channel name.
// To add a category, add an entry here and list its key in a panel below.
// Form limits (Discord): up to 5 fields, labels up to 45 characters.
const TICKET_TYPES = {
    support: {
        key: 'support',
        label: 'General Support',
        description: 'Questions, help, or anything else',
        channelPrefix: 'support',
        color: COLORS.PRIMARY,
        welcome: 'Thank you for contacting support. A member of our team will be with you shortly. Please share any additional details that may help us resolve your request.',
        fields: [
            { id: 'ticket_subject', label: 'Subject', style: TextInputStyle.Short, max: 100, placeholder: 'Short summary of your request' },
            { id: 'ticket_details', label: 'Details', style: TextInputStyle.Paragraph, max: 1000, placeholder: 'Describe your question or issue' }
        ]
    },
    purchase: {
        key: 'purchase',
        label: 'Purchase',
        description: 'Buy a product or ask about pricing',
        channelPrefix: 'buy',
        color: COLORS.SUCCESS,
        welcome: 'Thank you for your interest in buying from us. A member of our team will be with you shortly to complete your order.',
        fields: [
            { id: 'buy_product', label: 'Product', style: TextInputStyle.Short, max: 100, placeholder: 'What would you like to buy?' },
            { id: 'buy_quantity', label: 'Quantity', style: TextInputStyle.Short, max: 20, placeholder: 'e.g. 1' },
            { id: 'buy_payment', label: 'Payment Method', style: TextInputStyle.Short, max: 50, placeholder: 'e.g. LTC, PayPal' },
            { id: 'buy_notes', label: 'Additional Notes', style: TextInputStyle.Paragraph, max: 1000, required: false, placeholder: 'Anything else we should know (optional)' }
        ]
    },
    replacement: {
        key: 'replacement',
        label: 'Replacement',
        description: 'Report a faulty product or request a replacement',
        channelPrefix: 'replace',
        color: COLORS.WARNING,
        welcome: 'Thank you for reaching out. A member of our team will review your replacement request shortly. Please have your proof of purchase and any screenshots of the issue ready.',
        fields: [
            { id: 'replace_product', label: 'Product', style: TextInputStyle.Short, max: 100, placeholder: 'Which product needs a replacement?' },
            { id: 'replace_order', label: 'Order or Transaction ID', style: TextInputStyle.Short, max: 100, placeholder: 'From your receipt' },
            { id: 'replace_date', label: 'Purchase Date', style: TextInputStyle.Short, max: 50, placeholder: 'e.g. 21 October' },
            { id: 'replace_issue', label: 'What is wrong?', style: TextInputStyle.Paragraph, max: 1000, placeholder: 'Describe the problem in detail' }
        ]
    }
};

// Panels. A panel with one category shows a button; a panel with several shows a dropdown.
// Each panel's tickets are created in the Discord category stored under its `categoryKey` setting
// (ticketpanel<name>category command), and its logs and transcripts go to the channel under
// `logChannelKey` (ticketpanel<name>-transcript command). New ticket types belong in the support panel.
const TICKET_PANELS = {
    support: {
        key: 'support',
        title: 'Support',
        description: 'Need help? Choose the category that best matches your request from the menu below, and a member of our team will assist you in a private channel.',
        fields: [
            { name: 'Before Opening a Ticket', value: '• Check the rules and FAQ channels first\n• Have your order or transaction details ready\n• Open one ticket per issue' },
            { name: 'Response Time', value: 'Usually within 24 hours.' }
        ],
        types: ['support', 'replacement'],
        categoryKey: 'ticketCategory',
        logChannelKey: 'ticketLogChannel'
    },
    buy: {
        key: 'buy',
        title: 'Purchase',
        description: 'Ready to buy? Open a purchase ticket below and a member of our team will help you complete your order in a private channel.',
        fields: [
            { name: 'Before Opening a Ticket', value: '• Check the product and pricing channels first\n• Know which product and quantity you want\n• Have your payment method ready' },
            { name: 'Response Time', value: 'Usually within a few hours.' }
        ],
        types: ['purchase'],
        buttonLabel: 'Open Purchase Ticket',
        categoryKey: 'buyTicketCategory',
        logChannelKey: 'buyTicketLogChannel'
    }
};

let store = { counters: {}, tickets: {}, panels: {} };
const deleting = new Set();

function load() {
    try {
        if (fs.existsSync(TICKETS_FILE)) {
            const raw = fs.readFileSync(TICKETS_FILE, 'utf8');
            const parsed = raw.trim() ? JSON.parse(raw) : {};
            store = { counters: parsed.counters || {}, tickets: parsed.tickets || {}, panels: parsed.panels || {} };
        }
    } catch (error) {
        console.error('[tickets] Failed to load tickets.json:', error.message);
    }
}

function save() {
    try {
        fs.mkdirSync(path.dirname(TICKETS_FILE), { recursive: true });
        const tmp = `${TICKETS_FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
        fs.renameSync(tmp, TICKETS_FILE);
        return true;
    } catch (error) {
        console.error('[tickets] Failed to save tickets.json:', error.message);
        return false;
    }
}

load();

// ---------- Configuration helpers ----------

function getSupportRoleIds(guild) {
    const config = getServerConfig(guild.id);
    const ids = new Set([
        ...(config.ticketSupportRoles || []),
        ...(config.ticketStaffRoles || []),
        ...(config.staffRoles || [])
    ]);
    if (!ids.size && guild.roles.cache.has(LEGACY.staffRole)) ids.add(LEGACY.staffRole);
    return [...ids].filter(id => guild.roles.cache.has(id));
}

function isSupport(member) {
    if (!member) return false;
    if (isStaff(member) || member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return true;
    const roles = getSupportRoleIds(member.guild);
    return member.roles.cache.some(role => roles.includes(role.id));
}

function panelForType(typeKey) {
    return Object.values(TICKET_PANELS).find(panel => panel.types.includes(typeKey)) || TICKET_PANELS.support;
}

/** Discord category for a ticket type: its panel's category, then the support category. */
function getCategoryId(guild, typeKey = 'support') {
    const config = getServerConfig(guild.id);
    for (const id of [config[panelForType(typeKey).categoryKey], config.ticketCategory, LEGACY.category]) {
        const channel = id && guild.channels.cache.get(id);
        if (channel?.type === ChannelType.GuildCategory) return channel.id;
    }
    return null;
}

/** Transcript destination only; never fall back to a panel or general log channel. */
function getTicketLogChannel(guild, typeKey = 'support') {
    const config = getServerConfig(guild.id);
    const id = config[panelForType(typeKey).logChannelKey];
    const channel = id && guild.channels.cache.get(id);
    return channel?.isTextBased() ? channel : null;
}

/** Keep posted panel message IDs across restarts for administration and recovery. */
function registerPanel(message, panelKey) {
    if (!message?.guildId || !TICKET_PANELS[panelKey]) return;
    store.panels[message.id] = {
        messageId: message.id,
        channelId: message.channelId,
        guildId: message.guildId,
        panelKey,
        createdAt: Date.now()
    };
    save();
}

function getSavedPanels(guildId) {
    return Object.values(store.panels).filter(panel => panel.guildId === guildId);
}

function getType(key) {
    return TICKET_TYPES[key] || null;
}

// ---------- Records ----------

function restoreTicketRecord(channel) {
    if (!channel?.guild || channel.type !== ChannelType.GuildText || store.tickets[channel.id]) return false;

    const match = channel.topic?.match(/^(.+) ticket for .+ \((\d+)\)$/);
    const type = match && Object.values(TICKET_TYPES).find(ticketType => ticketType.label === match[1]);
    if (!type) return false;

    const ownerId = match[2];
    const lockedMembers = [...(channel.permissionOverwrites?.cache?.values() || [])]
        .filter(overwrite => overwrite.type === OverwriteType.Member
            && overwrite.id !== channel.client.user.id
            && overwrite.deny?.has(PermissionsBitField.Flags.ViewChannel))
        .map(overwrite => overwrite.id);
    const status = lockedMembers.includes(ownerId) ? 'closed' : 'open';
    const numberMatch = channel.name?.match(/-(\d{4,})$/);
    const number = numberMatch ? Number(numberMatch[1]) : null;
    if (Number.isSafeInteger(number)) {
        store.counters[channel.guild.id] = Math.max(store.counters[channel.guild.id] || 0, number);
    }
    store.tickets[channel.id] = {
        channelId: channel.id,
        guildId: channel.guild.id,
        ownerId,
        type: type.key,
        number: Number.isSafeInteger(number) ? number : null,
        createdAt: channel.createdTimestamp || Date.now(),
        claimedBy: null,
        answers: [],
        status,
        ...(status === 'closed' ? { lockedMembers } : {})
    };

    return true;
}

/** Rebuild missing ticket records from the metadata stored on Discord channels. */
function recoverTickets(client) {
    let recovered = 0;
    for (const guild of client.guilds.cache.values()) {
        for (const channel of guild.channels.cache.values()) {
            if (restoreTicketRecord(channel)) recovered++;
        }
    }

    return {
        recovered,
        saved: recovered === 0 || save()
    };
}

function getTicket(channel) {
    if (!channel?.guild) return null;
    if (store.tickets[channel.id]) return store.tickets[channel.id];
    if (restoreTicketRecord(channel)) {
        save();
        return store.tickets[channel.id];
    }

    // Partnership tickets created by the old system (named partner-<username>, no record).
    const legacyParent = channel.parentId && (channel.parentId === LEGACY.category || channel.parentId === getCategoryId(channel.guild));
    if (channel.name?.startsWith('partner-') && legacyParent) {
        const owner = channel.permissionOverwrites?.cache.find(o => o.type === OverwriteType.Member && o.id !== channel.client.user.id);
        return {
            channelId: channel.id,
            guildId: channel.guild.id,
            ownerId: owner?.id || null,
            type: 'partnership',
            number: null,
            createdAt: channel.createdTimestamp,
            claimedBy: null,
            legacy: true
        };
    }
    return null;
}

function updateTicket(channelId, changes) {
    if (!store.tickets[channelId]) return false;
    Object.assign(store.tickets[channelId], changes);
    return save();
}

/** Returns the user's open ticket channel of this type, pruning records whose channel was deleted. */
function findOpenTicket(guild, userId, type) {
    let pruned = false;
    let found = null;
    for (const [channelId, record] of Object.entries(store.tickets)) {
        if (record.guildId !== guild.id) continue;
        const channel = guild.channels.cache.get(channelId);
        if (!channel) {
            delete store.tickets[channelId];
            pruned = true;
            continue;
        }
        if (record.ownerId === userId && record.type === type && record.status !== 'closed') found = channel;
    }
    if (pruned) save();
    return found;
}

// ---------- Panels ----------

function getPanel(key) {
    return TICKET_PANELS[key] || null;
}

/** The dropdown on a multi-category panel. Rebuilt after each pick so the menu resets for the member. */
function panelMenu(panel) {
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(`ticket_select:${panel.key}`)
            .setPlaceholder('Select a category to open a ticket')
            .addOptions(panel.types.map(key => ({
                label: TICKET_TYPES[key].label,
                description: TICKET_TYPES[key].description,
                value: key
            })))
    );
}

function buildPanel(panelKey, guild) {
    const panel = getPanel(panelKey);
    const single = panel.types.length === 1;
    const categories = single ? [] : [{
        name: 'Categories',
        value: panel.types.map(key => `• **${TICKET_TYPES[key].label}**: ${TICKET_TYPES[key].description.toLowerCase()}`).join('\n')
    }];
    const embed = createEmbed({
        color: TICKET_TYPES[panel.types[0]].color,
        author: { name: guild.name, iconURL: guild.iconURL() || undefined },
        title: panel.title,
        description: panel.description,
        fields: [...categories, ...panel.fields],
        footer: single ? 'Click the button below to open a private ticket.' : 'Select a category below to open a private ticket.',
        timestamp: false
    });

    if (!single) return { embeds: [embed], components: [panelMenu(panel)] };

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ticket_open:${panel.types[0]}`).setLabel(panel.buttonLabel).setStyle(ButtonStyle.Primary)
    );
    return { embeds: [embed], components: [row] };
}

function ticketControls(claimed = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_close').setLabel('Close Ticket').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ticket_claim').setLabel(claimed ? 'Unclaim' : 'Claim').setStyle(ButtonStyle.Secondary)
    );
}

// ---------- Lifecycle ----------

/**
 * Create a ticket channel for a member.
 * answers: [{ name, value }] shown in the opening message.
 */
async function createTicket(member, typeKey, answers = []) {
    const guild = member.guild;
    const type = getType(typeKey);
    const supportRoles = getSupportRoleIds(guild);

    const number = (store.counters[guild.id] || 0) + 1;
    const name = ticketName(type, answers, number);
    // Reserve before the first await so simultaneous submissions get distinct numbers.
    store.counters[guild.id] = number;
    if (!save()) throw new Error('Could not save the ticket number. Check the data folder.');

    const memberPerms = [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks
    ];

    const channel = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: getCategoryId(guild, type.key) || undefined,
        topic: `${type.label} ticket for ${member.user.tag} (${member.id})`,
        reason: `${type.label} ticket opened by ${member.user.tag}`,
        permissionOverwrites: [
            { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
            { id: member.id, allow: memberPerms },
            {
                id: guild.client.user.id,
                allow: [...memberPerms, PermissionsBitField.Flags.ManageChannels, PermissionsBitField.Flags.ManageMessages]
            },
            ...supportRoles.map(id => ({ id, allow: [...memberPerms, PermissionsBitField.Flags.ManageMessages] }))
        ]
    });

    store.tickets[channel.id] = {
        channelId: channel.id,
        guildId: guild.id,
        ownerId: member.id,
        type: type.key,
        number,
        createdAt: Date.now(),
        claimedBy: null,
        answers
    };
    save();

    const embed = createEmbed({
        color: type.color,
        author: { name: member.user.tag, iconURL: member.user.displayAvatarURL() },
        title: `${type.label} Ticket #${String(number).padStart(4, '0')}`,
        description: type.welcome,
        fields: answers,
        footer: `Opened by ${member.user.tag} | ${member.id}`
    });
    await channel.send({ content: `${member}`, embeds: [embed], components: [ticketControls()] });

    console.log(`[tickets] Opened ${name} in ${guild.name} for ${member.user.tag}.`);
    return channel;
}

function formatTime(ms) {
    return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

async function fetchAllMessages(channel) {
    const messages = [];
    let before;
    while (messages.length < TRANSCRIPT_MESSAGE_LIMIT) {
        // A fetch failure must not produce a misleading empty/partial transcript.
        const batch = await channel.messages.fetch({ limit: 100, before });
        if (!batch?.size) break;
        messages.push(...batch.values());
        before = batch.last().id;
        if (batch.size < 100) break;
    }
    return messages.reverse();
}

function textTranscript(channel, record, messages, owner) {
    const type = getType(record.type);
    const lines = [
        `Transcript of #${channel.name}`,
        `Server:    ${channel.guild.name} (${channel.guild.id})`,
        `Type:      ${type?.label || record.type || 'Channel'}`,
        `Opened by: ${owner ? `${owner.tag} (${owner.id})` : record.ownerId || 'Unknown'}`,
        `Opened:    ${formatTime(record.createdAt || channel.createdTimestamp)}`,
        `Exported:  ${formatTime(Date.now())}`,
        `Messages:  ${messages.length}${messages.length >= TRANSCRIPT_MESSAGE_LIMIT ? ' (limit reached)' : ''}`,
        '-'.repeat(60),
        ''
    ];

    for (const message of messages) {
        lines.push(`[${formatTime(message.createdTimestamp)}] ${message.author.tag} (${message.author.id}):${message.content ? ` ${message.content}` : ''}`);
        for (const embed of message.embeds) {
            const parts = [embed.title, embed.description].filter(Boolean).join(' - ');
            if (parts) lines.push(`    [Embed] ${parts.replace(/\n/g, ' ').slice(0, 500)}`);
            for (const field of embed.fields) lines.push(`    [Field] ${field.name}: ${field.value.replace(/\n/g, ' ')}`);
        }
        for (const attachment of message.attachments.values()) lines.push(`    [Attachment] ${attachment.name} ${attachment.url}`);
    }
    return Buffer.from(lines.join('\n'), 'utf8');
}

/**
 * Discord-style HTML transcript. Images are embedded so they keep working after Discord's
 * attachment links expire; if that makes the file too large to upload, images are linked instead.
 * Returns null if rendering fails (the caller falls back to the plain-text transcript).
 */
async function htmlTranscript(channel, messages) {
    const options = {
        returnType: ExportReturnType.Buffer,
        poweredBy: false,
        footerText: 'Exported {number} message{s}.',
        favicon: 'guild',
        hydrate: true
    };
    try {
        const withImages = await generateFromMessages(messages, channel, { ...options, saveImages: true });
        if (withImages.length <= MAX_HTML_BYTES) return withImages;
        return await generateFromMessages(messages, channel, { ...options, saveImages: false });
    } catch (error) {
        console.error(`[tickets] HTML transcript failed for #${channel.name}: ${error.message}`);
        return null;
    }
}

/**
 * Build a transcript of a channel (ticket or not) and publish it to the transcript website if configured.
 * Returns { buffer, fileName, url, count, owner, record }.
 */
async function generateTranscript(channel) {
    const record = getTicket(channel) || { ownerId: null, type: null, createdAt: channel.createdTimestamp };
    const messages = await fetchAllMessages(channel);
    const owner = record.ownerId ? await channel.client.users.fetch(record.ownerId).catch(() => null) : null;

    const html = await htmlTranscript(channel, messages);
    const buffer = html || textTranscript(channel, record, messages, owner);
    const url = html ? await transcriptServer.publishTranscript(html) : null;

    return {
        buffer,
        fileName: `transcript-${channel.name}.${html ? 'html' : 'txt'}`,
        url,
        count: messages.length,
        owner,
        record
    };
}

function transcriptRow(url) {
    if (!url) return [];
    return [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('View Transcript').setURL(url)
    )];
}

function transcriptSummary(channel, transcript, { title, actor, actorLabel, reason }) {
    const { record, owner, count, url } = transcript;
    const type = getType(record.type);
    return createEmbed({
        color: COLORS.NEUTRAL,
        title,
        fields: [
            { name: 'Ticket', value: `#${channel.name}`, inline: true },
            { name: 'Type', value: type?.label || 'Channel', inline: true },
            { name: 'Messages', value: String(count), inline: true },
            { name: 'Opened By', value: owner ? `${owner} (\`${owner.id}\`)` : 'Unknown', inline: true },
            { name: actorLabel, value: `${actor} (\`${actor.id}\`)`, inline: true },
            { name: 'Claimed By', value: record.claimedBy ? `<@${record.claimedBy}>` : 'Unclaimed', inline: true },
            { name: 'Opened', value: discordTimestamp(record.createdAt || channel.createdTimestamp, 'f'), inline: true },
            { name: 'Duration', value: formatDuration(Date.now() - (record.createdAt || channel.createdTimestamp)), inline: true },
            reason ? { name: 'Reason', value: reason } : null,
            { name: 'Transcript', value: url ? `[Open in browser](${url})` : 'Attached below. Download it and open it in any browser.' }
        ]
    });
}

/**
 * Save a transcript of the channel to the ticket log channel, or DM it to `recipient` (a User).
 * Returns { ok, url, error }.
 */
async function sendTranscript(channel, requestedBy, recipient = null) {
    const transcript = await generateTranscript(channel);
    const file = () => new AttachmentBuilder(transcript.buffer, { name: transcript.fileName });

    if (recipient) {
        try {
            await recipient.send({
                embeds: [createEmbed({
                    color: COLORS.NEUTRAL,
                    title: 'Ticket Transcript',
                    description: `Here is the transcript of **#${channel.name}** in **${channel.guild.name}**.` +
                        (transcript.url ? ' Use the button below to view it in your browser.' : ' Download the attached file and open it in any browser.'),
                    footer: `Sent by ${requestedBy.tag}`
                })],
                components: transcriptRow(transcript.url),
                files: [file()]
            });
            return { ok: true, url: transcript.url };
        } catch {
            return { ok: false, error: `I could not send a direct message to ${recipient}. They may have direct messages turned off.` };
        }
    }

    const typeKey = transcript.record.type || 'support';
    const logChannel = getTicketLogChannel(channel.guild, typeKey);
    if (!logChannel) {
        return { ok: false, error: `No transcript channel is set. Use \`ticketpanel${panelForType(typeKey).key}-transcript #channel\` to choose one.` };
    }
    try {
        const savedMessage = await logChannel.send({
            embeds: [transcriptSummary(channel, transcript, { title: 'Ticket Transcript Saved', actor: requestedBy, actorLabel: 'Saved By' })],
            components: transcriptRow(transcript.url),
            files: [file()]
        });
        return { ok: true, url: transcript.url, channel: logChannel, messageId: savedMessage.id };
    } catch (error) {
        console.error(`[tickets] Could not post transcript: ${error.message}`);
        return { ok: false, error: `I could not post in ${logChannel}. Check my permissions there.` };
    }
}

// ---------- Close / reopen / delete ----------

const MEMBER_ACCESS = {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true,
    AttachFiles: true,
    EmbedLinks: true
};

async function syncSupportRoles(guild, previousTicketStaffRoles = []) {
    const currentRoleIds = new Set(getSupportRoleIds(guild));
    const removedRoleIds = previousTicketStaffRoles.filter(id => !currentRoleIds.has(id));
    const failed = [];
    let updated = 0;

    for (const record of Object.values(store.tickets)) {
        if (record.guildId !== guild.id) continue;
        const channel = guild.channels.cache.get(record.channelId);
        if (!channel) continue;

        for (const roleId of currentRoleIds) {
            try {
                await channel.permissionOverwrites.edit(roleId, {
                    ...MEMBER_ACCESS,
                    ManageMessages: true
                }, { reason: 'Sync ticket staff role access' });
                updated++;
            } catch (error) {
                console.error(`[tickets] Could not grant ticket access to role ${roleId} in ${channel.id}: ${error.message}`);
                failed.push({ channelId: channel.id, roleId });
            }
        }

        for (const roleId of removedRoleIds) {
            try {
                if (channel.permissionOverwrites.cache.has(roleId)) {
                    await channel.permissionOverwrites.delete(roleId, 'Ticket staff role removed');
                    updated++;
                }
            } catch (error) {
                console.error(`[tickets] Could not remove ticket access for role ${roleId} in ${channel.id}: ${error.message}`);
                failed.push({ channelId: channel.id, roleId });
            }
        }
    }

    return { updated, failed };
}

function closedControls(disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_transcript').setLabel('Transcript').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
        new ButtonBuilder().setCustomId('ticket_reopen').setLabel('Reopen').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
        new ButtonBuilder().setCustomId('ticket_delete').setLabel('Delete').setStyle(ButtonStyle.Danger).setDisabled(disabled)
    );
}

/** Members (not roles) with access to the ticket who are not support staff: the owner and anyone added. */
async function ticketMembers(channel, record) {
    const ids = new Set(record.ownerId ? [record.ownerId] : []);
    for (const overwrite of channel.permissionOverwrites.cache.values()) {
        if (overwrite.type === OverwriteType.Member && overwrite.id !== channel.client.user.id) ids.add(overwrite.id);
    }
    const result = [];
    for (const id of ids) {
        const member = await channel.guild.members.fetch(id).catch(() => null);
        if (member && isSupport(member) && id !== record.ownerId) continue;
        result.push(id);
    }
    return result;
}

/** Make sure a record exists in the store (old partnership tickets have none). */
function ensureRecord(channel) {
    const record = getTicket(channel);
    if (!record) return null;
    if (!store.tickets[channel.id]) {
        store.tickets[channel.id] = { ...record, legacy: undefined };
        save();
    }
    return store.tickets[channel.id];
}

async function disableControls(channel, record) {
    if (!record.controlsMessageId) return;
    const message = await channel.messages.fetch(record.controlsMessageId).catch(() => null);
    if (message) await message.edit({ components: [closedControls(true)] }).catch(() => {});
}

/**
 * Close a ticket the way Ticket Tool does: the owner and added members lose access,
 * and support staff get Transcript / Reopen / Delete controls. Nothing is deleted yet.
 */
async function closeTicket(channel, closedBy, reason) {
    const record = ensureRecord(channel);
    if (!record) return { ok: false, error: 'This channel is not a ticket.' };
    if (record.status === 'closed') return { ok: false, error: 'This ticket is already closed. Use the Reopen or Delete buttons below.' };

    const lockedMembers = await ticketMembers(channel, record);
    const failedLocks = [];
    for (const id of lockedMembers) {
        await channel.permissionOverwrites.edit(id, { ViewChannel: false, SendMessages: false }, { reason: `Ticket closed by ${closedBy.tag}` })
            .catch(error => {
                failedLocks.push(id);
                console.error(`[tickets] Could not lock ${id} out of #${channel.name}: ${error.message}`);
            });
    }
    if (failedLocks.length) {
        return { ok: false, error: `I could not remove access for ${failedLocks.map(id => `<@${id}>`).join(', ')}. Check my Manage Channels permission and try again.` };
    }

    const message = await channel.send({
        embeds: [
            createEmbed({
                color: COLORS.WARNING,
                description: `Ticket closed by ${closedBy}`,
                fields: reason ? [{ name: 'Reason', value: reason }] : [],
                timestamp: false
            }),
            createEmbed({
                color: COLORS.NEUTRAL,
                description: '```Support team ticket controls```',
                timestamp: false
            })
        ],
        components: [closedControls()],
        allowedMentions: { parse: [] }
    });

    Object.assign(record, {
        status: 'closed',
        closedBy: closedBy.id,
        closedAt: Date.now(),
        closeReason: reason || null,
        lockedMembers,
        controlsMessageId: message.id
    });
    if (!save()) {
        return { ok: false, error: 'The ticket was closed, but I could not save its closed status to data/tickets.json. Check folder write permissions.' };
    }

    console.log(`[tickets] Closed #${channel.name} in ${channel.guild.name} (by ${closedBy.tag}).`);
    return { ok: true };
}

/** Reopen a closed ticket and give the owner and added members their access back. */
async function reopenTicket(channel, reopenedBy) {
    const record = ensureRecord(channel);
    if (!record) return { ok: false, error: 'This channel is not a ticket.' };
    if (record.status !== 'closed') return { ok: false, error: 'This ticket is already open.' };

    for (const id of record.lockedMembers || (record.ownerId ? [record.ownerId] : [])) {
        await channel.permissionOverwrites.edit(id, MEMBER_ACCESS, { reason: `Ticket reopened by ${reopenedBy.tag}` })
            .catch(error => console.error(`[tickets] Could not restore ${id} in #${channel.name}: ${error.message}`));
    }

    await disableControls(channel, record);
    Object.assign(record, { status: 'open', closedBy: null, closedAt: null, closeReason: null, lockedMembers: [], controlsMessageId: null });
    save();

    await channel.send({
        content: record.ownerId ? `<@${record.ownerId}>` : undefined,
        embeds: [createEmbed({ color: COLORS.SUCCESS, description: `Ticket reopened by ${reopenedBy}`, timestamp: false })]
    }).catch(() => {});

    console.log(`[tickets] Reopened #${channel.name} in ${channel.guild.name} (by ${reopenedBy.tag}).`);
    return { ok: true };
}

/**
 * Delete the ticket channel. No transcript is saved here: staff save one explicitly
 * with the Transcript button or the transcript command before deleting.
 */
async function deleteTicket(channel, deletedBy) {
    if (deleting.has(channel.id)) return { ok: false, error: 'This ticket is already being deleted.' };
    deleting.add(channel.id);

    try {
        const record = getTicket(channel) || { type: 'support' };
        await channel.send({
            embeds: [createEmbed({ color: COLORS.ERROR, description: `This ticket will be deleted in ${DELETE_DELAY_MS / 1000} seconds.`, timestamp: false })]
        }).catch(() => {});

        setTimeout(() => {
            channel.delete(`Ticket deleted by ${deletedBy.tag}`)
                .then(() => {
                    delete store.tickets[channel.id];
                    save();
                })
                .catch(error => console.error(`[tickets] Could not delete ${channel.name}: ${error.message}`))
                .finally(() => deleting.delete(channel.id));
        }, DELETE_DELAY_MS);

        console.log(`[tickets] Deleted #${channel.name} in ${channel.guild.name} (by ${deletedBy.tag}).`);
        return { ok: true };
    } catch (error) {
        deleting.delete(channel.id);
        throw error;
    }
}

/** Toggle the claim on a ticket. Returns the new claimer ID or null when unclaimed. */
function toggleClaim(channel, member) {
    const record = getTicket(channel);
    if (!record) return undefined;
    const claimedBy = record.claimedBy === member.id ? null : member.id;
    if (store.tickets[channel.id]) updateTicket(channel.id, { claimedBy });
    else record.claimedBy = claimedBy;
    return claimedBy;
}

async function addToTicket(channel, member) {
    await channel.permissionOverwrites.edit(member.id, MEMBER_ACCESS, { reason: 'Added to ticket' });
}

async function removeFromTicket(channel, member) {
    await channel.permissionOverwrites.delete(member.id, 'Removed from ticket');
}

module.exports = {
    TICKET_TYPES,
    TICKET_PANELS,
    getType,
    getPanel,
    getCategoryId,
    panelMenu,
    recoverTickets,
    getTicket,
    ensureRecord,
    updateTicket,
    findOpenTicket,
    getSupportRoleIds,
    isSupport,
    syncSupportRoles,
    getTicketLogChannel,
    registerPanel,
    getSavedPanels,
    buildPanel,
    ticketControls,
    createTicket,
    closeTicket,
    reopenTicket,
    deleteTicket,
    sendTranscript,
    toggleClaim,
    addToTicket,
    removeFromTicket
};
