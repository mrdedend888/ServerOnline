'use strict';

const express = require('express');
const mineflayer = require('mineflayer');
const fs = require('node:fs');
const path = require('node:path');

const CONFIG_PATH = path.join(__dirname, 'settings.json');
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const app = express();
const PORT = Number(process.env.PORT || config.dashboard?.port || 5000);

let bot = null;
let reconnectTimer = null;
let connectTimer = null;
let shuttingDown = false;
let reconnectAttempts = 0;
let connectedAt = null;
let lastDisconnect = null;
let lastError = null;
let sessionCount = 0;
let isConnecting = false;

const startedAt = Date.now();
const state = {
  status: 'starting',
  username: process.env.BOT_USERNAME || config['bot-account']?.username || '',
  server: `${config.server?.ip || 'unset'}:${config.server?.port || 25565}`,
  version: null,
  dimension: null,
  position: null
};

function log(level, message, extra) {
  const suffix = extra === undefined ? '' : ` ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`;
  console.log(`[${new Date().toISOString()}] [${level}] ${message}${suffix}`);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function validateConfig() {
  const username = state.username;
  if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) {
    throw new Error(`Invalid Minecraft username "${username}". Use 1-16 letters, numbers, or underscores only; no spaces.`);
  }
  if (!config.server?.ip || String(config.server.ip).toLowerCase().includes('your.server.ip') || String(config.server.ip).toLowerCase().startsWith('your_')) {
    throw new Error('Set server.ip in settings.json before starting the bot.');
  }
  const port = Number(config.server.port || 25565);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('server.port must be an integer between 1 and 65535.');
  }
  const auth = String(config['bot-account']?.type || 'offline').toLowerCase();
  if (!['offline', 'microsoft'].includes(auth)) {
    throw new Error('bot-account.type must be "offline" or "microsoft".');
  }
}

function currentStatus() {
  const entity = bot?.entity;
  const position = entity?.position;
  return {
    status: state.status,
    connected: Boolean(bot && bot.player && entity),
    username: state.username,
    server: state.server,
    version: state.version,
    dimension: state.dimension,
    position: position ? { x: Number(position.x.toFixed(2)), y: Number(position.y.toFixed(2)), z: Number(position.z.toFixed(2)) } : null,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    sessionSeconds: connectedAt ? Math.floor((Date.now() - connectedAt) / 1000) : 0,
    sessionCount,
    reconnectAttempts,
    lastDisconnect,
    lastError,
    memoryMb: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1))
  };
}

app.disable('x-powered-by');
app.get('/ping', (_req, res) => res.status(200).type('text').send('pong'));
app.get('/health', (_req, res) => {
  const data = currentStatus();
  res.status(data.connected ? 200 : 503).json(data);
});
app.get('/api/status', (_req, res) => res.json(currentStatus()));
app.get('/', (_req, res) => {
  const safeName = escapeHtml(config.name || 'Minecraft AFK Bot');
  const safeServer = escapeHtml(state.server);
  res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeName}</title>
<style>
:root{color-scheme:dark;--bg:#090b14;--panel:#121626;--line:#252c43;--muted:#98a2b9;--accent:#a78bfa;--green:#4ade80;--red:#fb7185}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at top,#211744 0%,var(--bg) 55%);font:15px/1.5 system-ui,Segoe UI,sans-serif;color:#f8fafc;display:grid;place-items:center;padding:24px}
main{width:min(100%,720px)}h1{font-size:clamp(25px,5vw,38px);margin:0 0 6px}.sub{color:var(--muted);margin:0 0 24px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px}.card{background:rgba(18,22,38,.92);border:1px solid var(--line);border-radius:16px;padding:19px;min-height:105px}.label{font-size:11px;text-transform:uppercase;letter-spacing:.12em;color:var(--muted);margin-bottom:8px}.value{font-size:19px;font-weight:700;overflow-wrap:anywhere}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--red);margin-right:8px}.dot.on{background:var(--green);box-shadow:0 0 12px #4ade8077}.note{margin-top:18px;padding:15px;border:1px solid var(--line);border-radius:12px;color:var(--muted);background:#0d1120}.small{font-size:12px;color:var(--muted);margin-top:18px}
</style></head><body><main><h1>${safeName}</h1><p class="sub">Minecraft connection monitor</p><section class="grid">
<div class="card"><div class="label">Connection</div><div class="value"><span id="dot" class="dot"></span><span id="status">Loading</span></div></div>
<div class="card"><div class="label">Minecraft account</div><div class="value" id="username">${escapeHtml(state.username)}</div></div>
<div class="card"><div class="label">Target server</div><div class="value">${safeServer}</div></div>
<div class="card"><div class="label">Minecraft version</div><div class="value" id="version">Detecting…</div></div>
<div class="card"><div class="label">Current session</div><div class="value" id="session">0s</div></div>
<div class="card"><div class="label">Reconnect attempts</div><div class="value" id="attempts">0</div></div>
<div class="card"><div class="label">Position</div><div class="value" id="position">Not spawned</div></div>
<div class="card"><div class="label">Sessions started</div><div class="value" id="sessions">0</div></div>
</section><div class="note" id="message">Waiting for bot status…</div><p class="small">Refreshes automatically every 5 seconds. This dashboard reports the bot process; it cannot keep a hosting provider's game server powered on.</p></main>
<script>
const $=id=>document.getElementById(id);const duration=s=>{s=Math.max(0,Number(s)||0);const h=Math.floor(s/3600),m=Math.floor(s%3600/60),sec=s%60;return h ? h+'h '+m+'m '+sec+'s' : (m ? m+'m '+sec+'s' : sec+'s')};
async function refresh(){try{const r=await fetch('/api/status',{cache:'no-store'});const d=await r.json();$('dot').className='dot'+(d.connected?' on':'');$('status').textContent=d.connected?'Online':'Disconnected';$('username').textContent=d.username;$('version').textContent=d.version||'Not negotiated';$('session').textContent=duration(d.sessionSeconds);$('attempts').textContent=d.reconnectAttempts;$('sessions').textContent=d.sessionCount;$('position').textContent=d.position? (d.position.x+', '+d.position.y+', '+d.position.z) : 'Not spawned';$('message').textContent=d.connected?'Bot is connected to the configured Minecraft server.':(d.lastError||d.lastDisconnect||'Bot is waiting or reconnecting.');}catch(e){$('status').textContent='Dashboard error';$('message').textContent=e.message;}}refresh();setInterval(refresh,5000);
</script></body></html>`);
});

function clearReconnectTimer() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
}

function clearConnectTimer() {
  if (connectTimer) clearTimeout(connectTimer);
  connectTimer = null;
}

function disconnectCurrentBot() {
  clearConnectTimer();
  if (!bot) return;
  const oldBot = bot;
  bot = null;
  try { oldBot.removeAllListeners(); oldBot.quit('Reconnecting'); } catch (_) {
    try { oldBot.end(); } catch (_) { /* already closed */ }
  }
}

function reconnectDelay() {
  const base = Math.max(3000, Number(config.utils?.['auto-reconnect-delay'] || 15000));
  const max = Math.max(base, Number(config.utils?.['max-reconnect-delay'] || 120000));
  return Math.min(base * (2 ** Math.min(reconnectAttempts, 6)), max);
}

function scheduleReconnect(reason) {
  if (shuttingDown || config.utils?.['auto-reconnect'] === false || reconnectTimer) return;
  state.status = 'reconnecting';
  lastDisconnect = reason || lastDisconnect || 'Connection closed';
  reconnectAttempts += 1;
  const delay = reconnectDelay();
  log('WARN', `Reconnect attempt ${reconnectAttempts} scheduled in ${Math.ceil(delay / 1000)}s`, lastDisconnect);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectBot();
  }, delay);
}

function connectBot() {
  if (shuttingDown || isConnecting || (bot && state.status === 'online')) return;
  clearReconnectTimer();
  disconnectCurrentBot();
  isConnecting = true;
  state.status = 'connecting';

  const username = process.env.BOT_USERNAME || config['bot-account'].username;
  const password = process.env.BOT_PASSWORD || config['bot-account'].password || undefined;
  const auth = String(config['bot-account'].type || 'offline').toLowerCase();
  const configuredVersion = String(config.server.version || '').trim();

  log('INFO', `Connecting ${username} to ${state.server}`);
  try {
    const options = {
      host: config.server.ip,
      port: Number(config.server.port || 25565),
      username,
      auth,
      version: configuredVersion || false,
      hideErrors: false,
      checkTimeoutInterval: 30000,
      closeTimeout: 5000
    };
    if (password) options.password = password;
    bot = mineflayer.createBot(options);
    const thisBot = bot;
    let spawned = false;

    connectTimer = setTimeout(() => {
      if (!spawned && bot === thisBot) {
        lastError = 'Login timed out before the player spawned.';
        log('ERROR', lastError);
        try { thisBot.end(); } catch (_) { /* ignore */ }
      }
    }, Number(config.server?.['connect-timeout-ms'] || 90000));

    thisBot.once('login', () => {
      log('INFO', `Login accepted. Protocol version: ${thisBot.version || 'unknown'}`);
      state.version = thisBot.version || null;
    });

    thisBot.once('spawn', () => {
      if (bot !== thisBot) return;
      spawned = true;
      isConnecting = false;
      clearConnectTimer();
      state.status = 'online';
      state.version = thisBot.version || null;
      state.dimension = thisBot.game?.dimension || null;
      connectedAt = Date.now();
      sessionCount += 1;
      reconnectAttempts = 0;
      lastDisconnect = null;
      lastError = null;
      log('SUCCESS', `Spawned successfully as ${username} (Minecraft ${state.version || 'auto'})`);

      thisBot.on('move', () => {
        if (thisBot.entity?.position) {
          const p = thisBot.entity.position;
          state.position = { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)), z: Number(p.z.toFixed(2)) };
        }
      });

      if (config.utils?.['chat-log']) {
        thisBot.on('messagestr', message => log('CHAT', message));
      }

      const authPassword = process.env.BOT_AUTH_PASSWORD || config.utils?.['auto-auth']?.password;
      if (config.utils?.['auto-auth']?.enabled && authPassword) {
        let authSent = false;
        const sendAuth = command => {
          if (authSent || bot !== thisBot || state.status !== 'online') return;
          authSent = true;
          thisBot.chat(command);
          log('INFO', 'Sent configured server authentication command.');
        };
        thisBot.on('messagestr', message => {
          const lower = String(message).toLowerCase();
          if (/\/(register|reg)\b|register.*password/.test(lower)) sendAuth(`/register ${authPassword} ${authPassword}`);
          else if (/\/(login|l)\b|log in|please login/.test(lower)) sendAuth(`/login ${authPassword}`);
        });
        const authFallback = setTimeout(() => {
          if (!authSent && bot === thisBot && state.status === 'online' && config.utils?.['auto-auth']?.fallbackLogin) {
            sendAuth(`/login ${authPassword}`);
          }
        }, 12000);
        thisBot.once('end', () => clearTimeout(authFallback));
      }

      // Optional minimal idle action. Movement automation is deliberately not enabled by default.
      if (config.utils?.['anti-afk']?.enabled && config.utils?.['anti-afk']?.swing-arm) {
        const interval = Math.max(30000, Number(config.utils['anti-afk'].interval || 120000));
        const timer = setInterval(() => {
          if (bot !== thisBot || state.status !== 'online') return clearInterval(timer);
          try { thisBot.swingArm(); } catch (error) { log('WARN', 'Idle action failed', error.message); }
        }, interval);
        thisBot.once('end', () => clearInterval(timer));
      }
    });

    thisBot.on('kicked', reason => {
      const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
      lastDisconnect = `Kicked: ${text}`;
      log('WARN', lastDisconnect);
      if (bot === thisBot) state.status = 'disconnected';
    });

    thisBot.on('error', error => {
      lastError = error?.message || String(error);
      log('ERROR', lastError);
    });

    thisBot.once('end', reason => {
      if (bot !== thisBot) return;
      clearConnectTimer();
      bot = null;
      isConnecting = false;
      state.status = 'disconnected';
      connectedAt = null;
      const reasonText = reason ? String(reason) : 'Connection ended';
      lastDisconnect = reasonText;
      log('WARN', `Disconnected: ${reasonText}`);
      scheduleReconnect(reasonText);
    });
  } catch (error) {
    isConnecting = false;
    bot = null;
    lastError = error?.stack || error?.message || String(error);
    log('ERROR', 'Could not create Minecraft client', lastError);
    scheduleReconnect(error.message);
  }
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  state.status = 'stopping';
  log('INFO', `${signal} received; closing bot cleanly.`);
  clearReconnectTimer();
  clearConnectTimer();
  disconnectCurrentBot();
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', reason => {
  lastError = reason?.stack || String(reason);
  log('ERROR', 'Unhandled promise rejection', lastError);
});
process.on('uncaughtException', error => {
  lastError = error?.stack || error.message;
  log('FATAL', 'Uncaught exception', lastError);
  shutdown('uncaughtException');
});

try {
  validateConfig();
  const server = app.listen(PORT, '0.0.0.0', () => log('INFO', `Dashboard listening on port ${PORT}`));
  server.on('error', error => log('ERROR', 'Dashboard server error', error.message));
  log('INFO', `Target: ${state.server}; account: ${state.username}; auth: ${config['bot-account'].type || 'offline'}`);
  connectBot();
} catch (error) {
  log('FATAL', error.message);
  process.exitCode = 1;
}
