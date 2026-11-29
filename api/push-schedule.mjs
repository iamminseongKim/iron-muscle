export default async function handler(req, res) {
  const publicKey = process.env.VAPID_PUBLIC_KEY || '';
  const privateKey = process.env.VAPID_PRIVATE_KEY || '';
  const qstashToken = process.env.QSTASH_TOKEN || '';
  const configured = Boolean(publicKey && privateKey && qstashToken);

  if (req.method === 'GET') {
    return res.status(200).json({ configured, publicKey: configured ? publicKey : null });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!configured) {
    return res.status(503).json({ error: 'Web Push is not configured on this server.' });
  }

  try {
    const { subscription, title, body, delaySeconds } = req.body || {};
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Missing push subscription.' });
    }

    const delay = Math.max(1, Math.min(3600, Math.round(Number(delaySeconds) || 60)));
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (!host) {
      return res.status(400).json({ error: 'Missing host header.' });
    }

    const targetUrl = `${proto}://${host}/api/push-send`;
    const headers = {
      Authorization: `Bearer ${qstashToken}`,
      'Content-Type': 'application/json',
      'Upstash-Delay': `${delay}s`,
    };
    if (process.env.PUSH_INTERNAL_SECRET) {
      headers['Upstash-Forward-x-push-secret'] = process.env.PUSH_INTERNAL_SECRET;
    }

    const qstashBaseUrl = (process.env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/+$/, '');
    const qstashRes = await fetch(`${qstashBaseUrl}/v2/publish/${encodeURIComponent(targetUrl)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        subscription,
        title: String(title || 'IRON MUSCLE'),
        body: String(body || ''),
        tag: 'iron-rest-complete',
      }),
    });

    if (!qstashRes.ok) {
      const detail = await qstashRes.text();
      return res.status(502).json({ error: 'Failed to schedule push', detail });
    }

    const data = await qstashRes.json();
    return res.status(200).json({ messageId: data.messageId || null });
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Internal error' });
  }
}
