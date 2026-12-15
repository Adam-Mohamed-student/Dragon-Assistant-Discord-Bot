const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function load(relative, mocks = {}) {
    const filename = path.resolve(__dirname, '..', relative);
    const requireReal = createRequire(filename);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module,
        exports: module.exports,
        __dirname: path.dirname(filename),
        __filename: filename,
        require: name => Object.hasOwn(mocks, name) ? mocks[name] : requireReal(name),
        console,
        Buffer,
        setTimeout,
        clearTimeout
    }, { filename });
    return module.exports;
}

test('ticket-staff adds multiple roles and syncs access to current tickets', async () => {
    const config = { ticketStaffRoles: ['300000000000000001'] };
    const synced = [];
    const replies = [];
    const roleMap = new Map([
        ['<@&300000000000000002>', { id: '300000000000000002', name: 'Support' }],
        ['<@&300000000000000003>', { id: '300000000000000003', name: 'Helpers' }]
    ]);
    const command = load('commands/tickets/ticket-staff.js', {
        '../../utils/embedBuilder': {
            errorEmbed: (title, description) => ({ title, description }),
            infoEmbed: (title, description) => ({ title, description }),
            successEmbed: (title, description) => ({ title, description }),
            usageEmbed: (_command, _prefix, description) => ({ title: 'Usage', description })
        },
        '../../utils/serverConfig': {
            getPrefix: () => '.',
            getServerConfig: () => config,
            setServerConfig: (_guildId, key, value) => { config[key] = value; return true; }
        },
        '../../utils/resolvers': { resolveRole: (_guild, token) => roleMap.get(token) || null },
        '../../utils/ticketManager': {
            syncSupportRoles: async (_guild, previous) => { synced.push(previous); return { updated: 2, failed: [] }; }
        }
    });
    const message = {
        guild: { id: 'guild' },
        reply: async payload => { replies.push(payload); return payload; }
    };

    await command.execute(message, ['add', '<@&300000000000000002>', '<@&300000000000000003>']);

    assert.deepEqual(Array.from(config.ticketStaffRoles), [
        '300000000000000001',
        '300000000000000002',
        '300000000000000003'
    ]);
    assert.deepEqual(Array.from(synced[0]), ['300000000000000001']);
    assert.equal(replies[0].embeds[0].title, 'Ticket Staff Updated');
});

test('standalone add, remove, and delete commands delegate to ticket lifecycle handlers', async () => {
    for (const [file, args] of [
        ['commands/tickets/add.js', ['add', '@member']],
        ['commands/tickets/remove.js', ['remove', '@member']],
        ['commands/tickets/delete.js', ['delete']]
    ]) {
        let received;
        const client = {
            commands: new Map([['ticket', {
                execute: async (_message, commandArgs, passedClient) => {
                    received = { commandArgs, passedClient };
                }
            }]])
        };
        const command = load(file);
        const message = {};
        await command.execute(message, args.slice(1), client);
        assert.deepEqual(Array.from(received.commandArgs), args);
        assert.equal(received.passedClient, client);
    }
});

test('wallet commands are available to everyone and setcrypto does not echo the wallet address', async () => {
    const replies = [];
    let deleted = false;
    const address = 'LExampleAddressNotARealWallet12345';
    const command = load('commands/crypto/setcrypto.js', {
        '../../utils/embedBuilder': {
            createEmbed: options => options,
            errorEmbed: (title, description) => ({ title, description }),
            usageEmbed: (_command, _prefix, description) => ({ title: 'Usage', description }),
            COLORS: { SUCCESS: 1 }
        },
        '../../utils/serverConfig': { getPrefix: () => '.' },
        '../../utils/cryptoManager': {
            normaliseCoin: value => value === 'ltc' ? 'ltc' : null,
            getCoinInfo: () => ({ name: 'Litecoin' }),
            getSupportedCoins: () => ['ltc'],
            validateAddress: () => null,
            getAddress: () => null,
            setAddress: () => true
        }
    });
    const message = {
        guild: { id: 'guild' },
        author: { id: 'user' },
        reply: async payload => { replies.push(payload); return payload; },
        delete: async () => { deleted = true; }
    };

    assert.equal(command.permission, 'everyone');
    await command.execute(message, ['ltc', address]);
    assert.equal(deleted, true);
    assert.equal(JSON.stringify(replies).includes(address), false);

    const removeCommand = load('commands/crypto/removecrypto.js', {
        'discord.js': {
            ActionRowBuilder: class {},
            ButtonBuilder: class {},
            ButtonStyle: {},
            ComponentType: {}
        },
        '../../utils/embedBuilder': {},
        '../../utils/serverConfig': {},
        '../../utils/cryptoManager': {}
    });
    assert.equal(removeCommand.permission, 'everyone');
    assert(removeCommand.aliases.includes('removecrypt'));
});
