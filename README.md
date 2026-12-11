<div align="center">

<img src="cloudflare/public/dragon-home.png" alt="Dragon Assistant" width="320">

# Dragon Assistant

**An all-in-one Discord bot for community and shop servers.**<br>
Tickets, moderation, payments, receipts, giveaways, seller slots and a web dashboard.

![Node.js](https://img.shields.io/badge/Node.js-18.17%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?style=for-the-badge&logo=discord&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Dashboard-Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)
![Commands](https://img.shields.io/badge/Commands-78-53B6FF?style=for-the-badge)

[Features](#-features) •
[Quick start](#-quick-start) •
[Server setup](#-server-setup) •
[Commands](#-commands) •
[Configuration](#-configuration) •
[Dashboard](#-web-dashboard) •
[Troubleshooting](#-troubleshooting)

</div>

---

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 🎫 Tickets
Support, purchase and replacement tickets, each with its own form. Staff can claim, rename, close, reopen and save transcripts.

</td>
<td width="50%" valign="top">

### 🛡️ Moderation
Bans, kicks, timeouts, warnings with history, bulk delete, channel lock and slowmode, all with role hierarchy checks.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 💳 Payments
Show your official payment methods, let members save wallet addresses, and share them by typing a coin ticker.

</td>
<td width="50%" valign="top">

### 🧾 Receipts
Issue purchase receipts, send customers a copy by DM, email them on request and look them up later.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🎉 Community
Giveaways, polls, reminders, welcome and leave messages, auto role and invite tracking.

</td>
<td width="50%" valign="top">

### 🏪 Seller slots
Create, renew and revoke paid advertising channels with a daily ping allowance.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🧹 Auto purge
Clear chosen channels on a schedule, from every hour to every 90 days, with an optional banner.

</td>
<td width="50%" valign="top">

### 🌐 Web dashboard
Optional browser dashboard with Discord sign-in for changing server settings.

</td>
</tr>
</table>

---

## 🚀 Quick start

### What you need

- [Node.js](https://nodejs.org) **18.17 or newer**
- A bot application from the [Discord Developer Portal](https://discord.com/developers/applications)

### 1. Download and install

```bash
git clone https://github.com/Adam-Mohamed-student/Dragon-Assistant-Discord-Bot.git
cd Dragon-Assistant-Discord-Bot
npm install
```

### 2. Create your bot

1. Open the [Developer Portal](https://discord.com/developers/applications) and click **New Application**.
2. Go to **Bot**, click **Reset Token** and copy the token.
3. On the same page, turn on **Server Members Intent** and **Message Content Intent**.

### 3. Add your settings

```bash
cp .env.example .env
```

Open `.env` and paste your token:

```env
BOT_TOKEN=paste_your_token_here
```

> [!WARNING]
> Your bot token is a password. Never share it or commit your `.env` file.

### 4. Invite the bot

In the Developer Portal, go to **OAuth2 → URL Generator**. Select the `bot` and `applications.commands` scopes, choose the permissions you want the bot to have, then open the generated link.

### 5. Start it

```bash
npm start
```

When you see `Logged in as YourBot#1234` in the console, type `.help` in your server.

---

## 🧭 Server setup

Run `.setup` to see every setting and its current value. Change one like this:

```text
.setup logChannel #logs
.setup staffRoles add @Staff
.setup welcomeChannel #welcome
.setup welcomeMessage Welcome to {server}, {user}.
.setup prefix !
```

| Area | Settings |
|---|---|
| General | `prefix` `logChannel` `reviewChannel` |
| Permission roles | `adminRoles` `staffRoles` `modRoles` |
| Joining and leaving | `welcomeChannel` `leaveChannel` `welcomeMessage` `leaveMessage` `welcomeDm` `welcomeDmMessage` `autoRole` `inviteTracking` |
| Tickets | `ticketCategory` `buyTicketCategory` `ticketLogChannel` `buyTicketLogChannel` `ticketSupportRoles` `ticketStaffRoles` |
| Seller slots | `slotCategory` `slotLogChannel` `slotDefaultPings` |

<details>
<summary><b>Placeholders for welcome and leave messages</b></summary>
<br>

| Placeholder | Becomes |
|---|---|
| `{user}` | A mention of the member |
| `{username}` | Their username |
| `{usertag}` | Their username with tag |
| `{server}` | The server name |
| `{membercount}` | The current member count |
| `{inviter}` | Who invited them (welcome only) |
| `{invitecode}` | The invite code they used (welcome only) |
| `{created}` | How long ago their account was created |

</details>

### Setting up tickets

```text
.ticket-staff add @Support
.ticketpanelsupport #open-a-ticket
.ticketpanelbuy #buy-here
.ticketpanelsupport-transcript #support-logs
.ticketpanelbuy-transcript #sales-logs
```

```mermaid
flowchart LR
    A[Member uses a ticket panel] --> B[Fills in the form]
    B --> C[Private channel is created]
    C --> D[Staff help the member]
    D --> E[.close or .done]
    E --> F[Transcript is saved]
```

`.done` also gives the ticket opener your customer role. Set `CUSTOMER_ROLE_ID` in `.env` to use it.

---

## 📖 Commands

The default prefix is `.`, and commands are also available as slash commands. Run `.help <command>` in Discord for details on any of them.

`<required>`  `[optional]`

### Permission levels

| Level | Who has it |
|---|---|
| **Everyone** | All members |
| **Mod** | `modRoles`, Discord moderation permissions, or anyone above |
| **Staff** | `staffRoles`, or anyone above |
| **Admin** | `adminRoles`, Discord Administrator, or the server owner |

<details>
<summary><b>🛡️ Moderation (15)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.ban <user> [--days 0-7] [reason]` | Ban a member or user ID, optionally deleting recent messages | Mod |
| `.softban <user> [reason]` | Remove a member and delete their last 24 hours of messages | Mod |
| `.unban <userId> [reason]` | Lift a ban | Mod |
| `.kick <user> [reason]` | Kick a member | Mod |
| `.timeout <user> <duration> [reason]` | Time out a member for up to 28 days | Mod |
| `.untimeout <user> [reason]` | Remove a timeout | Mod |
| `.warn <user> <reason>` | Record a warning | Mod |
| `.warnings [user]` | View warning history | Mod |
| `.delwarn <user> <warningId>` | Remove one warning | Mod |
| `.clearwarnings <user> [reason]` | Erase all warnings, after confirmation | Mod |
| `.purge <1-100> [user]` | Bulk delete recent messages | Mod |
| `.lock [channel] [reason]` | Stop @everyone sending messages | Mod |
| `.unlock [channel] [reason]` | Reopen a locked channel | Mod |
| `.slowmode <duration\|off> [channel]` | Set slowmode, up to 6 hours | Mod |
| `.nick <user> [nickname\|reset]` | Change or reset a nickname | Mod |

</details>

<details>
<summary><b>🎫 Tickets (15)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.ticket <action>` | Close, reopen, delete, transcript, claim, add, remove, rename or done | Everyone |
| `.close [reason]` | Close the current ticket | Everyone |
| `.transcript [user]` | Save the transcript, or DM it to a user | Everyone |
| `.add <member>` | Give a member access to the ticket | Support staff |
| `.remove <member>` | Remove a member from the ticket | Support staff |
| `.rename <name>` | Rename the ticket | Support staff |
| `.delete` | Delete the ticket | Support staff |
| `.done` | Save transcript, give customer role and close | Support staff |
| `.ticket-staff [add\|remove\|list\|clear]` | Manage ticket staff roles | Admin |
| `.ticketpanelsupport [#channel]` | Post the support panel | Admin |
| `.ticketpanelbuy [#channel]` | Post the buy panel | Admin |
| `.ticketpanelsupportcategory <id\|reset>` | Where support tickets are created | Admin |
| `.ticketpanelbuycategory <id\|reset>` | Where buy tickets are created | Admin |
| `.ticketpanelsupport-transcript <#channel\|reset>` | Where support transcripts go | Admin |
| `.ticketpanelbuy-transcript <#channel\|reset>` | Where buy transcripts go | Admin |

</details>

<details>
<summary><b>💳 Payments, wallets and receipts (11)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.pay [coin\|paypal]` | Show the server's official payment methods | Everyone |
| `.setcrypto <coin> <address>` | Save your wallet address | Everyone |
| `.mycrypto` | View your saved wallets | Everyone |
| `.removecrypto <coin\|all>` | Remove your saved wallets | Everyone |
| `.crypto [user] [coin]` | View a member's wallets | Staff |
| `.setpp <email\|remove>` | Save your PayPal email | Staff |
| `.paypal [user]` | View a member's PayPal email | Staff |
| `.receipt <customer> <product> \| <price> \| <method>` | Issue a receipt | Staff |
| `.receipts <user\|transaction ID>` | Look up receipts | Staff |
| `.transfercrypto <from> <to>` | Move wallets to another account | Staff |
| `.forcetransfercrypto <from> <to>` | Move wallets without confirmation | Staff |

**Supported coins:** BTC, LTC, ETH, SOL, USDT, USDC, BNB

</details>

<details>
<summary><b>📣 Communication (7)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.say [#channel] <message>` | Send a message as the bot | Mod |
| `.editmsg <message> <new text>` | Edit a message the bot posted | Mod |
| `.announce <#channel> <title> \| <message>` | Post an announcement embed | Staff |
| `.broadcast <message>` | DM every member | Staff |
| `.categorymsg <category> <message>` | Message every channel in a category | Staff |
| `.msg <user> <message>` | DM a user as the staff team | Staff |
| `.notify <user> [note]` | DM a member that they are needed | Staff |

</details>

<details>
<summary><b>🎉 Giveaways, reminders and utility (6)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.giveaway <start\|end\|reroll\|list\|delete>` | Run giveaways | Staff |
| `.poll [duration] <question> \| <answer> \| <answer>` | Create a Discord poll | Staff |
| `.embed` | Build a custom embed with a form | Staff |
| `.remind <time> [@user] <message>` | Set a reminder | Everyone |
| `.reminders` | List your reminders | Everyone |
| `.cancelremind [id\|all]` | Cancel reminders | Everyone |

</details>

<details>
<summary><b>🏪 Seller slots (3)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.slot <action>` | Create, renew, revoke, restore, delete, reset pings, info or list | Varies by action |
| `.slotbuy` | Post slot pricing | Staff |
| `.slotrules` | Post slot rules | Staff |

</details>

<details>
<summary><b>⚡ Administration (7)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.setup [setting] [value]` | View and change settings | Admin |
| `.cryptosetup [list\|add\|paypal\|remove]` | Manage official payment methods | Admin |
| `.setpurgechannel <#channel> [image] [interval]` | Clear a channel on a schedule (default weekly) | Admin |
| `.purgeinterval <#channel> <12h\|3d\|1w>` | Change the schedule | Admin |
| `.removepurgechannel <#channel>` | Stop auto purging | Admin |
| `.purgechannels` | List schedules and errors | Admin |
| `.rolecheck [user]` | Show someone's permission level | Everyone |

</details>

<details>
<summary><b>ℹ️ Info and fun (14)</b></summary>
<br>

| Command | What it does | Level |
|---|---|---|
| `.help [command]` | Show commands | Everyone |
| `.serverinfo` | Server details | Everyone |
| `.userinfo [user]` | User details | Everyone |
| `.roleinfo <role>` | Role details | Everyone |
| `.channelinfo [channel]` | Channel details | Everyone |
| `.membercount` | Humans and bots | Everyone |
| `.avatar [user]` | Full-size avatar | Everyone |
| `.banner [user]` | Full-size profile banner | Everyone |
| `.botinfo` | Uptime, memory and latency | Everyone |
| `.ping` | Response time | Everyone |
| `.coinflip` | Flip a coin | Everyone |
| `.choose <a> \| <b>` | Pick one at random | Everyone |
| `.tos [channel]` | Post the Terms of Service panel | Staff |
| `.tosadvanced [channel]` | Post the full Terms of Service panel | Staff |

</details>

---

## 🔧 Configuration

Secrets and server-specific IDs go in `.env`. Only `BOT_TOKEN` is needed to start.

| Variable | Used for |
|---|---|
| `BOT_TOKEN` | **Required.** Logging in to Discord |
| `CLIENT_ID` | Fallback application ID for slash command registration |
| `GUILD_ID` | Register slash commands to one server instantly (good for testing) |
| `LOG_CHANNEL_ID` | Default log channel |
| `CUSTOMER_ROLE_ID` | Role given by `.done` (required for that command) |

<details>
<summary><b>Email receipts</b></summary>
<br>

| Variable | Used for |
|---|---|
| `EMAIL_USER` | The address receipts are sent from |
| `EMAIL_PASS` | Its password. For Gmail, use an [app password](https://myaccount.google.com/apppasswords). |

</details>

<details>
<summary><b>Ticket transcripts as web links</b></summary>
<br>

| Variable | Used for |
|---|---|
| `TRANSCRIPT_URL` | Public address of the bot's built-in web server |
| `TRANSCRIPT_PORT` | Port it listens on |
| `TRANSCRIPT_RETENTION_DAYS` | Delete transcripts after this many days |
| `TRANSCRIPT_WORKER_URL` | Alternative: an external Cloudflare Worker (code not included) |
| `TRANSCRIPT_WORKER_KEY` | Upload key for that Worker |

</details>

<details>
<summary><b>Appearance</b></summary>
<br>

| Variable | Used for |
|---|---|
| `SLOT_INFO_CHANNEL_IDS` | Channels linked in the slot pricing post, comma-separated |
| `SLOT_PRICING_IMAGE_URL` | Image on the slot pricing post |
| `SLOT_RULES_IMAGE_URL` | Image on the slot rules post |
| `PURGE_EMOJI_YES` | Custom emoji for auto purge notices |
| `PURGE_EMOJI_LOADING` | Custom emoji for auto purge notices |
| `PURGE_EMOJI_TIMER` | Custom emoji for auto purge notices |

</details>

See [.env.example](.env.example) for the full list.

---

## 🌐 Web dashboard

Optional. It lets server admins change bot settings in a browser, and runs on Cloudflare Workers with a D1 database.

```mermaid
flowchart LR
    A[Admin in browser] <--> B[Cloudflare Worker]
    B <--> C[(D1 database)]
    D[Discord bot] <-- syncs every 60s --> B
```

<details>
<summary><b>Show deployment steps</b></summary>
<br>

1. Log in to Cloudflare:

   ```bash
   cd cloudflare
   npx wrangler login
   ```

2. Create the database:

   ```bash
   npx wrangler d1 create dragonsky-dashboard
   ```

3. In `wrangler.jsonc`, replace `YOUR_D1_DATABASE_ID` with the ID from step 2, and `YOUR_DISCORD_CLIENT_ID` with your application ID.

4. Set up the tables:

   ```bash
   npx wrangler d1 migrations apply dragonsky-dashboard --remote
   ```

5. Deploy:

   ```bash
   npx wrangler deploy
   ```

6. Add two secrets. Make up any long random string for `DASHBOARD_BOT_SECRET`.

   ```bash
   npx wrangler secret put DISCORD_CLIENT_SECRET
   npx wrangler secret put DASHBOARD_BOT_SECRET
   ```

7. In the Discord Developer Portal, under **OAuth2**, add the redirect `https://YOUR-WORKER-URL/oauth/callback`.

8. Add these to the bot's `.env`, then restart it:

   ```env
   DASHBOARD_WORKER_URL=https://YOUR-WORKER-URL
   DASHBOARD_BOT_SECRET=the_same_string_as_step_6
   ```

Before going public, replace the placeholder contact details (`contact@example.com` and `discord.gg/your-invite`) in `cloudflare/public/index.html` and `cloudflare/public/privacy.html`.

</details>

---

## 📁 Project structure

```text
.
├── index.js          # Entry point
├── commands/         # Commands, grouped by category
├── slashcommands/    # Dedicated slash commands
├── events/           # Discord event listeners
├── handlers/         # Command, event and interaction loaders
├── interactions/     # Buttons, menus and forms
├── utils/            # Shared logic: tickets, giveaways, payments...
├── cloudflare/       # Web dashboard
├── data/             # Created by the bot, ignored by git
└── tests/            # Test suite
```

---

## 🩺 Troubleshooting

| Problem | Fix |
|---|---|
| `No valid bot token found` | Check that `.env` exists and `BOT_TOKEN` is filled in. |
| `Login failed` | Your token is wrong or was reset. Copy a new one from the Developer Portal. |
| Bot is online but ignores commands | Turn on **Message Content Intent**. |
| No welcome messages or auto role | Turn on **Server Members Intent** and check your `.setup` settings. |
| Slash commands do not appear | Invite the bot with `applications.commands`. Set `GUILD_ID` for instant registration. |
| Cannot ban, kick or assign roles | Move the bot's role above the roles it needs to manage. |
| `.done` asks for `CUSTOMER_ROLE_ID` | Add it to `.env` and restart the bot. |

---

## 🧪 Tests

```bash
node --test tests/*.test.cjs
```

One test currently fails: the website's command list is missing `purgeinterval`.

---

## 🔒 Security

- `.env` and `data/` are listed in `.gitignore`. Keep them out of your repository.
- If a token or key is ever exposed, reset it immediately.
- The bot only ever needs **public** wallet addresses. Never give it a seed phrase or private key.

---

<div align="center">

If this project helped you, consider giving it a ⭐

</div>
