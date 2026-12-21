import app, { ensureDb } from '../server/index.js';

export default async function handler(req, res) {
  try {
    await ensureDb();
  } catch (error) {
    console.error('Database initialization failed:', error);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'The service is starting. Please try again in a moment.' }));
    return;
  }
  return app(req, res);
}
