# CrimeMC 24/7 Connection Bot

A Mineflayer-based Minecraft client with a web status dashboard, configurable server authentication, and controlled reconnect handling. Automated movement is disabled by default to avoid conflicting movement loops.

> **Important:** This bot cannot power on or keep an Aternos server running after Aternos stops it. Use it only where automated client connections are allowed by your host and server rules. Do not use it to bypass a host's AFK/idle restrictions.

## Requirements

- Node.js 20 or newer
- npm
- A Minecraft server that accepts the selected account/authentication mode
- A Minecraft protocol version supported by the installed Mineflayer release

The supplied project used Mineflayer 4.34.0, minecraft-data 3.103.0, and Express 4.18.1. These versions are pinned instead of using `latest`, avoiding unpredictable upgrades. Pinning does **not** guarantee support for every newer Minecraft release. If the server uses a protocol newer than this Mineflayer release supports, use a Mineflayer release that explicitly supports that protocol.

## Setup

1. Extract the ZIP and open the folder in a terminal.
2. Install dependencies:

   ```bash
   npm ci
   ```

3. Edit `settings.json`:
   - `bot-account.username`: 1-16 characters, letters/numbers/underscore only. `ServerOnline` is valid; `Server Online` is not.
   - `bot-account.type`: `offline` for an offline-mode server, or `microsoft` for a Microsoft-authenticated account.
   - `server.ip`: your actual Minecraft server address, without `https://` or a web URL.
   - `server.port`: the Minecraft port shown by your host.
   - `server.version`: leave blank for protocol auto-detection. Set it only if you know the exact supported version string.
4. Start:

   ```bash
   npm start
   ```

5. Dashboard: `http://localhost:5000`. `/ping` returns `pong`; `/api/status` returns JSON; `/health` returns HTTP 200 while connected and 503 while disconnected/reconnecting.

## Authentication

For an offline-mode server, keep `bot-account.type` as `offline`. If the server uses `/login` or `/register`, set `utils.auto-auth.enabled` to `true` and configure `utils.auto-auth.password`. Keep `fallbackLogin` false unless your login plugin requires an unconditional `/login` command.

For Microsoft authentication, set `bot-account.type` to `microsoft`. Mineflayer may request interactive device-code authentication on first use; complete it in the process logs. Never publish account credentials or session files.

## Initial movement settings

Keep the defaults while diagnosing the reported invalid movement packet. No pathfinder, circle walking, random jumping, forced sneak, or periodic movement is enabled. Mineflayer handles protocol keep-alives itself. If the server still reports `Invalid move player packet received`, collect the complete bot-side and server-side logs; do not enable more movement features as a guess.

## Environment variables

Optional overrides: `BOT_USERNAME`, `BOT_PASSWORD`, `BOT_AUTH_PASSWORD`, and `PORT`. Configure these in your shell or hosting provider's environment-variable settings. `.env.example` is a reference only; this app does not automatically load `.env`.

## Deployment notes

Use Node.js 20+, start command `npm start`, and a host that allows persistent outbound TCP connections to the Minecraft server. An HTTP ping monitor can check the dashboard, but cannot guarantee that a sleeping/free web service or the Minecraft host stays awake. A 24/7 connection also requires a host that permits persistent Minecraft connections.

## Troubleshooting

- **Invalid username:** use only `A-Z`, `a-z`, `0-9`, `_`; maximum 16 characters.
- **Connection timeout:** verify IP, port, server state, firewall, and external-connection permissions.
- **Unsupported protocol/version:** use a Mineflayer version that explicitly supports the server protocol. The `version` setting cannot add protocol support.
- **`Invalid move player packet received`:** this edition sends no automated movement by default. Check that no second bot process is running and compare the bot's complete console output with the server log at the same timestamp. Protocol incompatibility or proxy packet handling can also cause this.
- **Repeated reconnects:** inspect `lastError` and `lastDisconnect` at `/api/status`; reconnect backoff increases automatically.

## Project files

- `index.js` - bot connection lifecycle and dashboard
- `settings.json` - local configuration
- `package.json` / `package-lock.json` - pinned dependencies
- `.env.example` - optional environment variable names
- `.gitignore` - excludes local dependencies, secrets, and logs

MIT license: see `LICENSE`.
