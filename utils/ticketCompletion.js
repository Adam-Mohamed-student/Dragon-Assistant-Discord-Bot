const { PermissionFlagsBits } = require('discord.js');
const CUSTOMER_ROLE_ID = process.env.CUSTOMER_ROLE_ID || '';

function createCompleter(tickets) {
    const running = new Set();
    async function complete(channel, staff) {
        if (!staff || staff.guild?.id !== channel.guild?.id || !tickets.isSupport(staff)) {
            return { ok: false, error: 'Only support staff can mark tickets as done.' };
        }
        if (!CUSTOMER_ROLE_ID) return { ok: false, error: 'Set CUSTOMER_ROLE_ID in .env, restart the bot, then run .done again.' };
        let record = tickets.getTicket(channel);
        if (!record || record.guildId !== channel.guild.id) return { ok: false, error: 'This command can only be used inside a ticket channel.' };
        if (!record.ownerId) return { ok: false, error: 'The ticket opener could not be identified. No role was assigned.' };
        if (running.has(channel.id)) return { ok: false, error: 'This ticket is already being processed. Please wait.' };
        running.add(channel.id);
        let transcript = record.doneTranscript || null;
        try {
            record = tickets.ensureRecord(channel);
            if (!transcript) {
                const result = await tickets.sendTranscript(channel, staff.user);
                if (!result.ok) return { ok: false, error: result.error };
                transcript = { channelId: result.channel.id, messageId: result.messageId, url: result.url || null, savedAt: Date.now() };
            }
            // Persist the transcript before role assignment so retries do not post duplicates.
            if (!tickets.updateTicket(channel.id, { doneTranscript: transcript })) {
                return { ok: false, transcript, error: 'The transcript was saved, but I could not save completion progress in data/tickets.json. Fix folder write permissions and run .done again.' };
            }

            const guild = channel.guild;
            const opener = await guild.members.fetch({ user: record.ownerId, force: true });
            const roleAlreadyPresent = opener.roles.cache.has(CUSTOMER_ROLE_ID);
            if (!roleAlreadyPresent) {
                const role = await guild.roles.fetch(CUSTOMER_ROLE_ID);
                if (!role) return { ok: false, transcript, error: `Role ${CUSTOMER_ROLE_ID} was not found in this server.` };
                const me = await guild.members.fetchMe();
                if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
                    return { ok: false, transcript, error: 'I need the Manage Roles permission to give the opener the role. Grant it, then run .done again.' };
                }
                if (role.managed || role.id === guild.id || me.roles.highest.comparePositionTo(role) <= 0) {
                    return { ok: false, transcript, error: 'I cannot assign this role. It must be a normal role below my highest role. Fix the role order, then run .done again.' };
                }
                await opener.roles.add(CUSTOMER_ROLE_ID, `Ticket completed by ${staff.user.tag}`);
            }
            if (!tickets.updateTicket(channel.id, { doneAt: Date.now(), doneBy: staff.id, doneRoleId: CUSTOMER_ROLE_ID })) {
                return {
                    ok: false,
                    transcript,
                    error: `The transcript was saved and the opener ${roleAlreadyPresent ? 'already has' : 'was given'} the role, but completion progress could not be saved. Check data folder write permissions.`
                };
            }

            if (record.status !== 'closed') {
                let closeResult;
                try {
                    closeResult = await tickets.closeTicket(channel, staff.user, 'Ticket marked as done');
                } catch (error) {
                    console.error(`[tickets] Done could not close ticket ${channel.id}: ${error.message}`);
                    return {
                        ok: false,
                        transcript,
                        ownerId: record.ownerId,
                        error: `The transcript was saved and the opener ${roleAlreadyPresent ? 'already has' : 'was given'} the role, but the ticket could not be closed: ${error.message}. Fix the issue and run .done again.`
                    };
                }
                if (!closeResult.ok) {
                    return {
                        ok: false,
                        transcript,
                        ownerId: record.ownerId,
                        error: `The transcript was saved and the opener ${roleAlreadyPresent ? 'already has' : 'was given'} the role, but the ticket could not be closed: ${closeResult.error}`
                    };
                }
            }

            return { ok: true, transcript, ownerId: record.ownerId, roleAlreadyPresent };
        } catch (error) {
            console.error(`[tickets] Done failed for ${channel.id}: ${error.message}`);
            const reason = Number(error.code) === 10007
                ? 'The ticket opener is no longer in this server. Their role could not be assigned.'
                : `Could not finish this ticket: ${error.message}. Fix the issue and run .done again.`;
            return { ok: false, transcript, error: reason };
        } finally { running.delete(channel.id); }
    }
    return { complete };
}

module.exports = { ...createCompleter(require('./ticketManager')), createCompleter, CUSTOMER_ROLE_ID };
