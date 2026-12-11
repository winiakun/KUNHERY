import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleApiRequest } from './server/api.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isVercelEnv = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
const distDir = path.resolve(__dirname, 'dist');
const distIndexPath = path.join(distDir, 'index.html');

export const app = express();

// Trusted backend API routes (/api/*) — never fall through to SPA HTML
app.use(async (req, res, next) => {
  const reqPath = req.url || '';
  if (reqPath === '/api' || reqPath.startsWith('/api/')) {
    try {
      const handled = await handleApiRequest(req, res);
      if (handled) return;
    } catch (err: any) {
      console.error('API middleware unhandled error:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            success: false,
            error: 'Terjadi gangguan pada server: ' + (err?.message || 'Server error')
          })
        );
      }
      return;
    }

    if (!res.headersSent) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          error: `Endpoint API '${reqPath}' tidak ditemukan.`
        })
      );
    }
    return;
  }
  next();
});

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isDev = !isVercelEnv && (process.env.NODE_ENV === 'development' || !fs.existsSync(distIndexPath));

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distIndexPath)) {
    app.use(
      express.static(distDir, {
        index: 'index.html',
        maxAge: '1h'
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(distIndexPath);
    });
  }

  if (!isVercelEnv && !process.env.NO_SERVER_LISTEN) {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`CBT SDN TANJUNGREJO 2 server running on http://0.0.0.0:${PORT} (${isDev ? 'dev' : 'production'})`);
    });
  }
}

if (!isVercelEnv) {
  startServer().catch(err => {
    console.error('Failed to start CBT server:', err);
    process.exit(1);
  });
} else if (fs.existsSync(distIndexPath)) {
  app.use(
    express.static(distDir, {
      index: 'index.html',
      maxAge: '1h'
    })
  );
  app.get('*', (_req, res) => {
    res.sendFile(distIndexPath);
  });
}

export default app;

