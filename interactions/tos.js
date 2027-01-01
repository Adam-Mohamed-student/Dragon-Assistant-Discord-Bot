// interactions/tos.js
// Terms of Service content, panels, and the button / select-menu handler.
// Panels posted by the tos and tosadvanced commands are persistent: the buttons keep
// working after a restart because they are routed here rather than to a collector.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const { createEmbed, errorEmbed, COLORS } = require('../utils/embedBuilder');

const BRAND = 'DarkDragon';

const SECTIONS = {
    server: {
        label: 'Server Terms',
        summary: 'Server rules and guidelines',
        title: 'Server Terms and Conditions',
        color: COLORS.TOS_SERVER,
        description: 'Rules and guidelines for using our Discord server.',
        fields: [
            { name: '1. Respectful Behavior', value: 'All members must maintain respectful and appropriate behavior at all times. This includes no harassment, bullying, or hate speech of any kind.' },
            { name: '2. No Spamming', value: 'Do not spam messages, emojis, or mentions in any channels. This includes excessive caps and repetitive messages.' },
            { name: '3. Appropriate Content', value: 'Keep all content appropriate and follow Discord\'s Community Guidelines. No NSFW or explicit content.' },
            { name: '4. Channel Usage', value: 'Use channels for their intended purposes only. Keep discussions in appropriate channels.' },
            { name: '5. No Self Promotion', value: 'Unsolicited advertising or self-promotion is not allowed without explicit staff permission.' },
            { name: '6. Follow Staff Instructions', value: 'Always follow instructions from server staff and moderators. Staff decisions are final.' },
            { name: '7. Reporting Issues', value: 'Report any issues or rule violations to staff immediately through proper channels.' }
        ]
    },
    slot: {
        label: 'Slot Terms',
        summary: 'Slot purchase and usage',
        title: 'Slot Terms and Conditions',
        color: COLORS.TOS_SLOT,
        description: 'Terms specific to slot purchases and usage.',
        fields: [
            { name: '1. Slot Ownership', value: 'Slots are leased channels granted to users for specified durations. You do not permanently own the channel.' },
            { name: '2. Payment Terms', value: 'All slot payments are final and non-refundable. Chargebacks will result in immediate termination.' },
            { name: '3. Usage Rights', value: 'You may use your slot for personal discussions and activities as long as they follow server rules.' },
            { name: '4. Prohibited Content', value: 'Illegal, inappropriate, or malicious content is strictly forbidden and will result in immediate ban.' },
            { name: '5. Ping Limits', value: 'Respect daily ping limits (@here/@everyone). Exceeding limits may result in temporary restrictions.' },
            { name: '6. Slot Expiration', value: 'Slots automatically expire after the purchased duration. Save important content before expiration.' },
            { name: '7. Renewal Policy', value: 'Slots can be renewed before expiration at current rates. Late renewals may not be possible.' },
            { name: '8. Termination Rights', value: 'We reserve the right to terminate slots for rule violations without refund.' }
        ]
    },
    service: {
        label: 'Service Terms',
        summary: 'Service agreements',
        title: 'Service Terms and Conditions',
        color: COLORS.TOS_SERVICE,
        description: 'Terms governing our services and support.',
        fields: [
            { name: '1. Service Availability', value: 'We strive for 99% uptime but cannot guarantee uninterrupted service. Maintenance may occur.' },
            { name: '2. Support Scope', value: 'Support is provided for technical issues related to our services during business hours.' },
            { name: '3. Modification Rights', value: 'We reserve the right to modify services and terms at any time with reasonable notice.' },
            { name: '4. Liability Limitation', value: 'We are not liable for indirect damages from service use. Our liability is limited to service fees paid.' },
            { name: '5. Data Protection', value: 'We protect your data but cannot guarantee absolute security. Use strong passwords.' },
            { name: '6. Third-Party Services', value: 'We are not responsible for third-party service issues or content.' },
            { name: '7. Service Updates', value: 'Services may be temporarily unavailable for updates and maintenance. We will notify when possible.' },
            { name: '8. Account Security', value: 'You are responsible for maintaining account security. Report compromised accounts immediately.' }
        ]
    },
    marketing: {
        label: 'Marketing Terms',
        summary: 'Marketing policies',
        title: 'Marketing Terms and Conditions',
        color: COLORS.TOS_MARKETING,
        description: 'Terms related to marketing and communications.',
        fields: [
            { name: '1. Communication Consent', value: 'By using our services, you agree to receive service-related communications via Discord DM.' },
            { name: '2. Marketing Opt-out', value: 'You may opt-out of promotional communications by notifying staff, but service messages are required.' },
            { name: '3. Data Usage', value: 'We may use anonymized data for service improvement and analytics. No personal data is sold.' },
            { name: '4. Promotional Content', value: 'All promotional content is subject to change without notice. Promotions cannot be combined.' },
            { name: '5. Referral Programs', value: 'Referral programs have specific terms outlined in program details. Abuse results in termination.' },
            { name: '6. Social Media', value: 'Our social media presence is governed by platform-specific rules and our general terms.' },
            { name: '7. Content Rights', value: 'We retain rights to all promotional and marketing content created by us.' },
            { name: '8. Compliance', value: 'All marketing activities comply with applicable laws and Discord Terms of Service.' }
        ]
    },
    payment: {
        label: 'Payment Terms',
        summary: 'Payment and refunds',
        title: 'Payment Terms and Conditions',
        color: COLORS.SUCCESS,
        description: 'Terms governing payments and billing.',
        fields: [
            { name: '1. Payment Methods', value: 'We accept various payment methods as listed during checkout. All payments are processed securely.' },
            { name: '2. Currency', value: 'All prices are in USD unless otherwise specified. Exchange rates may apply.' },
            { name: '3. Sales Tax', value: 'Sales tax may be applied based on your location and applicable laws.' },
            { name: '4. Payment Security', value: 'All payments are processed through secure payment gateways. We never store payment details.' },
            { name: '5. Failed Payments', value: 'Failed payments may result in service interruption until payment is resolved.' },
            { name: '6. Recurring Payments', value: 'Subscription products will auto-renew unless cancelled before the renewal date.' },
            { name: '7. Payment Disputes', value: 'Unauthorized payment disputes may result in account suspension and service termination.' },
            { name: '8. Price Changes', value: 'We reserve the right to change prices with reasonable notice to affected users.' }
        ]
    },
    privacy: {
        label: 'Privacy Policy',
        summary: 'Data handling and privacy',
        title: 'Privacy Policy',
        color: COLORS.INFO,
        description: 'How we handle your data.',
        fields: [
            { name: '1. Data Collection', value: 'We collect only necessary data for service functionality: user IDs, server IDs, and command usage.' },
            { name: '2. Data Usage', value: 'Your data is used only for providing and improving services, and for moderation purposes.' },
            { name: '3. Data Sharing', value: 'We never sell your data to third parties. Data is only shared when required by law.' },
            { name: '4. Data Storage', value: 'Data is stored securely with industry-standard encryption and access controls.' },
            { name: '5. Data Retention', value: 'We retain data only as long as necessary for services or as required by law.' },
            { name: '6. Your Rights', value: 'You may request data deletion at any time, subject to legal and operational requirements.' },
            { name: '7. Cookies', value: 'We use essential cookies for functionality. No tracking cookies are used.' },
            { name: '8. Policy Updates', value: 'Policy changes will be announced in advance. Continued use constitutes acceptance.' }
        ]
    }
};

const SECTION_KEYS = Object.keys(SECTIONS);

function buildSectionEmbed(key) {
    const section = SECTIONS[key];
    return createEmbed({
        color: section.color,
        title: section.title,
        description: section.description,
        fields: section.fields,
        footer: `${section.label} • ${BRAND}`
    });
}

function buildSectionMenu(placeholder = 'Select a section to read') {
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('tos_advanced_menu')
            .setPlaceholder(placeholder)
            .addOptions(SECTION_KEYS.map(key => ({
                label: SECTIONS[key].label,
                description: SECTIONS[key].summary,
                value: `tos_${key}`
            })))
    );
}

function sectionList() {
    return SECTION_KEYS.map(key => `• **${SECTIONS[key].label}** - ${SECTIONS[key].summary}`).join('\n');
}

// Button panel posted by the tos command.
function createTosEmbed() {
    const embed = createEmbed({
        color: COLORS.PRIMARY,
        title: `${BRAND} Terms of Service`,
        description: 'By using our server and services, you acknowledge and agree to the terms below. Select a section to read it in full.',
        fields: [{ name: 'Sections', value: sectionList() }],
        footer: `Terms of Service • ${BRAND}`
    });

    const buttons = SECTION_KEYS.map((key, index) =>
        new ButtonBuilder()
            .setCustomId(`tos_${key}`)
            .setLabel(SECTIONS[key].label)
            .setStyle(index === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );

    const rows = [];
    for (let i = 0; i < buttons.length; i += 3) {
        rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 3)));
    }

    // `row` kept for older callers that expect a single row.
    return { embed, row: rows[0], rows };
}

// Select-menu panel posted by the tosadvanced command.
function createAdvancedTosEmbed() {
    const embed = createEmbed({
        color: COLORS.PRIMARY,
        title: `${BRAND} Complete Terms of Service`,
        description: 'Select a category from the menu below to view the detailed terms and conditions.',
        fields: [{ name: 'Categories', value: sectionList() }],
        footer: `Terms of Service • ${BRAND}`
    });
    return { embed, row: buildSectionMenu('Choose a terms category') };
}

function sectionKeyFrom(value) {
    const key = String(value || '').replace(/^tos_/, '');
    return SECTIONS[key] ? key : null;
}

// Section views are ephemeral and carry their own menu, so readers can move between
// sections without posting new messages. When the interaction comes from such an
// ephemeral view we update it in place; from a public panel we reply privately.
async function showSection(interaction, key) {
    const payload = { embeds: [buildSectionEmbed(key)], components: [buildSectionMenu('View another section')] };
    if (interaction.message?.flags?.has(MessageFlags.Ephemeral)) {
        return interaction.update(payload);
    }
    return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

async function handleAdvancedTosSelection(interaction) {
    const key = sectionKeyFrom(interaction.values?.[0]);
    if (!key) {
        return interaction.reply({ embeds: [errorEmbed('Unknown Section', 'That section no longer exists.')], flags: MessageFlags.Ephemeral });
    }
    return showSection(interaction, key);
}

module.exports = {
    name: 'tos',
    prefixes: ['tos_'],
    SECTIONS,
    createTosEmbed,
    createAdvancedTosEmbed,
    handleAdvancedTosSelection,

    async execute(interaction) {
        const id = interaction.customId;

        if (interaction.isStringSelectMenu() && id === 'tos_advanced_menu') {
            return handleAdvancedTosSelection(interaction);
        }

        if (!interaction.isButton()) return;

        // Legacy "Back" buttons from older ephemeral section views.
        if (id === 'tos_back' || id === 'tos_advanced_back') {
            const { embed, row } = createAdvancedTosEmbed();
            return interaction.update({ embeds: [embed], components: [row] });
        }

        const key = sectionKeyFrom(id);
        if (!key) {
            return interaction.reply({ embeds: [errorEmbed('Unknown Section', 'That section no longer exists.')], flags: MessageFlags.Ephemeral });
        }
        return showSection(interaction, key);
    }
};
