const express = require('express');
const { ImapFlow } = require('imapflow');

const app = express();
app.use(express.json({ limit: '32kb' }));

const API_KEY = process.env.API_KEY || '';
const PORT = parseInt(process.env.PORT || '3000', 10);
const MAILBOXES = (process.env.IMAP_MAILBOXES || 'INBOX,INBOX.Sent')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function imapConfig() {
  return {
    host: process.env.IMAP_HOST,
    port: parseInt(process.env.IMAP_PORT || '993', 10),
    secure: process.env.IMAP_SECURE !== 'false',
    auth: {
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
    },
    logger: false,
  };
}

function requireConfig() {
  const missing = ['IMAP_HOST', 'IMAP_USER', 'IMAP_PASS', 'API_KEY'].filter(
    (k) => !process.env[k]
  );
  if (missing.length) {
    throw new Error(`Missing env: ${missing.join(', ')}`);
  }
}

async function searchDomains(domains) {
  const client = new ImapFlow(imapConfig());
  const matches = [];

  await client.connect();
  try {
    for (const mailbox of MAILBOXES) {
      const lock = await client.getMailboxLock(mailbox);
      try {
        for (const domain of domains) {
          const needle = '@' + domain;
          const uids = await client.search({ body: needle }, { uid: true });
          if (uids && uids.length > 0) {
            matches.push({
              domain,
              mailbox,
              uid: uids[0],
            });
          }
        }
      } finally {
        lock.release();
      }
    }
  } finally {
    await client.logout();
  }

  const uniqueDomains = [...new Set(matches.map((m) => m.domain))];
  return {
    found: uniqueDomains.length > 0,
    matchedDomains: uniqueDomains,
    matches,
  };
}

function auth(req, res, next) {
  const key = req.headers['x-api-key'];
  if (!API_KEY || key !== API_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/search', auth, async (req, res) => {
  try {
    const raw = req.body?.domains;
    const domains = [...new Set(
      (Array.isArray(raw) ? raw : [])
        .map((d) => String(d).trim().toLowerCase())
        .filter(Boolean)
    )];

    if (!domains.length) {
      return res.status(400).json({ error: 'domains array required' });
    }

    const result = await searchDomains(domains);
    res.json(result);
  } catch (err) {
    console.error('IMAP search error:', err.message);
    res.status(500).json({ error: err.message || 'IMAP search failed' });
  }
});

requireConfig();
app.listen(PORT, () => {
  console.log(`IMAP search proxy listening on :${PORT}`);
  console.log(`Mailboxes: ${MAILBOXES.join(', ')}`);
});
