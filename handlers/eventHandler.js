// handlers/eventHandler.js
const fs = require('fs');
const path = require('path');

module.exports = (client) => {
    const eventsPath = path.join(__dirname, '../events');
    const names = [];

    for (const file of fs.readdirSync(eventsPath).filter(f => f.endsWith('.js'))) {
        try {
            const event = require(path.join(eventsPath, file));
            const run = async (...args) => {
                try {
                    await event.execute(...args, client);
                } catch (error) {
                    console.error(`[events] Error in ${event.name}:`, error);
                }
            };
            if (event.once) client.once(event.name, run);
            else client.on(event.name, run);
            names.push(event.name);
        } catch (error) {
            console.error(`[events] Failed to load ${file}: ${error.message}`);
        }
    }

    console.log(`[events] Loaded ${names.length} events: ${names.join(', ')}`);
};
