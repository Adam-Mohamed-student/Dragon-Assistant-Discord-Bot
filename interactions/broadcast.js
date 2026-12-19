// interactions/broadcast.js
// Broadcast confirmations now use per-message collectors (see commands/communication/broadcast.js).
// This handler only retires the buttons on confirmation messages posted by the old version of
// the bot, so clicking them gives a clear answer instead of "This interaction failed".
const { warningEmbed } = require('../utils/embedBuilder');

module.exports = {
    name: 'broadcast',
    customIds: ['confirm_broadcast', 'cancel_broadcast'],

    async execute(interaction) {
        await interaction.update({
            content: null,
            embeds: [warningEmbed('Confirmation Expired', 'This broadcast confirmation is no longer active. Run the broadcast command again to send it.')],
            components: []
        });
    }
};
