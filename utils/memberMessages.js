// utils/memberMessages.js
// Builds the welcome / leave / welcome-DM messages so the events and `setup test` share one implementation.
const { createEmbed, COLORS } = require('./embedBuilder');
const { discordTimestamp, formatDuration } = require('./timeFormatter');

const PLACEHOLDERS = {
    '{user}': 'Mentions the member',
    '{username}': 'Username',
    '{usertag}': 'Username with tag',
    '{server}': 'Server name',
    '{membercount}': 'Current member count',
    '{inviter}': 'Who invited the member (welcome only)',
    '{invitecode}': 'Invite code used (welcome only)',
    '{created}': 'When the account was created (relative)'
};

const DEFAULTS = {
    welcome: 'Welcome to **{server}**, {user}. We are glad to have you here.',
    leave: '**{usertag}** has left the server.',
    dm: 'Welcome to **{server}**, {username}.\n\nPlease take a moment to read the rules. If you need any help, open a support ticket and our team will assist you.'
};

const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;

function placeholderHelp() {
    return Object.entries(PLACEHOLDERS).map(([key, desc]) => `\`${key}\` ${desc}`).join('\n');
}

function applyPlaceholders(text, member, invite = {}) {
    const user = member.user;
    return String(text)
        .replace(/{user}/g, `<@${member.id}>`)
        .replace(/{username}/g, user.username)
        .replace(/{usertag}/g, user.tag)
        .replace(/{server}/g, member.guild.name)
        .replace(/{membercount}/g, member.guild.memberCount.toLocaleString())
        .replace(/{inviter}/g, invite.inviter ? invite.inviter.tag : 'Unknown')
        .replace(/{invitecode}/g, invite.code || 'Unknown')
        .replace(/{created}/g, discordTimestamp(user.createdTimestamp, 'R'));
}

/** invite: { code, inviter (User|null) } or null when tracking is off/unknown */
function buildWelcome(member, config, invite = null) {
    const user = member.user;
    const fields = [
        { name: 'Account Created', value: discordTimestamp(user.createdTimestamp, 'R'), inline: true },
        { name: 'Member Count', value: `#${member.guild.memberCount.toLocaleString()}`, inline: true }
    ];
    if (config.inviteTracking) {
        fields.push({
            name: 'Invited By',
            value: invite?.inviter ? `${invite.inviter} (\`${invite.code}\`)` : 'Unknown',
            inline: true
        });
    }
    if (Date.now() - user.createdTimestamp < NEW_ACCOUNT_MS) {
        fields.push({ name: 'Notice', value: 'This account was created less than 7 days ago.' });
    }

    const embed = createEmbed({
        color: COLORS.PRIMARY,
        author: { name: member.guild.name, iconURL: member.guild.iconURL() || undefined },
        title: 'Welcome',
        description: applyPlaceholders(config.welcomeMessage || DEFAULTS.welcome, member, invite || {}),
        thumbnail: user.displayAvatarURL({ size: 256 }),
        fields,
        footer: `User ID: ${member.id}`
    });

    return { content: `${member}`, embeds: [embed], allowedMentions: { users: [member.id] } };
}

function buildLeave(member, config) {
    const user = member.user;
    const fields = [];
    if (member.joinedTimestamp) {
        fields.push({ name: 'Joined', value: discordTimestamp(member.joinedTimestamp, 'R'), inline: true });
        fields.push({ name: 'Time in Server', value: formatDuration(Date.now() - member.joinedTimestamp), inline: true });
    }
    fields.push({ name: 'Member Count', value: member.guild.memberCount.toLocaleString(), inline: true });

    const embed = createEmbed({
        color: COLORS.NEUTRAL,
        author: { name: member.guild.name, iconURL: member.guild.iconURL() || undefined },
        title: 'Member Left',
        description: applyPlaceholders(config.leaveMessage || DEFAULTS.leave, member),
        thumbnail: user.displayAvatarURL({ size: 256 }),
        fields,
        footer: `User ID: ${member.id}`
    });

    return { embeds: [embed], allowedMentions: { parse: [] } };
}

function buildWelcomeDm(member, config, invite = null) {
    const embed = createEmbed({
        color: COLORS.PRIMARY,
        author: { name: member.guild.name, iconURL: member.guild.iconURL() || undefined },
        title: `Welcome to ${member.guild.name}`,
        description: applyPlaceholders(config.welcomeDmMessage || DEFAULTS.dm, member, invite || {}),
        thumbnail: member.guild.iconURL({ size: 256 }) || undefined
    });
    return { embeds: [embed] };
}

module.exports = {
    PLACEHOLDERS,
    DEFAULTS,
    placeholderHelp,
    applyPlaceholders,
    buildWelcome,
    buildLeave,
    buildWelcomeDm
};
