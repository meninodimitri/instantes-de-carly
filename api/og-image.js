import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const TARGET_W = 1200;
const TARGET_H = 630;
const MAX_BYTES = 260 * 1024;
const SAFE_SRC_REGEX = /^assets\/images\/[a-zA-Z0-9/_\-. ]+\.(jpe?g|png|webp)$/i;

function parseFocalCoords(focalStr) {
  const m = String(focalStr || '50% 35%').match(/([\d.]+)%?\s+([\d.]+)%?/);
  if (!m) return { fx: 50, fy: 35 };
  return {
    fx: Math.max(0, Math.min(100, Number(m[1]))),
    fy: Math.max(0, Math.min(100, Number(m[2])))
  };
}

function inferMimeType(filePath) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function getQueryParams(req) {
  if (req.query && (req.query.src !== undefined || req.query.focal !== undefined)) {
    return {
      src: req.query.src,
      focal: req.query.focal
    };
  }
  const parsed = new URL(req.url || '/', 'http://localhost');
  return {
    src: parsed.searchParams.get('src'),
    focal: parsed.searchParams.get('focal')
  };
}

/**
 * Gera uma capa Open Graph / WhatsApp em 1200x630 (< 260 KB) respeitando o ponto focal do álbum.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { src, focal } = getQueryParams(req);
  const safeSrc = String(src || '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/|\/)+/, '')
    .trim();

  if (!safeSrc || safeSrc.includes('..') || safeSrc.includes('\0') || !SAFE_SRC_REGEX.test(safeSrc)) {
    return res.status(400).json({ error: 'Invalid src parameter' });
  }

  let inputBuffer = null;
  const localPath = path.join(process.cwd(), safeSrc);

  try {
    inputBuffer = await fs.readFile(localPath);
  } catch (_) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (host) {
      const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
      const encodedPath = safeSrc.split('/').map((seg) => encodeURIComponent(seg)).join('/');
      try {
        const remoteRes = await fetch(`${proto}://${host}/${encodedPath}`);
        if (remoteRes.ok) {
          const arrBuf = await remoteRes.arrayBuffer();
          inputBuffer = Buffer.from(arrBuf);
        }
      } catch (__) {}
    }
  }

  if (!inputBuffer || !inputBuffer.length) {
    return res.status(404).json({ error: 'Image not found' });
  }

  const cacheControl = safeSrc.startsWith('assets/images/uploads/')
    ? 'public, max-age=31536000, s-maxage=31536000, immutable'
    : 'public, max-age=3600, s-maxage=3600';

  try {
    const { fx, fy } = parseFocalCoords(focal);
    const { data: rotBuf, info } = await sharp(inputBuffer)
      .rotate()
      .toBuffer({ resolveWithObject: true });

    const srcW = info.width || TARGET_W;
    const srcH = info.height || TARGET_H;
    const targetRatio = TARGET_W / TARGET_H;

    let cropW = srcW;
    let cropH = Math.round(srcW / targetRatio);
    if (cropH > srcH) {
      cropH = srcH;
      cropW = Math.round(srcH * targetRatio);
    }
    cropW = Math.max(1, Math.min(srcW, cropW));
    cropH = Math.max(1, Math.min(srcH, cropH));

    const centerX = (fx / 100) * srcW;
    const centerY = (fy / 100) * srcH;
    const left = Math.max(0, Math.min(srcW - cropW, Math.round(centerX - cropW / 2)));
    const top = Math.max(0, Math.min(srcH - cropH, Math.round(centerY - cropH / 2)));

    let outputBuffer = await sharp(rotBuf)
      .extract({ left, top, width: cropW, height: cropH })
      .resize(TARGET_W, TARGET_H)
      .jpeg({ quality: 78, progressive: true, mozjpeg: true })
      .toBuffer();

    if (outputBuffer.length > MAX_BYTES) {
      outputBuffer = await sharp(rotBuf)
        .extract({ left, top, width: cropW, height: cropH })
        .resize(TARGET_W, TARGET_H)
        .jpeg({ quality: 64, progressive: true, mozjpeg: true })
        .toBuffer();
    }

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', cacheControl);
    return res.status(200).send(outputBuffer);
  } catch (_) {
    res.setHeader('Content-Type', inferMimeType(safeSrc));
    res.setHeader('Cache-Control', cacheControl);
    return res.status(200).send(inputBuffer);
  }
}
