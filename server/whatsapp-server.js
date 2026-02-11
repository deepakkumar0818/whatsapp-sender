/**
 * WhatsApp Web.js server – run with: npm run wa
 * Serves: GET /status (ready, qrDataUrl), POST /send (number, message)
 */
const http = require('http');
const { Client, LocalAuth } = require('whatsapp-web.js');
const QRCode = require('qrcode');
const qrcodeTerminal = require('qrcode-terminal');

const PORT = Number(process.env.WA_SERVER_PORT) || 3001;

let client = null;
let state = { ready: false, qrDataUrl: null };
const incomingMessages = [];
const mediaStore = new Map();

function toChatId(number) {
  const digits = String(number).replace(/\D/g, '');
  const normalized = digits.startsWith('0') ? digits.slice(1) : digits;
  const withCountry = normalized.length === 10 ? '91' + normalized : normalized;
  return withCountry + '@c.us';
}

async function initClient() {
  client = new Client({
    authStrategy: new LocalAuth({ dataPath: '.wwebjs_auth' }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--disable-gpu',
      ],
    },
  });

  client.on('qr', async (qr) => {
    state.ready = false;
    try {
      state.qrDataUrl = await QRCode.toDataURL(qr);
      qrcodeTerminal.generate(qr, { small: true });
      console.log('Scan the QR above with WhatsApp (Linked Devices), or use the QR in the browser.');
    } catch (e) {
      state.qrDataUrl = null;
    }
  });

  client.on('ready', () => {
    state.ready = true;
    state.qrDataUrl = null;
    console.log('WhatsApp client is ready.');
  });

  client.on('auth_failure', (msg) => {
    console.error('Auth failure:', msg);
    state.ready = false;
  });

  client.on('disconnected', (reason) => {
    state.ready = false;
    console.log('Disconnected:', reason);
  });

  async function pushIncomingMessage(msg) {
    try {
      if (msg.fromMe) return;
      const fromRaw = typeof msg.from === 'string' ? msg.from : (msg.from?.id || msg.from?.number || msg.from?.toString?.() || '');
      const from = String(fromRaw).replace('@c.us', '').replace('@g.us', '');
      const author = msg.author ? String(msg.author).replace('@c.us', '') : undefined;
      const body = (typeof msg.body === 'string' ? msg.body : '') || '';
      const entry = {
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        from: from || 'unknown',
        author,
        body: body || '(no text)',
        timestamp: new Date().toISOString(),
        isGroup: String(fromRaw).endsWith('@g.us'),
      };
      if (msg.hasMedia) {
        try {
          const media = await msg.downloadMedia();
          if (media && media.data) {
            const mediaId = entry.id;
            mediaStore.set(mediaId, {
              mimetype: media.mimetype || 'application/octet-stream',
              data: media.data,
              filename: media.filename || (media.mimetype ? `file.${media.mimetype.split('/')[1]}` : 'file'),
            });
            entry.mediaId = mediaId;
            entry.mediaType = msg.type || (media.mimetype && media.mimetype.startsWith('image/') ? 'image' : media.mimetype && media.mimetype.startsWith('video/') ? 'video' : media.mimetype && media.mimetype.startsWith('audio/') ? 'audio' : 'document');
            entry.mediaFilename = media.filename;
          }
        } catch (mediaErr) {
          console.error('Error downloading media:', mediaErr);
          entry.body = (entry.body + ' [attachment failed to download]').trim();
        }
      }
      incomingMessages.unshift(entry);
      console.log('[Incoming]', entry.from, entry.mediaId ? '+ attachment' : '', ':', entry.body.substring(0, 50));
    } catch (e) {
      console.error('Error saving incoming message:', e);
    }
  }

  client.on('message', pushIncomingMessage);
  client.on('message_create', pushIncomingMessage);

  await client.initialize();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method;

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.writeHead(204);
    res.end();
    return;
  }

  if (path === '/status' && method === 'GET') {
    res.writeHead(200);
    res.end(JSON.stringify({ ready: state.ready, qrDataUrl: state.qrDataUrl }));
    return;
  }

  if (path === '/messages' && method === 'GET') {
    res.writeHead(200);
    res.end(JSON.stringify({ messages: incomingMessages }));
    return;
  }

  if (path === '/media' && method === 'GET') {
    const id = url.searchParams.get('id');
    if (!id || !mediaStore.has(id)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const item = mediaStore.get(id);
    const buf = Buffer.from(item.data, 'base64');
    res.setHeader('Content-Type', item.mimetype);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(item.filename || 'file')}"`);
    res.writeHead(200);
    res.end(buf);
    return;
  }

  if (path === '/logout' && (method === 'POST' || method === 'GET')) {
    try {
      if (client) {
        try {
          await client.logout();
        } catch (e) {
          console.warn('Logout:', e.message);
        }
        try {
          await client.destroy();
        } catch (e) {
          console.warn('Destroy:', e.message);
        }
        client = null;
      }
      state.ready = false;
      state.qrDataUrl = null;
      initClient().catch((e) => console.error('Reinit after logout:', e));
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(500);
      res.end(JSON.stringify({ ok: false, error: String(e.message) }));
    }
    return;
  }

  if (path === '/send' && method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const { number, message } = JSON.parse(body || '{}');
      if (!number || !message) {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: 'number and message required' }));
        return;
      }
      if (!state.ready || !client) {
        res.writeHead(503);
        res.end(JSON.stringify({ ok: false, error: 'WhatsApp not ready' }));
        return;
      }
      const chatId = toChatId(number);
      await client.sendMessage(chatId, message);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      const errMsg = String(e && e.message);
      if (errMsg.includes('detached') || errMsg.includes('Target closed') || errMsg.includes('Session closed')) {
        state.ready = false;
        res.writeHead(503);
        res.end(JSON.stringify({
          ok: false,
          error: 'WhatsApp session expired or browser closed. Restart the server (stop and run "npm run wa" again) and scan the QR code to reconnect.',
        }));
      } else {
        res.writeHead(500);
        res.end(JSON.stringify({ ok: false, error: errMsg || 'Send failed' }));
      }
    }
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
});

initClient().catch((e) => {
  console.error('Failed to init WhatsApp client:', e);
});

server.listen(PORT, () => {
  console.log(`WhatsApp server running at http://localhost:${PORT}`);
});
