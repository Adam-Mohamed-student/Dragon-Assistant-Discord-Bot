// Persistent daily channel clearing. Never clones or deletes the channel itself.
const fs = require('fs');
const path = require('path');
const { ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MIN_INTERVAL = HOUR;
const MAX_INTERVAL = 90 * DAY;
const RETRY_DELAY = 5 * 60 * 1000;
const REQUIRED_PERMISSIONS = ['ViewChannel', 'ReadMessageHistory', 'ManageMessages', 'SendMessages'];
// Set the PURGE_EMOJI_* variables to use custom server emojis, e.g. <:name:id>.
const EMOJIS = {
    yes: { env: 'PURGE_EMOJI_YES', fallback: '✅' },
    loading: { env: 'PURGE_EMOJI_LOADING', fallback: '⏳' },
    timer1: { env: 'PURGE_EMOJI_TIMER', fallback: '⏱️' }
};

function emoji(guild, name) {
    const spec = EMOJIS[name];
    return process.env[spec.env] || spec.fallback;
}

function missingPermissions(channel) {
    const permissions = channel.permissionsFor(channel.guild.members.me);
    return REQUIRED_PERMISSIONS.filter(name => !permissions?.has(PermissionFlagsBits[name]));
}

function validateBannerUrl(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || value.length > 2048) throw new Error('The banner must be an HTTPS image URL under 2,048 characters, or `none`.');
    if (value.toLowerCase() === 'none') return null;
    let url;
    try { url = new URL(value); }
    catch { throw new Error('The banner must be a valid HTTPS image URL, or `none`.'); }
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
        throw new Error('The banner must be a valid HTTPS image URL, or `none`.');
    }
    return url.toString();
}

// "12h", "3d", "1w" -> milliseconds. Throws a user-facing error when invalid or out of range.
function parseInterval(value) {
    const match = /^(\d{1,4})\s*([hdw])$/i.exec(String(value ?? '').trim());
    const ms = match ? Number(match[1]) * { h: HOUR, d: DAY, w: WEEK }[match[2].toLowerCase()] : NaN;
    if (!(ms >= MIN_INTERVAL && ms <= MAX_INTERVAL)) {
        throw new Error('Use a number plus `h`, `d` or `w` between 1h and 90d, for example `12h`, `3d` or `1w`.');
    }
    return ms;
}

function formatInterval(ms) {
    const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    if (ms === DAY) return '24 hours';
    if (ms % WEEK === 0) return plural(ms / WEEK, 'week');
    if (ms % DAY === 0) return plural(ms / DAY, 'day');
    return plural(Math.round(ms / HOUR), 'hour');
}

// Channels saved before intervals existed have no intervalMs and keep their original 24h cadence.
function intervalOf(record) { return record.intervalMs ?? DAY; }

function noticePayload(guild, nextAt, bannerUrl = null, intervalMs = DAY) {
    const next = Math.floor(nextAt / 1000);
    const components = [];
    if (bannerUrl) {
        components.push({
            type: 12,
            items: [{ media: { url: bannerUrl }, description: 'Custom channel purge banner' }]
        });
    }
    components.push(
        { type: 10, content: `## ${emoji(guild, 'yes')} Channel Purged` },
        { type: 14, divider: true, spacing: 1 },
        { type: 10, content: '> *The channel has been purged successfully for safety reasons.*' },
        { type: 14, divider: true, spacing: 1 },
        { type: 10, content: `${emoji(guild, 'timer1')} **Purged:** Every ${formatInterval(intervalMs)}\n${emoji(guild, 'loading')} **Next Purge:** <t:${next}:R> (<t:${next}:t>)` },
        { type: 14, divider: true, spacing: 1 },
        { type: 10, content: '-# © DragonSky • Auto Purge' }
    );
    return {
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
        components: [{
            type: 17,
            accent_color: 0x1597EF,
            components
        }]
    };
}

// Injectable paths/clock keep offline tests separate from production data.
function createManager({
    file = path.join(__dirname, '../data/auto_purge.json'),
    now = Date.now
} = {}) {
    let records = {};
    if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed.version !== 1 || !parsed.channels || typeof parsed.channels !== 'object' || Array.isArray(parsed.channels)) {
            throw new Error('Invalid auto_purge.json; restore its backup before enabling auto purge.');
        }
        records = parsed.channels;
        for (const [id, record] of Object.entries(records)) {
            if (!/^\d+$/.test(id) || record.channelId !== id || !/^\d+$/.test(record.guildId) || !Number.isFinite(record.nextAt)
                || (record.intervalMs != null && !(record.intervalMs >= MIN_INTERVAL && record.intervalMs <= MAX_INTERVAL))) {
                throw new Error('Invalid auto purge schedule; refusing to clear any channels.');
            }
        }
    }
    let client;
    let timer;
    const running = new Set();

    function commit(next) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temporary = `${file}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify({ version: 1, channels: next }, null, 2));
        fs.renameSync(temporary, file);
        records = next;
    }
    function update(id, changes) {
        if (!records[id]) return;
        commit({ ...records, [id]: { ...records[id], ...changes } });
    }
    function get(id) { return records[id] ? { ...records[id] } : null; }
    function list(guildId) {
        return Object.values(records).filter(r => r.guildId === guildId).map(r => ({ ...r, running: running.has(r.channelId) }));
    }
    // intervalMs: omit to keep an existing channel's interval (new channels default to one week).
    // An existing channel is rescheduled to now + interval only when the interval actually changes.
    function configure(channel, actorId, bannerValue = null, intervalMs) {
        if (channel.type !== ChannelType.GuildText) throw new Error('Choose a normal server text channel.');
        const missing = missingPermissions(channel);
        if (missing.length) throw new Error(`Missing permissions in that channel: ${missing.join(', ')}.`);
        const bannerUrl = validateBannerUrl(bannerValue);
        if (records[channel.id]) {
            const current = records[channel.id];
            const record = { ...current, bannerUrl };
            if (intervalMs != null && intervalMs !== intervalOf(current)) {
                record.intervalMs = intervalMs;
                record.nextAt = now() + intervalMs;
            }
            if (record.bannerUrl !== current.bannerUrl || record.intervalMs !== current.intervalMs) commit({ ...records, [channel.id]: record });
            return { created: false, record: { ...record } };
        }
        if (running.has(channel.id)) throw new Error('The previous purge is still stopping. Try again in a moment.');
        const interval = intervalMs ?? WEEK;
        const record = { guildId: channel.guild.id, channelId: channel.id, configuredBy: actorId, configuredAt: now(), intervalMs: interval, nextAt: now() + interval, bannerUrl };
        commit({ ...records, [channel.id]: record });
        return { created: true, record: { ...record } };
    }
    // Change one configured channel's interval; the next purge becomes now + interval.
    function reschedule(channelId, guildId, intervalMs) {
        if (records[channelId]?.guildId !== guildId) return null;
        update(channelId, { intervalMs, nextAt: now() + intervalMs });
        return get(channelId);
    }
    function remove(channelId, guildId) {
        if (records[channelId]?.guildId !== guildId) return false;
        const next = { ...records };
        delete next[channelId];
        commit(next);
        return true;
    }
    async function deleteOne(channel, id) {
        try { await channel.messages.delete(id); }
        catch (error) { if (Number(error.code) !== 10008) throw error; } // Already removed.
    }

    async function run(channelId) {
        const initial = records[channelId];
        if (!initial || !client || running.has(channelId) || initial.nextAt > now() || (initial.retryAt || 0) > now()) return;
        running.add(channelId);
        try {
            const guild = client.guilds.cache.get(initial.guildId);
            if (!guild) return; // The bot may temporarily be unavailable in this guild.
            let channel;
            try { channel = await guild.channels.fetch(channelId); }
            catch (error) {
                if (Number(error.code) === 10003) { remove(channelId, guild.id); return; }
                throw error;
            }
            if (!records[channelId]) return;
            if (!channel) { remove(channelId, guild.id); return; }
            if (channel.type !== ChannelType.GuildText || channel.guild.id !== initial.guildId) throw new Error('Scheduled channel is no longer a normal text channel.');
            const missing = missingPermissions(channel);
            if (missing.length) throw new Error(`Missing permissions: ${missing.join(', ')}`);
            if (!records[channelId].before) {
                // Freeze the boundary: messages arriving during a purge are left for tomorrow.
                const before = ((BigInt(now()) - 1420070400000n) << 22n).toString();
                update(channelId, { before, startedAt: now(), deleted: 0, lastError: null, retryAt: null });
            }
            while (records[channelId]) {
                const batch = await channel.messages.fetch({ limit: 100, before: records[channelId].before, cache: false });
                if (!records[channelId]) return;
                if (!batch.size) break;
                const messages = [...batch.values()];
                const oldestId = messages.reduce((min, m) => BigInt(m.id) < BigInt(min) ? m.id : min, messages[0].id);
                // Leave a safety margin around Discord's two-week bulk deletion boundary.
                const recent = messages.filter(m => m.createdTimestamp > now() - 14 * DAY + 5 * 60 * 1000);
                const old = messages.filter(m => !recent.includes(m));
                if (recent.length > 1) {
                    try { await channel.bulkDelete(recent.map(m => m.id)); }
                    catch (error) {
                        if (Number(error.code) !== 50034) throw error;
                        for (const message of recent) {
                            if (!records[channelId]) return;
                            await deleteOne(channel, message.id);
                        }
                    }
                } else if (recent.length) await deleteOne(channel, recent[0].id);
                for (const message of old) {
                    if (!records[channelId]) return;
                    await deleteOne(channel, message.id);
                }
                if (!records[channelId]) return;
                update(channelId, { before: oldestId, deleted: (records[channelId].deleted || 0) + messages.length });
            }
            if (!records[channelId]) return;
            // Save the next run BEFORE sending the notice. A failed notice cannot restart deletion.
            const finishedAt = now();
            update(channelId, { lastPurgedAt: finishedAt, nextAt: finishedAt + intervalOf(records[channelId]), before: null, startedAt: null, lastError: null, retryAt: null });
            try {
                await channel.send(noticePayload(guild, records[channelId].nextAt, records[channelId].bannerUrl || null, intervalOf(records[channelId])));
            } catch (error) {
                update(channelId, { lastError: `Purge completed, but the notice failed: ${error.message}` });
                console.error(`[auto-purge] Notice failed for ${channelId}: ${error.message}`);
            }
        } catch (error) {
            console.error(`[auto-purge] Channel ${channelId}: ${error.message}`);
            try { update(channelId, { lastError: error.message, retryAt: now() + RETRY_DELAY }); }
            catch (saveError) { console.error(`[auto-purge] Could not save retry: ${saveError.message}`); }
        } finally { running.delete(channelId); }
    }
    async function sweep() { await Promise.all(Object.keys(records).map(run)); }
    function init(readyClient) {
        client = readyClient;
        if (timer) return;
        void sweep().catch(error => console.error('[auto-purge]', error.message));
        timer = setInterval(() => void sweep().catch(error => console.error('[auto-purge]', error.message)), 30000);
        timer.unref();
    }
    function stop() { clearInterval(timer); timer = null; }
    return { init, stop, configure, reschedule, remove, get, list, sweep };
}

module.exports = {
    ...createManager(), createManager, missingPermissions, noticePayload, validateBannerUrl, emoji,
    parseInterval, formatInterval, intervalOf, DAY, WEEK
};
