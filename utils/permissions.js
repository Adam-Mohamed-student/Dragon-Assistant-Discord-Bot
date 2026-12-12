// utils/permissions.js
// Single source of truth for permission checks.
// Levels (lowest to highest): everyone < mod < staff < admin < owner
const { PermissionsBitField } = require('discord.js');
const { getServerConfig } = require('./serverConfig');

const LEVELS = ['everyone', 'mod', 'staff', 'admin', 'owner'];

const LEVEL_LABELS = {
    everyone: 'Everyone',
    mod: 'Moderator',
    staff: 'Staff',
    admin: 'Administrator',
    owner: 'Server Owner'
};

function hasConfiguredRole(member, key) {
    const config = getServerConfig(member.guild.id);
    const roles = config[key] || [];
    return roles.length > 0 && member.roles.cache.some(role => roles.includes(role.id));
}

function hasPermission(member, level) {
    if (!member || !member.guild) return false;
    if (level === 'everyone') return true;

    const isOwner = member.guild.ownerId === member.id;
    if (level === 'owner') return isOwner;
    if (isOwner) return true;
    if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;

    switch (level) {
        case 'admin':
            return hasConfiguredRole(member, 'adminRoles');
        case 'staff':
            return hasConfiguredRole(member, 'staffRoles') || hasPermission(member, 'admin');
        case 'mod':
            return hasConfiguredRole(member, 'modRoles') || hasPermission(member, 'staff');
        default:
            return false;
    }
}

function isOwner(member) { return hasPermission(member, 'owner'); }
function isAdmin(member) { return hasPermission(member, 'admin'); }
function isStaff(member) { return hasPermission(member, 'staff'); }
function isMod(member) { return hasPermission(member, 'mod'); }

// Moderation commands: configured mod roles or Discord's own moderation permissions.
function canModerate(member) {
    if (!member) return false;
    return member.permissions.has(PermissionsBitField.Flags.ModerateMembers) ||
           member.permissions.has(PermissionsBitField.Flags.KickMembers) ||
           member.permissions.has(PermissionsBitField.Flags.BanMembers) ||
           isMod(member);
}

// Used by the command handlers to enforce a command's `permission` field.
function meetsLevel(member, level = 'everyone') {
    if (level === 'everyone') return true;
    if (level === 'mod') return canModerate(member);
    return hasPermission(member, level);
}

/**
 * Role hierarchy check for moderation actions.
 * Returns null when allowed, otherwise a human-readable reason.
 */
function checkHierarchy(executor, target) {
    const guild = executor.guild;
    if (target.id === executor.id) return 'You cannot perform this action on yourself.';
    if (target.id === guild.ownerId) return 'You cannot perform this action on the server owner.';
    if (target.id === guild.members.me.id) return 'I cannot perform this action on myself.';
    if (executor.id !== guild.ownerId &&
        target.roles.highest.position >= executor.roles.highest.position) {
        return 'That member has an equal or higher role than you.';
    }
    if (target.roles.highest.position >= guild.members.me.roles.highest.position) {
        return 'That member has an equal or higher role than me. Move my role above theirs and try again.';
    }
    return null;
}

module.exports = {
    LEVELS,
    LEVEL_LABELS,
    hasPermission,
    isOwner,
    isAdmin,
    isStaff,
    isMod,
    hasStaffRole: isStaff, // legacy alias
    canModerate,
    meetsLevel,
    checkHierarchy
};
