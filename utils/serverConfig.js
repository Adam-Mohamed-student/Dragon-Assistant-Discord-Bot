// utils/serverConfig.js
// Per-server settings stored in data/server_configs.json.
// CONFIG_SCHEMA is the single list of every setting; the setup command is generated from it.
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '../data/server_configs.json');

/**
 * type: channel | category | role | role-list | text | boolean | number
 * aliases: alternative names accepted by the setup command (includes the old subcommand names)
 */
const CONFIG_SCHEMA = [
    // General
    { key: 'prefix', type: 'text', group: 'General', label: 'Prefix', default: '.', maxLength: 5, aliases: [],
        description: 'Prefix used for text commands (1-5 characters, no spaces).' },
    { key: 'logChannel', type: 'channel', group: 'General', label: 'Log Channel', default: null, aliases: ['log', 'logs'],
        description: 'Channel that receives moderation and audit logs.' },
    { key: 'reviewChannel', type: 'channel', group: 'General', label: 'Review Channel', default: null, aliases: ['review', 'reviews'],
        description: 'Channel where customer reviews are posted.' },

    // Roles
    { key: 'adminRoles', type: 'role-list', group: 'Roles', label: 'Admin Roles', default: [], aliases: ['admin', 'admins'],
        description: 'Roles with full bot administration access.' },
    { key: 'staffRoles', type: 'role-list', group: 'Roles', label: 'Staff Roles', default: [], aliases: ['staff'],
        description: 'Roles with access to staff commands.' },
    { key: 'modRoles', type: 'role-list', group: 'Roles', label: 'Moderator Roles', default: [], aliases: ['mod', 'mods'],
        description: 'Roles with access to moderation commands.' },

    // Welcome and leave
    { key: 'welcomeChannel', type: 'channel', group: 'Welcome & Leave', label: 'Welcome Channel', default: null, aliases: ['welcome'],
        description: 'Channel where new members are welcomed.' },
    { key: 'leaveChannel', type: 'channel', group: 'Welcome & Leave', label: 'Leave Channel', default: null, aliases: ['leave'],
        description: 'Channel where departures are announced. Falls back to the welcome channel.' },
    { key: 'welcomeMessage', type: 'text', group: 'Welcome & Leave', label: 'Welcome Message', default: null, maxLength: 1500, placeholders: true, aliases: ['welcomemsg'],
        description: 'Custom welcome text. Supports placeholders.' },
    { key: 'leaveMessage', type: 'text', group: 'Welcome & Leave', label: 'Leave Message', default: null, maxLength: 1500, placeholders: true, aliases: ['leavemsg'],
        description: 'Custom leave text. Supports placeholders.' },
    { key: 'welcomeDm', type: 'boolean', group: 'Welcome & Leave', label: 'Welcome DM', default: false, aliases: ['welcomedm', 'dm'],
        description: 'Send new members a direct message when they join.' },
    { key: 'welcomeDmMessage', type: 'text', group: 'Welcome & Leave', label: 'Welcome DM Message', default: null, maxLength: 1500, placeholders: true, aliases: ['welcomedmmsg', 'dmmsg'],
        description: 'Custom direct message text. Supports placeholders.' },
    { key: 'autoRole', type: 'role', group: 'Welcome & Leave', label: 'Auto Role', default: null, aliases: ['autorole', 'joinrole'],
        description: 'Role given automatically to new (non-bot) members.' },
    { key: 'inviteTracking', type: 'boolean', group: 'Welcome & Leave', label: 'Invite Tracking', default: true, aliases: ['invites', 'invitetracking'],
        description: 'Show who invited new members (requires the Manage Server permission).' },

    // Tickets
    { key: 'ticketCategory', type: 'category', group: 'Tickets', label: 'Support Ticket Category', default: null, aliases: ['tickets', 'ticketcategory', 'supportcategory'],
        description: 'Category where support panel tickets are created (also used for buy tickets if no buy category is set).' },
    { key: 'buyTicketCategory', type: 'category', group: 'Tickets', label: 'Buy Ticket Category', default: null, aliases: ['buycategory', 'buytickets'],
        description: 'Category where buy panel tickets are created.' },
    { key: 'ticketLogChannel', type: 'channel', group: 'Tickets', label: 'Support Transcript Channel', default: null, aliases: ['ticketlog', 'ticketlogs', 'transcripts'],
        description: 'Channel for explicitly saved support ticket transcripts only.' },
    { key: 'buyTicketLogChannel', type: 'channel', group: 'Tickets', label: 'Buy Transcript Channel', default: null, aliases: ['buylog', 'buytranscripts'],
        description: 'Channel for explicitly saved buy ticket transcripts only.' },
    { key: 'ticketSupportRoles', type: 'role-list', group: 'Tickets', label: 'Support Roles', default: [], aliases: ['support', 'supportroles'],
        description: 'Roles that can see and manage tickets (staff roles are always included).' },
    { key: 'ticketStaffRoles', type: 'role-list', group: 'Tickets', label: 'Ticket Staff Roles', default: [], aliases: ['ticketstaff', 'ticketstaffroles'],
        description: 'Additional roles that can see and manage tickets.' },

    // Slots
    { key: 'slotCategory', type: 'category', group: 'Slots', label: 'Slot Category', default: null, aliases: ['slots', 'slotcategory'],
        description: 'Category where slot channels are created.' },
    { key: 'slotLogChannel', type: 'channel', group: 'Slots', label: 'Slot Log Channel', default: null, aliases: ['slotlog', 'slotlogs'],
        description: 'Where staff receive slot expiry notices. Falls back to the log channel.' },
    { key: 'slotDefaultPings', type: 'number', group: 'Slots', label: 'Default Daily Pings', default: 1, min: 0, max: 10, aliases: ['slotpings', 'pings'],
        description: 'How many @everyone/@here pings a new slot gets per 24 hours.' }
];

const SCHEMA_BY_KEY = new Map(CONFIG_SCHEMA.map(entry => [entry.key, entry]));

// Kept as a stable object reference: other modules import it directly.
const serverConfigs = {};

function cloneDefault(value) {
    return Array.isArray(value) ? [...value] : value;
}

function loadConfigs() {
    try {
        let loaded = {};
        if (fs.existsSync(CONFIG_FILE)) {
            const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
            loaded = raw.trim() ? JSON.parse(raw) : {};
        }
        for (const key of Object.keys(serverConfigs)) delete serverConfigs[key];
        Object.assign(serverConfigs, loaded);
        console.log(`[config] Loaded settings for ${Object.keys(serverConfigs).length} servers.`);
    } catch (error) {
        console.error('[config] Failed to load server settings:', error.message);
    }
    return serverConfigs;
}

function saveConfigs() {
    try {
        fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
        const tmp = `${CONFIG_FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(serverConfigs, null, 2));
        fs.renameSync(tmp, CONFIG_FILE);
        return true;
    } catch (error) {
        console.error('[config] Failed to save server settings:', error.message);
        return false;
    }
}

// Returns the guild's settings, filling in any missing keys with defaults (saved values are never overwritten).
function getServerConfig(guildId) {
    let changed = false;
    if (!serverConfigs[guildId]) {
        serverConfigs[guildId] = {};
        changed = true;
    }
    const config = serverConfigs[guildId];
    for (const entry of CONFIG_SCHEMA) {
        if (!(entry.key in config)) {
            config[entry.key] = cloneDefault(entry.default);
            changed = true;
        }
    }
    if (changed) saveConfigs();
    return config;
}

function setServerConfig(guildId, key, value) {
    const config = getServerConfig(guildId);
    const existed = Object.hasOwn(config, key);
    const previous = config[key];
    config[key] = value;
    if (saveConfigs()) return true;
    if (existed) config[key] = previous;
    else delete config[key];
    return false;
}

function setServerConfigs(guildId, values) {
    const keys = Object.keys(values || {});
    if (keys.some(key => !SCHEMA_BY_KEY.has(key))) return false;

    const config = getServerConfig(guildId);
    const previous = Object.fromEntries(keys.map(key => [key, config[key]]));
    for (const key of keys) config[key] = values[key];
    if (saveConfigs()) return true;
    Object.assign(config, previous);
    return false;
}

function resetServerConfig(guildId, key) {
    const entry = SCHEMA_BY_KEY.get(key);
    setServerConfig(guildId, key, entry ? cloneDefault(entry.default) : null);
}

// Find a schema entry by key or alias (case-insensitive).
function findSetting(name) {
    if (!name) return null;
    const query = String(name).toLowerCase();
    return CONFIG_SCHEMA.find(entry =>
        entry.key.toLowerCase() === query || entry.aliases?.includes(query)
    ) || null;
}

function addRole(guildId, roleType, roleId) {
    const config = getServerConfig(guildId);
    if (!Array.isArray(config[roleType])) config[roleType] = [];
    if (config[roleType].includes(roleId)) return false;
    config[roleType].push(roleId);
    saveConfigs();
    return true;
}

function removeRole(guildId, roleType, roleId) {
    const config = getServerConfig(guildId);
    if (!Array.isArray(config[roleType]) || !config[roleType].includes(roleId)) return false;
    config[roleType] = config[roleType].filter(id => id !== roleId);
    saveConfigs();
    return true;
}

function getPrefix(guildId) {
    return getServerConfig(guildId).prefix || '.';
}

function getLogChannel(guildId) {
    return getServerConfig(guildId).logChannel || null;
}

function getWelcomeChannel(guildId) {
    return getServerConfig(guildId).welcomeChannel || null;
}

function getLeaveChannel(guildId) {
    const config = getServerConfig(guildId);
    return config.leaveChannel || config.welcomeChannel || null;
}

function setWelcomeChannel(guildId, channelId) { setServerConfig(guildId, 'welcomeChannel', channelId); }
function setLeaveChannel(guildId, channelId) { setServerConfig(guildId, 'leaveChannel', channelId); }
function setWelcomeMessage(guildId, message) { setServerConfig(guildId, 'welcomeMessage', message); }
function setLeaveMessage(guildId, message) { setServerConfig(guildId, 'leaveMessage', message); }

loadConfigs();

module.exports = {
    CONFIG_SCHEMA,
    loadConfigs,
    saveConfigs,
    getServerConfig,
    setServerConfig,
    setServerConfigs,
    resetServerConfig,
    findSetting,
    addRole,
    removeRole,
    getPrefix,
    getLogChannel,
    getWelcomeChannel,
    getLeaveChannel,
    setWelcomeChannel,
    setLeaveChannel,
    setWelcomeMessage,
    setLeaveMessage,
    serverConfigs
};
