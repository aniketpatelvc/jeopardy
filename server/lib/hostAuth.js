/*
 * The host passcode. Every route that spends money or changes saved games goes through requireHost.
 * The passcode comes from the HOST_PASSCODE environment variable; without one those routes stay closed.
 */
const { createHash, timingSafeEqual } = require('node:crypto');

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

function createHostAuth({ passcode = () => process.env.HOST_PASSCODE, now = Date.now } = {}) {
  const failures = new Map(); // IP address -> { count, until }
  const digest = text => createHash('sha256').update(String(text)).digest();

  return function requireHost(req, res, next) {
    const expected = (passcode() ?? '').trim(); // Pasting into a settings page easily adds a space
    if (!expected) {
      return res.status(503).json({ error: 'The host passcode is not set up. Add HOST_PASSCODE to the server settings.' });
    }
    for (const [ip, entry] of failures) if (entry.until <= now()) failures.delete(ip);
    const failed = failures.get(req.ip);
    if (failed?.count >= MAX_FAILURES) {
      return res.status(429).json({ error: 'Too many wrong passcodes. Wait 15 minutes and try again.' });
    }
    const given = req.get('x-host-passcode');
    // The browser sends it URI-encoded, because headers cannot carry every character
    let decoded = given ?? '';
    try { decoded = decodeURIComponent(decoded); } catch { /* compare it as it came */ }
    if (given && timingSafeEqual(digest(decoded.trim()), digest(expected))) {
      failures.delete(req.ip);
      return next();
    }
    // Asking without a passcode is how the app finds out it needs one, so only wrong guesses count
    if (given) failures.set(req.ip, { count: (failed?.count ?? 0) + 1, until: failed?.until ?? now() + WINDOW_MS });
    res.status(401).json({ error: given ? 'That passcode is not right.' : 'Enter the host passcode.' });
  };
}

module.exports = { createHostAuth, requireHost: createHostAuth(), MAX_FAILURES };
