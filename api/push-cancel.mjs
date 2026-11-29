export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const qstashToken = process.env.QSTASH_TOKEN || '';
  if (!qstashToken) {
    return res.status(200).json({ ok: true });
  }

  try {
    const { messageId } = req.body || {};
    if (!messageId || typeof messageId !== 'string') {
      return res.status(200).json({ ok: true });
    }

    await fetch(`https://qstash.upstash.io/v2/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${qstashToken}` },
    });

    return res.status(200).json({ ok: true });
  } catch {
    return res.status(200).json({ ok: false });
  }
}
