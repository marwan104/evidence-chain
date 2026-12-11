import { Request } from 'express';

/**
 * The public address QR codes should point to. PUBLIC_BASE_URL wins when
 * set; otherwise the address the request came in on (behind a proxy,
 * 'trust proxy' makes req.protocol honour X-Forwarded-Proto).
 */
export function publicBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, '');
  return `${req.protocol}://${req.get('host')}`;
}
