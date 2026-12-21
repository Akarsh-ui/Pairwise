import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import 'dotenv/config';
import { createServer as createViteServer } from 'vite';
import { createApiRouter, purgeOrphanedEndedSessionData } from './src/server/routes.ts';
import { initSocketServer } from './src/server/socket.ts';



const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

const configuredOrigins = (process.env['CORS_ORIGIN'] || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const appUrlOrigin = (() => {
  try {
    return process.env['APP_URL'] ? new URL(process.env['APP_URL']).origin : '';
  } catch {
    return '';
  }
})();

function isAllowedOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  if (!origin) {
    callback(null, true);
    return;
  }
  if (
    configuredOrigins.includes(origin) ||
    origin === appUrlOrigin ||
    (!isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) ||
    origin.endsWith('.run.app')
  ) {
    callback(null, true);
    return;
  }
  callback(null, false);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: isAllowedOrigin,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again in a few minutes.' },
  });

  app.use('/api/auth', authLimiter);
  app.use('/api/invitations', authLimiter);
  app.use('/api', createApiRouter());
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);
  initSocketServer(httpServer, isAllowedOrigin);

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Pairwise server listening on http://0.0.0.0:${PORT}`);
    // Background crash-recovery sweep for any lingering ephemeral ended-session records
    const recoveryInterval = setInterval(() => {
      void purgeOrphanedEndedSessionData();
    }, 10 * 60 * 1000);
    recoveryInterval.unref();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Pairwise server:', err);
  process.exit(1);
});
