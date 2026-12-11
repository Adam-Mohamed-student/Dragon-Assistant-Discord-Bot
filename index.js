// index.js
require('dotenv').config({ quiet: true });
const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');
const config = require('./config.json');

// First real-looking token wins; placeholders such as "DISCORD_BOT_TOKEN" are skipped.
const token = [process.env.BOT_TOKEN, process.env.DISCORD_TOKEN, process.env.TOKEN, config.token]
    .find(value => value && value.length >= 50);

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.DirectMessages
    ],
    partials: [Partials.Channel, Partials.Message],
    allowedMentions: { parse: ['users', 'roles'], repliedUser: false }
});

client.config = config;
client.commands = new Collection();       // prefix commands by name
client.aliases = new Collection();        // alias -> command name
client.slashCommands = new Collection();  // slash commands by name
client.componentHandlers = [];            // button / select / modal handlers
client.cooldowns = new Collection();
client.startedAt = Date.now();

require('./handlers/commandHandler')(client);
require('./handlers/slashCommandHandler')(client);
require('./handlers/interactionHandler')(client);
require('./handlers/eventHandler')(client);
client.once('ready', () => require('./utils/dashboardSync').start(client));

process.on('unhandledRejection', error => console.error('[process] Unhandled rejection:', error));
process.on('uncaughtException', error => console.error('[process] Uncaught exception:', error));

if (!token) {
    console.error('[startup] No valid bot token found. Set BOT_TOKEN in your .env file or hosting panel.');
    process.exit(1);
}

client.login(token).catch(error => {
    console.error('[startup] Login failed:', error.message);
    process.exit(1);
});
