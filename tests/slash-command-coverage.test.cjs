const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Collection } = require('discord.js');
const loadSlashCommands = require('../handlers/slashCommandHandler');

function createClient() {
    const client = {
        commands: new Collection(),
        aliases: new Collection(),
        slashCommands: new Collection()
    };
    require('../handlers/commandHandler')(client);
    require('../handlers/slashCommandHandler')(client);
    return client;
}

test('every visible prefix command is registered as a valid slash command', () => {
    const client = createClient();
    const visible = [...client.commands.values()].filter(command => !command.hidden);
    const definitions = client.slashCommands.map(command => command.data.toJSON());
    const registeredNames = new Set(definitions.map(command => command.name));

    assert.equal(client.slashCommands.size, visible.length);
    for (const command of visible) {
        assert(registeredNames.has(command.name.replace(/_/g, '-')), `/${command.name} is missing`);
    }
});

test('high-use slash commands expose typed Discord options instead of an arguments string', () => {
    const client = createClient();
    const cases = {
        setcrypto: ['coin', 'address'],
        removecrypto: ['coin'],
        ticket: ['action', 'member', 'details'],
        'ticket-staff': ['action', 'role_1', 'role_5'],
        add: ['member'],
        remove: ['member'],
        rename: ['name'],
        ban: ['user', 'days', 'reason'],
        timeout: ['member', 'duration', 'reason'],
        kick: ['member', 'reason'],
        warn: ['member', 'reason'],
        purge: ['amount', 'user']
    };

    for (const [name, expectedOptions] of Object.entries(cases)) {
        const definition = client.slashCommands.get(name).data.toJSON();
        const optionNames = definition.options.map(option => option.name);
        for (const option of expectedOptions) {
            assert(optionNames.includes(option), `/${name} is missing the ${option} option`);
        }
        assert(!optionNames.includes('arguments'), `/${name} should not use the generic arguments option`);
    }

    const removeCoinOption = client.slashCommands.get('removecrypto').data.toJSON().options[0];
    assert(removeCoinOption.choices.some(choice => choice.value === 'all'));
});

test('typed slash options are translated back into the existing prefix command arguments', async () => {
    async function run(name, values) {
        let capturedArgs;
        const prefixCommand = {
            name,
            description: `Run ${name}`,
            permission: 'everyone',
            async execute(message, args) {
                capturedArgs = args;
                await message.reply({ content: 'ok' });
            }
        };
        const client = {
            commands: new Collection([[name, prefixCommand]]),
            slashCommands: new Collection()
        };
        loadSlashCommands(client);
        const command = client.slashCommands.get(name);
        const interaction = {
            id: 'interaction',
            guildId: '300000000000000000',
            guild: { id: '300000000000000000', members: { me: {} } },
            channelId: '300000000000000001',
            channel: {},
            member: { id: '300000000000000002' },
            user: { id: '300000000000000002' },
            createdTimestamp: Date.now(),
            options: {
                getString: key => values[key] ?? null,
                getInteger: key => values[key] ?? null,
                getUser: key => values[key] ?? null,
                getRole: key => values[key] ?? null,
                getAttachment: () => null
            },
            async deferReply() {},
            async editReply(payload) { return payload; },
            async followUp(payload) { return payload; },
            async deleteReply() {}
        };
        await command.execute(interaction, client);
        return capturedArgs;
    }

    assert.deepEqual(await run('setcrypto', { coin: 'ltc', address: 'LTC-address' }), ['ltc', 'LTC-address']);
    assert.deepEqual(await run('ticket', { action: 'close', details: 'Resolved now' }), ['close', 'Resolved', 'now']);
    assert.deepEqual(await run('ticket-staff', {
        action: 'add',
        role_1: { id: '300000000000000010' },
        role_2: { id: '300000000000000011' }
    }), ['add', '<@&300000000000000010>', '<@&300000000000000011>']);
});

test('help output stays within Discord embed limits with the expanded slash list', () => {
    const client = createClient();
    client.user = { username: 'Dragon Assistant', displayAvatarURL: () => 'https://example.com/avatar.png' };
    const { buildOverview } = require('../interactions/help');
    const overview = buildOverview(client, null, '.');
    const fields = overview.embeds[0].toJSON().fields;

    assert(fields.length <= 25);
    assert(fields.every(field => field.value.length <= 1024));
});

test('the public catalog contains every visible prefix command exactly once', () => {
    const client = createClient();
    const catalogPath = path.join(__dirname, '../cloudflare/public/command-catalog.js');
    const context = { window: {} };
    vm.runInNewContext(fs.readFileSync(catalogPath, 'utf8'), context, { filename: catalogPath });
    const catalog = context.window.DRAGON_COMMANDS;
    const names = catalog.map(command => command.name);
    const visible = [...client.commands.values()].filter(command => !command.hidden);

    assert.equal(new Set(names).size, names.length);
    assert.deepEqual([...names].sort(), visible.map(command => command.name).sort());
    for (const command of visible) {
        const entry = catalog.find(item => item.name === command.name);
        assert.equal(entry.category, command.category, `${command.name} category`);
        assert.equal(entry.description, command.description || '', `${command.name} description`);
        assert.equal(entry.usage, command.usage || '', `${command.name} usage`);
        assert.equal(entry.permission, command.permission || 'everyone', `${command.name} permission`);
        assert.equal(JSON.stringify(entry.aliases), JSON.stringify(command.aliases || []), `${command.name} aliases`);
    }
});

test('generated slash command reuses the prefix command and sends its response', async () => {
    const client = createClient();
    const command = client.slashCommands.get('coinflip');
    const replies = [];
    let deferred = false;
    const interaction = {
        id: 'interaction',
        guildId: '300000000000000000',
        guild: { id: '300000000000000000', members: { me: {} } },
        channelId: '300000000000000001',
        channel: {},
        member: { id: '300000000000000002' },
        user: { id: '300000000000000002' },
        createdTimestamp: Date.now(),
        options: { getString: () => null, getAttachment: () => null },
        async deferReply() { deferred = true; },
        async editReply(payload) { replies.push(payload); return payload; },
        async followUp(payload) { replies.push(payload); return payload; },
        async deleteReply() { throw new Error('The command should have replied.'); }
    };

    await command.execute(interaction, client);

    assert.equal(deferred, true);
    assert.equal(replies.length, 1);
    assert.match(JSON.stringify(replies[0]), /Coin Flip/);
});
