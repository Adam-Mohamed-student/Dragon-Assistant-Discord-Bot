// handlers/commandHandler.js
// Loads prefix commands from commands/<category>/<command>.js
const fs = require('fs');
const path = require('path');

module.exports = (client) => {
    const commandsPath = path.join(__dirname, '../commands');
    if (!fs.existsSync(commandsPath)) fs.mkdirSync(commandsPath);

    let loaded = 0;
    const failed = [];

    for (const folder of fs.readdirSync(commandsPath)) {
        const folderPath = path.join(commandsPath, folder);
        if (!fs.statSync(folderPath).isDirectory()) continue;

        for (const file of fs.readdirSync(folderPath).filter(f => f.endsWith('.js'))) {
            try {
                const command = require(path.join(folderPath, file));
                if (!command.name || typeof command.execute !== 'function') {
                    failed.push(`${folder}/${file} (missing name or execute)`);
                    continue;
                }

                command.category = command.category || folder;
                command.permission = command.permission || 'everyone';
                command.aliases = Array.isArray(command.aliases) ? command.aliases : [];

                if (client.commands.has(command.name)) {
                    console.warn(`[commands] Duplicate command name "${command.name}" in ${folder}/${file}, overriding.`);
                }
                client.commands.set(command.name, command);
                for (const alias of command.aliases) {
                    if (client.commands.has(alias) && client.commands.get(alias).name !== command.name) {
                        console.warn(`[commands] Alias "${alias}" of ${command.name} shadows another command.`);
                    }
                    client.aliases.set(alias, command.name);
                }
                loaded++;
            } catch (error) {
                failed.push(`${folder}/${file} (${error.message})`);
            }
        }
    }

    console.log(`[commands] Loaded ${loaded} prefix commands.`);
    for (const entry of failed) console.error(`[commands] Failed to load ${entry}`);
};
