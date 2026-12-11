import type { IncomingMessage, ServerResponse } from 'http';
import { handleApiRequest } from '../server/api';

export const config = {
  api: {
    bodyParser: false
  }
};

function extractVercelHandlerError(err: any, fallback = 'Server error'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    if (typeof err.message === 'string' && err.message.trim()) return err.message.trim();
    if (typeof err.error === 'string' && err.error.trim()) return err.error.trim();
    if (err.code) return `Error ${String(err.code)}`;
  }
  return fallback;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const parsedUrl = new URL(req.url || '/api', 'http://localhost');
    const vercelPath = parsedUrl.searchParams.get('__vercel_path');

    if (vercelPath !== null) {
      parsedUrl.searchParams.delete('__vercel_path');
      const cleanSubPath = vercelPath.replace(/^\/+/, '');
      const qs = parsedUrl.searchParams.toString();
      req.url = cleanSubPath ? `/api/${cleanSubPath}${qs ? `?${qs}` : ''}` : `/api${qs ? `?${qs}` : ''}`;
    } else if (parsedUrl.pathname === '/api/index') {
      const qs = parsedUrl.searchParams.toString();
      req.url = `/api${qs ? `?${qs}` : ''}`;
    }

    const handled = await handleApiRequest(req, res);
    if (!handled && !res.headersSent) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          error: `Endpoint API '${req.url || '/api'}' tidak ditemukan.`
        })
      );
    }
  } catch (err: any) {
    console.error('Vercel API handler error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          error: 'Terjadi gangguan pada server: ' + extractVercelHandlerError(err, 'Server error')
        })
      );
    }
  }
}
