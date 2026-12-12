// utils/cooldowns.js
const { Collection } = require('discord.js');

/**
 * Returns 0 if the user may run the command now (and starts the cooldown),
 * otherwise the remaining cooldown in milliseconds.
 */
function checkCooldown(client, key, userId, seconds) {
    if (!seconds || seconds <= 0) return 0;
    if (!client.cooldowns.has(key)) client.cooldowns.set(key, new Collection());

    const timestamps = client.cooldowns.get(key);
    const now = Date.now();
    const expiresAt = timestamps.get(userId);

    if (expiresAt && now < expiresAt) return expiresAt - now;

    timestamps.set(userId, now + seconds * 1000);
    setTimeout(() => timestamps.delete(userId), seconds * 1000).unref?.();
    return 0;
}

module.exports = { checkCooldown };
