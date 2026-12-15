const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const projectRequire = createRequire(path.join(__dirname, '..', 'index.js'));
const { CONFIG_SCHEMA: botSchema } = projectRequire('./utils/serverConfig');
const workerModule = import('../cloudflare/src/index.mjs');

const guildId = '300000000000000000';
const categoryId = '300000000000000001';
const channelId = '300000000000000002';
const roleId = '300000000000000003';
const anotherRoleId = '300000000000000004';
const guild = {
  id: guildId,
  roles: [{ id: roleId }, { id: anotherRoleId }],
  channels: [
    { id: categoryId, type: 'category' },
    { id: channelId, type: 'text' }
  ]
};

test('Cloudflare settings schema covers every bot server setting', async () => {
  const { CONFIG_SCHEMA } = await workerModule;
  assert.deepEqual(
    CONFIG_SCHEMA.map(entry => entry.key),
    botSchema.map(entry => entry.key)
  );
  assert.deepEqual(
    CONFIG_SCHEMA.map(entry => [entry.key, entry.type]),
    botSchema.map(entry => [entry.key, entry.type])
  );
});

test('settings validation accepts supported values and nullable text fields', async () => {
  const { CONFIG_SCHEMA, validateSettings } = await workerModule;
  const current = Object.fromEntries(CONFIG_SCHEMA.map(entry => [entry.key, entry.default]));
  const result = validateSettings(guild, current, {
    prefix: '!',
    ticketCategory: categoryId,
    ticketLogChannel: channelId,
    ticketStaffRoles: [roleId, anotherRoleId],
    welcomeDm: true,
    welcomeMessage: null,
    slotDefaultPings: 2
  });
  assert.equal(result.error, undefined);
  assert.equal(result.values.prefix, '!');
  assert.equal(result.values.ticketCategory, categoryId);
  assert.equal(result.values.welcomeMessage, null);
  assert.deepEqual(result.values.ticketStaffRoles, [roleId, anotherRoleId]);
});

test('settings validation rejects invalid types, IDs, bounds, and unknown keys', async () => {
  const { CONFIG_SCHEMA, validateSettings } = await workerModule;
  const current = Object.fromEntries(CONFIG_SCHEMA.map(entry => [entry.key, entry.default]));
  assert.match(validateSettings(guild, current, { prefix: 'bad prefix' }).error, /Prefix/);
  assert.match(validateSettings(guild, current, { ticketCategory: channelId }).error, /category/);
  assert.match(validateSettings(guild, current, { ticketLogChannel: categoryId }).error, /text channel/);
  assert.match(validateSettings(guild, current, { ticketStaffRoles: ['300000000000000099'] }).error, /role/);
  assert.match(validateSettings(guild, current, { slotDefaultPings: 11 }).error, /between 0 and 10/);
  assert.match(validateSettings(guild, current, { welcomeDm: 'yes' }).error, /enabled or disabled/);
  assert.match(validateSettings(guild, current, { arbitrary: true }).error, /Unknown setting/);
});

test('Cloudflare worker starts Discord OAuth with the configured callback and state cookie', async () => {
  const worker = await workerModule;
  const response = await worker.default.fetch(
    new Request('https://dashboard.example.workers.dev/login'),
    { DISCORD_CLIENT_ID: 'test-application-id' }
  );
  assert.equal(response.status, 302);
  const authorize = new URL(response.headers.get('Location'));
  assert.equal(authorize.hostname, 'discord.com');
  assert.equal(authorize.searchParams.get('client_id'), 'test-application-id');
  assert.equal(authorize.searchParams.get('scope'), 'identify guilds');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://dashboard.example.workers.dev/oauth/callback');
  assert.match(response.headers.get('Set-Cookie'), /dragonsky_oauth_state/);
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
});

test('invite link requests bot scopes with the configured application and permissions', async () => {
  const worker = await workerModule;
  const response = await worker.default.fetch(
    new Request('https://dashboard.example.workers.dev/invite'),
    { DISCORD_CLIENT_ID: 'test-application-id' }
  );
  assert.equal(response.status, 302);
  const invite = new URL(response.headers.get('Location'));
  assert.equal(invite.hostname, 'discord.com');
  assert.equal(invite.searchParams.get('client_id'), 'test-application-id');
  assert.equal(invite.searchParams.get('scope'), 'bot applications.commands');
  assert.equal(invite.searchParams.get('permissions'), '581651247131766');
  assert.equal((BigInt(invite.searchParams.get('permissions')) & 8n) === 0n, true);
});

test('public docs and commands routes are delegated to Cloudflare static assets', async () => {
  const worker = await workerModule;
  const paths = [];
  const env = {
    ASSETS: {
      async fetch(request) {
        paths.push(new URL(request.url).pathname);
        return new Response('static page');
      }
    }
  };
  for (const route of ['/docs', '/commands']) {
    const response = await worker.default.fetch(new Request(`https://dashboard.example.workers.dev${route}`), env);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'static page');
    assert.equal(paths.at(-1), route);
  }
});

test('public getting-started guide focuses on Discord setup, not bot hosting', () => {
  const docs = fs.readFileSync(path.join(__dirname, '../cloudflare/public/docs.html'), 'utf8');
  assert.match(docs, /Your first flight/);
  assert.match(docs, /Invite Dragon Assistant/);
  assert.doesNotMatch(docs, /Daki|DASHBOARD_WORKER_URL|DASHBOARD_BOT_SECRET|Keep the bot online|Start the bot/i);
});

test('public website uses the blue-and-silver theme and publishes working contact links', () => {
  const publicDir = path.join(__dirname, '../cloudflare/public');
  const home = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(publicDir, 'style.css'), 'utf8');
  assert.match(home, /class="contact-section"/);
  assert.match(home, /href="https:\/\/discord\.gg\/your-invite"/);
  assert.match(home, /href="mailto:contact@example\.com"/);
  assert.match(home, /href="#contact">Contact<\/a>/);
  assert.match(css, /--accent:\s*#53b6ff/i);
  assert.match(css, /--silver:\s*#c8d3e0/i);
});

test('public bot status reports availability without exposing guild details', async () => {
  const worker = await workerModule;
  const env = {
    DB: {
      prepare(sql) {
        assert.match(sql, /SELECT guilds_json, updated_at FROM bot_state/);
        return {
          bind() { return this; },
          async first() {
            return { guilds_json: JSON.stringify([{ id: guildId, name: 'Private server name' }]), updated_at: Date.now() };
          }
        };
      }
    }
  };
  const response = await worker.default.fetch(new Request('https://dashboard.example.workers.dev/api/status'), env);
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.online, true);
  assert.equal(status.serverCount, 1);
  assert.equal(Number.isFinite(status.checkedAt), true);
});

test('Cloudflare worker rejects missing sessions and invalid OAuth state', async () => {
  const worker = await workerModule;
  const env = {
    DB: { prepare() { throw new Error('Database should not be reached.'); } }
  };
  const privateApi = await worker.default.fetch(
    new Request('https://dashboard.example.workers.dev/api/session'),
    env
  );
  assert.equal(privateApi.status, 401);
  assert.match((await privateApi.json()).error, /Sign in/);

  const callback = await worker.default.fetch(
    new Request('https://dashboard.example.workers.dev/oauth/callback?code=unused&state=wrong', {
      headers: { Cookie: 'dragonsky_oauth_state=expected' }
    }),
    env
  );
  assert.equal(callback.status, 400);
  assert.match((await callback.json()).error, /Login expired/);
});

test('OAuth callback creates a 30-day remembered session and stores refresh credentials', async () => {
  const worker = await workerModule;
  const statements = [];
  const db = {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async run() { statements.push({ sql, params }); return { success: true }; }
      };
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).includes('/oauth2/token')) {
      return Response.json({ access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600 });
    }
    return Response.json({ id: '400000000000000001', username: 'admin', global_name: 'Admin' });
  };
  try {
    const response = await worker.default.fetch(
      new Request('https://dashboard.example.workers.dev/oauth/callback?code=test-code&state=expected', {
        headers: { Cookie: 'dragonsky_oauth_state=expected' }
      }),
      { DB: db, DISCORD_CLIENT_ID: 'test-client-id', DISCORD_CLIENT_SECRET: 'test-secret' }
    );
    assert.equal(response.status, 302);
    const sessionCookie = response.headers.get('Set-Cookie');
    assert.match(sessionCookie, /dragonsky_dashboard=/);
    const cookieAge = Number(sessionCookie.match(/dragonsky_dashboard=[^,]+Max-Age=(\d+)/)?.[1]);
    assert.ok(cookieAge >= 2_591_990 && cookieAge <= 2_592_000);
    const insert = statements.find(statement => statement.sql.includes('INSERT INTO dashboard_sessions'));
    assert.ok(insert);
    assert.ok(insert.sql.includes('refresh_token, access_expires_at'));
    assert.equal(insert.params[5], 'refresh-token');
    assert.equal(Number.isFinite(insert.params[6]), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('remembered sessions refresh Discord credentials before they expire', async () => {
  const worker = await workerModule;
  const updates = [];
  const row = {
    token_hash: 'test-hash',
    user_id: '400000000000000001',
    username: 'admin',
    global_name: 'Admin',
    access_token: 'old-access-token',
    refresh_token: 'old-refresh-token',
    access_expires_at: Date.now() - 1000,
    csrf_token: 'test-csrf-token',
    expires_at: Date.now() + 30 * 24 * 60 * 60 * 1000
  };
  const db = {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          assert.match(sql, /FROM dashboard_sessions/);
          return row;
        },
        async run() {
          updates.push({ sql, params });
          return { success: true };
        }
      };
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.match(String(url), /oauth2\/token/);
    return Response.json({ access_token: 'new-access-token', refresh_token: 'new-refresh-token', expires_in: 3600 });
  };
  try {
    const response = await worker.default.fetch(
      new Request('https://dashboard.example.workers.dev/api/session', {
        headers: { Cookie: `dragonsky_dashboard=${'a'.repeat(64)}` }
      }),
      { DB: db, DISCORD_CLIENT_ID: 'test-client-id', DISCORD_CLIENT_SECRET: 'test-secret' }
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.username, 'admin');
    assert.equal(updates[0].params[0], 'new-access-token');
    assert.equal(updates[0].params[1], 'new-refresh-token');
    assert.match(updates[0].params[3], /^[a-f0-9]{64}$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OAuth callback explains when Discord rejects the configured client secret', async () => {
  const worker = await workerModule;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json(
    { error: 'invalid_client', error_description: 'Invalid client secret' },
    { status: 401 }
  );
  try {
    const response = await worker.default.fetch(
      new Request('https://dashboard.example.workers.dev/oauth/callback?code=test-code&state=expected', {
        headers: { Cookie: 'dragonsky_oauth_state=expected' }
      }),
      { DISCORD_CLIENT_ID: 'test-client-id', DISCORD_CLIENT_SECRET: 'incorrect-secret' }
    );
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /OAuth2 Client Secret/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OAuth callback distinguishes a missing Cloudflare secret from a missing client ID', async () => {
  const worker = await workerModule;
  const request = () => new Request('https://dashboard.example.workers.dev/oauth/callback?code=test-code&state=expected', {
    headers: { Cookie: 'dragonsky_oauth_state=expected' }
  });
  const missingSecret = await worker.default.fetch(request(), { DISCORD_CLIENT_ID: 'test-client-id' });
  assert.equal(missingSecret.status, 500);
  assert.match((await missingSecret.json()).error, /missing the DISCORD_CLIENT_SECRET secret/);

  const missingClientId = await worker.default.fetch(request(), { DISCORD_CLIENT_SECRET: 'test-secret' });
  assert.equal(missingClientId.status, 500);
  assert.match((await missingClientId.json()).error, /missing DISCORD_CLIENT_ID/);
});

test('guild list reports when the bot has not checked in yet', async () => {
  const worker = await workerModule;
  const sessionRow = {
    token_hash: 'test-hash',
    user_id: '400000000000000001',
    username: 'admin',
    global_name: 'Admin',
    access_token: 'discord-access-token',
    csrf_token: 'test-csrf-token',
    expires_at: Date.now() + 60_000
  };
  const db = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() {
          if (sql.includes('FROM dashboard_sessions')) return sessionRow;
          if (sql.includes('FROM bot_state')) return null;
          throw new Error(`Unexpected query: ${sql}`);
        }
      };
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json([{ id: guildId, owner: true, permissions: '0' }]);
  try {
    const response = await worker.default.fetch(
      new Request('https://dashboard.example.workers.dev/api/guilds', {
        headers: { Cookie: `dragonsky_dashboard=${'a'.repeat(64)}` }
      }),
      { DB: db }
    );
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Dragon Assistant hasn't checked in recently/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('bot sync endpoint requires the shared secret', async () => {
  const worker = await workerModule;
  const response = await worker.default.fetch(
    new Request('https://dashboard.example.workers.dev/api/bot/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guilds: [] })
    }),
    { DASHBOARD_BOT_SECRET: 'expected-secret' }
  );
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /authentication failed/i);
});

test('bot sync seeds existing settings and accepts bot-side changes only against the known cloud version', async () => {
  const worker = await workerModule;
  const schema = worker.CONFIG_SCHEMA;
  const db = {
    botState: null,
    guildSettings: new Map(),
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (sql.includes('FROM bot_state')) return thisDb.botState;
          if (sql.includes('FROM guild_settings')) return thisDb.guildSettings.get(params[0]) || null;
          throw new Error(`Unexpected query: ${sql}`);
        },
        async run() {
          if (sql.startsWith('INSERT INTO bot_state')) {
            thisDb.botState = { guilds_json: params[1], updated_at: params[2] };
          } else if (sql.startsWith('INSERT OR IGNORE INTO guild_settings')) {
            if (!thisDb.guildSettings.has(params[0])) {
              thisDb.guildSettings.set(params[0], { settings_json: params[1], updated_at: params[2] });
            }
          } else if (sql.startsWith('UPDATE guild_settings')) {
            const row = thisDb.guildSettings.get(params[2]);
            if (row && row.updated_at === params[3]) {
              thisDb.guildSettings.set(params[2], { settings_json: params[0], updated_at: params[1] });
            }
          } else {
            throw new Error(`Unexpected update: ${sql}`);
          }
          return { success: true };
        }
      };
    },
    async batch(statements) {
      for (const statement of statements) await statement.run();
    }
  };
  const thisDb = db;
  const env = { DB: db, DASHBOARD_BOT_SECRET: 'sync-secret' };
  const settings = Object.fromEntries(schema.map(entry => [entry.key, entry.default]));
  const sync = async (prefix, knownUpdatedAt) => {
    const response = await worker.default.fetch(
      new Request('https://dashboard.example.workers.dev/api/bot/sync', {
        method: 'POST',
        headers: { Authorization: 'Bearer sync-secret', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guilds: [{ id: guildId, name: 'Test server', channels: [], roles: [], settings: { ...settings, prefix }, knownUpdatedAt }]
        })
      }),
      env
    );
    assert.equal(response.status, 200);
    return (await response.json()).settings[0];
  };

  const first = await sync('.', null);
  assert.equal(first.settings.prefix, '.');
  const changed = await sync('?', first.updatedAt);
  assert.equal(changed.settings.prefix, '?');
  assert.ok(changed.updatedAt > first.updatedAt);
  const cloudRow = db.guildSettings.get(guildId);
  assert.equal(JSON.parse(cloudRow.settings_json).prefix, '?');
});

test('administrator settings save is CSRF-protected and persists the server ID and new version', async () => {
  const worker = await workerModule;
  const token = 'a'.repeat(64);
  const csrfToken = 'test-csrf-token';
  const botGuild = {
    id: guildId,
    name: 'Test server',
    channels: guild.channels,
    roles: guild.roles
  };
  const storedConfig = Object.fromEntries((await workerModule).CONFIG_SCHEMA.map(entry => [entry.key, entry.default]));
  const saved = [];
  const sessionRow = {
    token_hash: 'ignored-by-test-db',
    user_id: '400000000000000001',
    username: 'admin',
    global_name: 'Admin',
    access_token: 'discord-access-token',
    csrf_token: csrfToken,
    expires_at: Date.now() + 60_000
  };
  const db = {
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (sql.includes('FROM dashboard_sessions')) return sessionRow;
          if (sql.includes('FROM bot_state')) return { guilds_json: JSON.stringify([botGuild]), updated_at: Date.now() };
          if (sql.includes('FROM guild_settings')) return { settings_json: JSON.stringify(storedConfig), updated_at: 100 };
          throw new Error(`Unexpected query: ${sql}`);
        },
        async run() {
          saved.push({ sql, params });
          return { success: true };
        }
      };
    }
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.match(String(url), /discord\.com\/api\/v10\/users\/@me\/guilds$/);
    return Response.json([{ id: guildId, owner: false, permissions: '8' }]);
  };
  try {
    const response = await worker.default.fetch(
      new Request('https://dashboard.example.workers.dev/api/settings', {
        method: 'PUT',
        headers: {
          Cookie: `dragonsky_dashboard=${token}`,
          Origin: 'https://dashboard.example.workers.dev',
          'X-CSRF-Token': csrfToken,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ guildId, settings: { ...storedConfig, prefix: '!' } })
      }),
      { DB: db }
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).config.prefix, '!');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].params[0], guildId);
    assert.equal(JSON.parse(saved[0].params[1]).prefix, '!');
    assert.ok(saved[0].params[2] > 100);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('unmatched paths are served from the static asset binding', async () => {
  const worker = await workerModule;
  const response = await worker.default.fetch(
    new Request('https://dashboard.example.workers.dev/'),
    { ASSETS: { fetch: async () => new Response('<h1>Dashboard</h1>', { headers: { 'Content-Type': 'text/html' } }) } }
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Dashboard/);
  assert.equal(response.headers.get('Content-Security-Policy').includes("default-src 'self'"), true);
});
