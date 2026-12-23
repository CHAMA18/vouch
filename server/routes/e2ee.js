import crypto from 'node:crypto';
import { one, all, run, insert } from '../db.js';
import { HttpError } from '../errors.js';
import { enforceRateLimit } from '../services/core.js';

const nowIso = () => new Date().toISOString();

function validJwk(jwk) {
  return Boolean(
    jwk && typeof jwk === 'object'
    && jwk.kty === 'EC' && jwk.crv === 'P-256'
    && typeof jwk.x === 'string' && /^[A-Za-z0-9_-]{40,100}$/.test(jwk.x)
    && typeof jwk.y === 'string' && /^[A-Za-z0-9_-]{40,100}$/.test(jwk.y)
    && !jwk.d
  );
}

function publicJwk(jwk) {
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

function fingerprintOf(ecdh, ecdsa) {
  const canonical = `vouch-e2ee-pub-v1|ecdh|${ecdh.crv}|${ecdh.x}|${ecdh.y}|ecdsa|${ecdsa.crv}|${ecdsa.x}|${ecdsa.y}`;
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function devicePayload(row) {
  return {
    userId: row.user_id,
    deviceId: row.device_id,
    label: row.label || '',
    ecdhPublicJwk: row.ecdh_public_jwk,
    ecdsaPublicJwk: row.ecdsa_public_jwk,
    fingerprint: row.fingerprint,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at || null,
  };
}

// Public key directory for end-to-end encrypted deal chat.
// Private keys never leave the user's browser, so the server cannot read message content.
export function registerE2eeRoutes(app, deps) {
  const { asyncRoute, auth } = deps;

  function requirePortalUser(req) {
    if (!['borrower', 'lender'].includes(req.user?.role)) {
      throw new HttpError(403, 'End-to-end encryption keys are available for borrower and lender accounts.');
    }
    return req.user;
  }

  // POST /api/e2ee/keys — register or refresh this browser's public encryption keys.
  app.post('/api/e2ee/keys', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const deviceId = String(req.body?.deviceId || '');
    if (!/^[A-Za-z0-9-]{8,80}$/.test(deviceId)) throw new HttpError(400, 'Device ID is not valid.');
    if (!validJwk(req.body?.ecdhPublicJwk) || !validJwk(req.body?.ecdsaPublicJwk)) {
      throw new HttpError(400, 'Encryption keys are not valid.');
    }
    const ecdh = publicJwk(req.body.ecdhPublicJwk);
    const ecdsa = publicJwk(req.body.ecdsaPublicJwk);
    const fingerprint = fingerprintOf(ecdh, ecdsa);
    const label = String(req.body?.label || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 80);

    const existing = await one(`SELECT * FROM user_key_devices WHERE user_id = ? AND device_id = ?`, [user.id, deviceId]);
    if (existing) {
      if (existing.revoked_at) throw new HttpError(409, 'This device key was revoked. Use a new browser profile to create new keys.');
      if (existing.fingerprint !== fingerprint) {
        throw new HttpError(409, 'This device already has different encryption keys. Clear this site’s data to create new keys.');
      }
      const now = nowIso();
      const nextLabel = label || existing.label || '';
      await run(`UPDATE user_key_devices SET label = ?, last_seen_at = ? WHERE id = ?`, [nextLabel, now, existing.id]);
      return res.json({ key: devicePayload({ ...existing, label: nextLabel, last_seen_at: now }) });
    }

    // Limit new device registrations only. Existing devices refresh their presence on every page load without a limit.
    await enforceRateLimit(req, `e2ee-key-new:${user.id}`, 12, 3600, 'Too many new encryption devices. Try again later.');
    const now = nowIso();
    const id = await insert(
      `INSERT INTO user_key_devices (user_id, device_id, label, ecdh_public_jwk, ecdsa_public_jwk, fingerprint, created_at, last_seen_at)
       VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?)`,
      [user.id, deviceId, label, JSON.stringify(ecdh), JSON.stringify(ecdsa), fingerprint, now, now]
    );
    const row = await one(`SELECT * FROM user_key_devices WHERE id = ?`, [id]);
    res.status(201).json({ key: devicePayload(row) });
  }));

  // GET /api/e2ee/keys?userIds=1,2 — public keys for the signed-in user and the people they chat with.
  app.get('/api/e2ee/keys', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const requested = String(req.query.userIds || '')
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0);
    const ids = [...new Set([user.id, ...requested])].slice(0, 12);
    const placeholders = ids.map(() => '?').join(',');
    const rows = await all(
      `SELECT * FROM user_key_devices WHERE user_id IN (${placeholders}) ORDER BY user_id ASC, created_at ASC`,
      ids
    );
    res.json({ keys: rows.map(devicePayload) });
  }));

  // DELETE /api/e2ee/keys/:deviceId — revoke this browser's device key. New messages stop using it.
  app.delete('/api/e2ee/keys/:deviceId', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const deviceId = String(req.params.deviceId || '');
    const existing = await one(`SELECT * FROM user_key_devices WHERE user_id = ? AND device_id = ?`, [user.id, deviceId]);
    if (!existing) throw new HttpError(404, 'Device key not found.');
    if (!existing.revoked_at) await run(`UPDATE user_key_devices SET revoked_at = ? WHERE id = ?`, [nowIso(), existing.id]);
    res.json({ ok: true });
  }));
}
