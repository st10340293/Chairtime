import pg from 'pg';
import { createApp } from './app.js';

const { DATABASE_URL, JWT_SECRET, PORT = '3000', CORS_ORIGIN = '' } = process.env;

if (!DATABASE_URL) {
  console.error('DATABASE_URL is required. Copy .env.example to .env and edit it.');
  process.exit(1);
}
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must be at least 32 characters. Generate one: openssl rand -hex 32');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const app = createApp({ pool, jwtSecret: JWT_SECRET, corsOrigin: CORS_ORIGIN });

const server = app.listen(Number(PORT), () => {
  console.log(`API listening on http://localhost:${PORT}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => pool.end().then(() => process.exit(0))));
}
