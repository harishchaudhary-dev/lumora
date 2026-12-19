// Small fixed-window limiter (swap for Redis/Cloudflare when running several servers).
export function rateLimit({ max, message, key = req => req.ip }) {
  const hits = new Map();
  setInterval(() => hits.clear(), 60_000).unref();
  return (req, res, next) => {
    const k = key(req);
    const n = (hits.get(k) || 0) + 1;
    hits.set(k, n);
    if (n > max) return res.status(429).json({ error: message });
    next();
  };
}
