const fs = require('fs');
const path = require('path');
const { ChannelType } = require('discord.js');
const { CONFIG_SCHEMA, getServerConfig, setServerConfigs } = require('./serverConfig');
const { syncSupportRoles } = require('./ticketManager');

const STATE_FILE = path.join(__dirname, '../data/dashboard_sync.json');
const SYNC_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const TICKET_ROLE_KEYS = ['ticketSupportRoles', 'ticketStaffRoles', 'staffRoles'];

function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function readVersions() {
    try {
        if (!fs.existsSync(STATE_FILE)) return {};
        const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('expected a JSON object');
        }
        return parsed;
    } catch (error) {
        console.error('[dashboard-sync] Could not read sync state:', error.message);
        return {};
    }
}

function saveVersions(versions) {
    try {
        fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
        const temporaryFile = `${STATE_FILE}.tmp`;
        fs.writeFileSync(temporaryFile, JSON.stringify(versions, null, 2));
        fs.renameSync(temporaryFile, STATE_FILE);
        return true;
    } catch (error) {
        console.error('[dashboard-sync] Could not save sync state:', error.message);
        return false;
    }
}

function guildSnapshot(guild, versions) {
    const config = getServerConfig(guild.id);
    const roles = guild.roles.cache
        .filter(role => role.id !== guild.id)
        .map(role => ({ id: role.id, name: role.name }))
        .slice(0, 250);
    const channels = guild.channels.cache
        .filter(channel => channel.type === ChannelType.GuildCategory || channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
        .map(channel => ({
            id: channel.id,
            name: channel.name,
            type: channel.type === ChannelType.GuildCategory ? 'category' : 'text'
        }))
        .slice(0, 500);

    return {
        id: guild.id,
        name: guild.name,
        roles,
        channels,
        settings: Object.fromEntries(CONFIG_SCHEMA.map(({ key }) => [key, config[key]])),
        knownUpdatedAt: Number.isSafeInteger(versions[guild.id]?.updatedAt) ? versions[guild.id].updatedAt : null
    };
}

async function applySettings(client, item, versions) {
    const guild = client.guilds.cache.get(item.guildId);
    if (!guild || !item.settings || typeof item.settings !== 'object') {
        console.error(`[dashboard-sync] Ignoring invalid settings response for server ${item.guildId}.`);
        return false;
    }

    const current = getServerConfig(guild.id);
    const previousTicketRoles = [...new Set(TICKET_ROLE_KEYS.flatMap(key => current[key] || []))];
    const roleSettingsChanged = TICKET_ROLE_KEYS.some(key =>
        stableJson(current[key] || []) !== stableJson(item.settings[key] || [])
    );
    const values = Object.fromEntries(CONFIG_SCHEMA.map(({ key }) => [key, item.settings[key]]));

    if (Object.values(values).some(value => value === undefined)) {
        console.error(`[dashboard-sync] Ignoring incomplete settings response for server ${guild.id}.`);
        return false;
    }
    if (stableJson(current) !== stableJson(values) && !setServerConfigs(guild.id, values)) {
        console.error(`[dashboard-sync] Could not save dashboard settings for server ${guild.id}.`);
        return false;
    }

    if (roleSettingsChanged) {
        try {
            const result = await syncSupportRoles(guild, previousTicketRoles);
            if (result?.failed?.length) {
                console.error(`[dashboard-sync] Updated ticket roles for server ${guild.id}, but ${result.failed.length} ticket permission change(s) failed.`);
            }
        } catch (error) {
            console.error(`[dashboard-sync] Could not sync ticket staff roles for server ${guild.id}:`, error.message);
        }
    }

    versions[guild.id] = { updatedAt: item.updatedAt, settings: values };
    return true;
}

async function syncOnce(client, endpoint, secret, versions) {
    const guilds = [...client.guilds.cache.values()].map(guild => guildSnapshot(guild, versions));
    let response;
    try {
        response = await fetch(`${endpoint.replace(/\/+$/, '')}/api/bot/sync`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${secret}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ guilds }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (error) {
        throw new Error(`Could not reach dashboard Worker: ${error.message}`);
    }
    if (!response.ok) {
        const message = await response.text().catch(() => '');
        throw new Error(`Dashboard Worker returned HTTP ${response.status}${message ? `: ${message.slice(0, 200)}` : ''}`);
    }

    let result;
    try {
        result = await response.json();
    } catch {
        throw new Error('Dashboard Worker returned invalid JSON.');
    }
    if (!Array.isArray(result.settings)) throw new Error('Dashboard Worker response did not contain settings.');

    for (const item of result.settings) {
        if (!await applySettings(client, item, versions)) continue;
    }
    saveVersions(versions);
}

function start(client) {
    const endpoint = process.env.DASHBOARD_WORKER_URL;
    const secret = process.env.DASHBOARD_BOT_SECRET;
    if (!endpoint && !secret) {
        console.log('[dashboard-sync] Disabled. Set DASHBOARD_WORKER_URL and DASHBOARD_BOT_SECRET to connect a Cloudflare dashboard.');
        return;
    }
    if (!endpoint || !secret) {
        console.error('[dashboard-sync] Not started: set both DASHBOARD_WORKER_URL and DASHBOARD_BOT_SECRET.');
        return;
    }
    let parsedEndpoint;
    try {
        parsedEndpoint = new URL(endpoint);
    } catch {
        console.error('[dashboard-sync] Not started: DASHBOARD_WORKER_URL must be a valid HTTPS URL.');
        return;
    }
    if (parsedEndpoint.protocol !== 'https:' && parsedEndpoint.hostname !== 'localhost') {
        console.error('[dashboard-sync] Not started: DASHBOARD_WORKER_URL must use HTTPS.');
        return;
    }

    const versions = readVersions();
    let busy = false;
    const run = async () => {
        if (busy) return;
        busy = true;
        try {
            await syncOnce(client, parsedEndpoint.origin, secret, versions);
        } catch (error) {
            console.error('[dashboard-sync] Sync failed:', error.message);
        } finally {
            busy = false;
        }
    };
    void run();
    setInterval(run, SYNC_INTERVAL_MS).unref();
    console.log(`[dashboard-sync] Connected to ${parsedEndpoint.origin}; syncing every ${SYNC_INTERVAL_MS / 1000}s.`);
}

module.exports = { start, syncOnce, stableJson };
