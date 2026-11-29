import webpush from 'web-push';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const secret = process.env.PUSH_INTERNAL_SECRET;
  if (secret && req.headers['x-push-secret'] !== secret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:support@iron-muscle.app';

  if (!publicKey || !privateKey) {
    return res.status(503).json({ error: 'VAPID keys are not configured.' });
  }

  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    const { subscription, title, body, tag } = req.body || {};
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Missing push subscription.' });
    }

    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title: String(title || 'IRON MUSCLE'),
        body: String(body || ''),
        tag: String(tag || 'iron-rest-complete'),
      })
    );

    return res.status(200).json({ ok: true });
  } catch (error) {
    const statusCode = error?.statusCode || 500;
    return res.status(statusCode).json({ error: error?.message || 'Push delivery failed' });
  }
}
