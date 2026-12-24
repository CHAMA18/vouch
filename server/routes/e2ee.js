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

  function requireE2eeUser(req) {
    if (!['borrower', 'lender', 'admin'].includes(req.user?.role)) {
      throw new HttpError(403, 'End-to-end encryption keys are available for signed-in accounts.');
    }
    return req.user;
  }

  // POST /api/e2ee/keys — register or refresh this browser's public encryption keys.
  app.post('/api/e2ee/keys', auth, asyncRoute(async (req, res) => {
    const user = requireE2eeUser(req);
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
    const user = requireE2eeUser(req);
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

  // GET /api/e2ee/support-keys?conversationId=... — key directory for support chat.
  // Portal users get their own devices plus every active admin device.
  // Admins pass a conversation to also get that user's devices, so replies are wrapped for both sides.
  app.get('/api/e2ee/support-keys', auth, asyncRoute(async (req, res) => {
    const user = requireE2eeUser(req);
    let targetUserId = null;
    if (user.role === 'admin') {
      const conversationId = Number(req.query.conversationId);
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        const adminRows = await all(
          `SELECT kd.* FROM user_key_devices kd JOIN users u ON u.id = kd.user_id
           WHERE u.role = 'admin' AND u.suspended_at IS NULL ORDER BY kd.user_id ASC, kd.created_at ASC`
        );
        return res.json({ keys: adminRows.map(devicePayload) });
      }
      const conv = await one(`SELECT user_id FROM support_conversations WHERE id = ?`, [conversationId]);
      if (!conv) throw new HttpError(404, 'Conversation not found.');
      targetUserId = conv.user_id;
    }
    const adminRows = await all(
      `SELECT kd.* FROM user_key_devices kd JOIN users u ON u.id = kd.user_id
       WHERE u.role = 'admin' AND u.suspended_at IS NULL ORDER BY kd.user_id ASC, kd.created_at ASC`
    );
    const otherUserId = user.role === 'admin' ? targetUserId : user.id;
    const otherRows = otherUserId
      ? await all(`SELECT * FROM user_key_devices WHERE user_id = ? ORDER BY created_at ASC`, [otherUserId])
      : [];
    const seen = new Set();
    const keys = [];
    for (const row of [...otherRows, ...adminRows]) {
      const key = `${row.user_id}:${row.device_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(devicePayload(row));
    }
    res.json({ keys });
  }));

  // DELETE /api/e2ee/keys/:deviceId — revoke this browser's device key. New messages stop using it.
  app.delete('/api/e2ee/keys/:deviceId', auth, asyncRoute(async (req, res) => {
    const user = requireE2eeUser(req);
    const deviceId = String(req.params.deviceId || '');
    const existing = await one(`SELECT * FROM user_key_devices WHERE user_id = ? AND device_id = ?`, [user.id, deviceId]);
    if (!existing) throw new HttpError(404, 'Device key not found.');
    if (!existing.revoked_at) await run(`UPDATE user_key_devices SET revoked_at = ? WHERE id = ?`, [nowIso(), existing.id]);
    res.json({ ok: true });
  }));

  function recoveryPayload(row) {
    return {
      deviceId: row.device_id,
      label: 'Recovery key',
      ecdhPublicJwk: row.ecdh_public_jwk,
      ecdsaPublicJwk: row.ecdsa_public_jwk,
      fingerprint: row.fingerprint,
      iterations: row.iterations,
      salt: row.salt,
      iv: row.iv,
      ciphertext: row.ciphertext,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // GET /api/e2ee/recovery — status of this account's encrypted key backup.
  // The server only stores the encrypted private key; the phrase never leaves the browser.
  app.get('/api/e2ee/recovery', auth, asyncRoute(async (req, res) => {
    const user = requireE2eeUser(req);
    const backup = await one(
      `SELECT b.*, kd.ecdh_public_jwk, kd.ecdsa_public_jwk, kd.fingerprint
       FROM e2ee_key_backups b
       JOIN user_key_devices kd ON kd.user_id = b.user_id AND kd.device_id = b.device_id
       WHERE b.user_id = ?`,
      [user.id]
    );
    res.json({ backup: backup ? recoveryPayload(backup) : null });
  }));

  // POST /api/e2ee/recovery — save a recovery key. The private half arrives encrypted with the user's phrase.
  app.post('/api/e2ee/recovery', auth, asyncRoute(async (req, res) => {
    const user = requireE2eeUser(req);
    const deviceId = String(req.body?.deviceId || '');
    if (!/^recovery-[A-Za-z0-9-]{8,64}$/.test(deviceId)) throw new HttpError(400, 'Recovery device ID is not valid.');
    if (!validJwk(req.body?.ecdhPublicJwk) || !validJwk(req.body?.ecdsaPublicJwk)) {
      throw new HttpError(400, 'Recovery keys are not valid.');
    }
    const kdf = String(req.body?.kdf || '');
    const iterations = Number(req.body?.iterations);
    const salt = String(req.body?.salt || '');
    const iv = String(req.body?.iv || '');
    const ciphertext = String(req.body?.ciphertext || '');
    if (kdf !== 'PBKDF2-SHA256' || !Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) {
      throw new HttpError(400, 'Recovery key derivation settings are not valid.');
    }
    if (!/^[A-Za-z0-9+/=]{16,128}$/.test(salt) || !/^[A-Za-z0-9+/=]{12,64}$/.test(iv) || !/^[A-Za-z0-9+/=]{60,8000}$/.test(ciphertext)) {
      throw new HttpError(400, 'Encrypted recovery key is not valid.');
    }
    await enforceRateLimit(req, `e2ee-recovery:${user.id}`, 10, 3600, 'Too many recovery key changes. Try again later.');

    const ecdh = publicJwk(req.body.ecdhPublicJwk);
    const ecdsa = publicJwk(req.body.ecdsaPublicJwk);
    const fingerprint = fingerprintOf(ecdh, ecdsa);
    const now = nowIso();
    const prior = await one(`SELECT * FROM e2ee_key_backups WHERE user_id = ?`, [user.id]);
    if (prior && prior.device_id !== deviceId) {
      await run(`UPDATE user_key_devices SET revoked_at = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL`, [now, user.id, prior.device_id]);
    }
    const existing = await one(`SELECT * FROM user_key_devices WHERE user_id = ? AND device_id = ?`, [user.id, deviceId]);
    if (existing && existing.revoked_at) throw new HttpError(409, 'This recovery key was revoked. Create a new recovery phrase.');
    if (existing && existing.fingerprint !== fingerprint) throw new HttpError(409, 'This recovery device already has different keys.');
    if (existing) {
      await run(`UPDATE user_key_devices SET label = ?, last_seen_at = ? WHERE id = ?`, ['Recovery key', now, existing.id]);
    } else {
      await insert(
        `INSERT INTO user_key_devices (user_id, device_id, label, ecdh_public_jwk, ecdsa_public_jwk, fingerprint, created_at, last_seen_at)
         VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?)`,
        [user.id, deviceId, 'Recovery key', JSON.stringify(ecdh), JSON.stringify(ecdsa), fingerprint, now, now]
      );
    }
    await run(
      `INSERT INTO e2ee_key_backups (user_id, device_id, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         device_id = EXCLUDED.device_id,
         kdf = EXCLUDED.kdf,
         iterations = EXCLUDED.iterations,
         salt = EXCLUDED.salt,
         iv = EXCLUDED.iv,
         ciphertext = EXCLUDED.ciphertext,
         updated_at = EXCLUDED.updated_at`,
      [user.id, deviceId, kdf, iterations, salt, iv, ciphertext, prior ? prior.created_at : now, now]
    );
    res.status(prior ? 200 : 201).json({ backup: { deviceId, createdAt: prior ? prior.created_at : now, updatedAt: now } });
  }));

  // DELETE /api/e2ee/recovery — remove the recovery backup and revoke its recovery device.
  app.delete('/api/e2ee/recovery', auth, asyncRoute(async (req, res) => {
    const user = requireE2eeUser(req);
    const prior = await one(`SELECT * FROM e2ee_key_backups WHERE user_id = ?`, [user.id]);
    if (prior) {
      await run(`DELETE FROM e2ee_key_backups WHERE user_id = ?`, [user.id]);
      await run(`UPDATE user_key_devices SET revoked_at = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL`, [nowIso(), user.id, prior.device_id]);
    }
    res.json({ ok: true });
  }));
}
