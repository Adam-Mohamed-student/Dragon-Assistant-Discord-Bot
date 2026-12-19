// interactions/help.js
// Builds the help menus and handles the category select menu.
// customId format: help_category:<invokerId>
const { ActionRowBuilder, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const { createEmbed, errorEmbed, COLORS } = require('../utils/embedBuilder');
const { meetsLevel, LEVEL_LABELS } = require('../utils/permissions');
const { getPrefix } = require('../utils/serverConfig');

const CATEGORY_LABELS = {
    admin: 'Administration',
    communication: 'Communication',
    crypto: 'Crypto',
    fun: 'Fun',
    giveaway: 'Giveaways',
    info: 'Information',
    moderation: 'Moderation',
    payments: 'Payments',
    receipts: 'Receipts',
    reminder: 'Reminders',
    slots: 'Slots',
    tickets: 'Tickets',
    utility: 'Utility'
};

function categoryLabel(category) {
    return CATEGORY_LABELS[category] || category.charAt(0).toUpperCase() + category.slice(1);
}

// Unique, visible commands the member is allowed to run, grouped by category.
function getCategories(client, member) {
    const categories = new Map();
    const seen = new Set();

    for (const command of client.commands.values()) {
        if (seen.has(command.name) || command.hidden) continue;
        seen.add(command.name);
        if (member && !meetsLevel(member, command.permission)) continue;

        if (!categories.has(command.category)) categories.set(command.category, []);
        categories.get(command.category).push(command);
    }

    for (const list of categories.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return new Map([...categories.entries()].sort((a, b) => categoryLabel(a[0]).localeCompare(categoryLabel(b[0]))));
}

function buildMenu(categories, invokerId, selected) {
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(`help_category:${invokerId}`)
            .setPlaceholder('Browse a category')
            .addOptions([...categories.entries()].slice(0, 25).map(([category, list]) => ({
                label: categoryLabel(category),
                description: `${list.length} command${list.length === 1 ? '' : 's'}`,
                value: category,
                default: category === selected
            })))
    );
}

function buildOverview(client, member, prefix) {
    const categories = getCategories(client, member);
    const total = [...categories.values()].reduce((sum, list) => sum + list.length, 0);

    const fields = [...categories.entries()].map(([category, list]) => ({
        name: `${categoryLabel(category)} (${list.length})`,
        value: list.map(c => `\`${c.name}\``).join(' ')
    }));

    const slashNames = [...client.slashCommands.keys()].sort().map(name => `\`/${name}\``);
    for (let start = 0; start < slashNames.length; start += 24) {
        fields.push({
            name: start === 0 ? `Slash Commands (${slashNames.length})` : 'Slash Commands (continued)',
            value: slashNames.slice(start, start + 24).join(' ')
        });
    }

    const embed = createEmbed({
        color: COLORS.PRIMARY,
        author: { name: `${client.user.username} Help`, iconURL: client.user.displayAvatarURL() },
        description: [
            `The prefix in this server is \`${prefix}\`.`,
            `Use \`${prefix}help <command>\` for details on a command, or pick a category below.`
        ].join('\n'),
        fields,
        footer: `${total} command${total === 1 ? '' : 's'} available to you`
    });

    const components = categories.size ? [buildMenu(categories, member?.id, null)] : [];
    return { embeds: [embed], components };
}

function buildCategoryView(client, member, prefix, category) {
    const categories = getCategories(client, member);
    const list = categories.get(category);
    if (!list) return null;

    const lines = list.map(c => `\`${prefix}${c.name}${c.usage ? ` ${c.usage}` : ''}\`\n${c.description || 'No description provided.'}`);

    const embed = createEmbed({
        color: COLORS.PRIMARY,
        title: `${categoryLabel(category)} Commands`,
        description: lines.join('\n\n'),
        footer: `Use ${prefix}help <command> for usage examples`
    });

    return { embeds: [embed], components: [buildMenu(categories, member?.id, category)] };
}

function findCategory(client, query) {
    const q = query.toLowerCase();
    for (const command of client.commands.values()) {
        if (command.category.toLowerCase() === q || categoryLabel(command.category).toLowerCase() === q) return command.category;
    }
    return null;
}

function buildCommandDetail(command, prefix) {
    const examples = (command.examples || []).map(e => `\`${prefix}${command.name}${e ? ` ${e}` : ''}\``);
    const cooldown = command.cooldown ?? 3;

    return createEmbed({
        color: COLORS.PRIMARY,
        title: `Command: ${prefix}${command.name}`,
        description: command.description || 'No description provided.',
        fields: [
            { name: 'Usage', value: `\`${prefix}${command.name}${command.usage ? ` ${command.usage}` : ''}\`` },
            { name: 'Examples', value: examples.join('\n') },
            { name: 'Aliases', value: command.aliases?.length ? command.aliases.map(a => `\`${a}\``).join(', ') : 'None', inline: true },
            { name: 'Category', value: categoryLabel(command.category), inline: true },
            { name: 'Permission', value: LEVEL_LABELS[command.permission] || command.permission || 'Everyone', inline: true },
            { name: 'Cooldown', value: cooldown ? `${cooldown} second${cooldown === 1 ? '' : 's'}` : 'None', inline: true }
        ],
        footer: '<> required, [] optional'
    });
}

module.exports = {
    name: 'help',
    prefixes: ['help_category'],
    getCategories,
    categoryLabel,
    findCategory,
    buildOverview,
    buildCategoryView,
    buildCommandDetail,

    async execute(interaction, client) {
        if (!interaction.isStringSelectMenu()) return;

        const invokerId = interaction.customId.split(':')[1];
        const prefix = getPrefix(interaction.guildId);
        const view = buildCategoryView(client, interaction.member, prefix, interaction.values[0]);

        if (!view) {
            return interaction.reply({ embeds: [errorEmbed('Category Unavailable', 'You do not have access to any commands in that category.')], flags: MessageFlags.Ephemeral });
        }

        // Only the person who ran the command can flip the shared menu; others get a private copy.
        if (invokerId && invokerId !== interaction.user.id) {
            return interaction.reply({ embeds: view.embeds, flags: MessageFlags.Ephemeral });
        }

        return interaction.update(view);
    }
};
