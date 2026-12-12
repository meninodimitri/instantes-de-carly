import { next } from '@vercel/functions';

export const config = {
  matcher: ['/galeria', '/galeria.html']
};

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseSiteDataJson(jsText) {
  if (!jsText || typeof jsText !== 'string') return null;
  const marker = 'const SITE_DATA =';
  const markerIdx = jsText.indexOf(marker);
  if (markerIdx === -1) return null;
  const startIdx = jsText.indexOf('{', markerIdx + marker.length);
  if (startIdx === -1) return null;
  const footerIdx = jsText.indexOf('\nif (typeof window', startIdx);
  const searchEnd = footerIdx !== -1 ? footerIdx : jsText.length;
  const endIdx = jsText.lastIndexOf('}', searchEnd);
  if (endIdx <= startIdx) return null;
  return JSON.parse(jsText.slice(startIdx, endIdx + 1));
}

function isMatchingSlug(album, slugQuery) {
  if (!album || !slugQuery) return false;
  const target = slugQuery.toLowerCase().trim();
  const slug = String(album.slug || '').toLowerCase().trim();
  const id = String(album.id || '').toLowerCase().trim();
  if (slug === target || id === target) return true;
  const cleanTarget = target.replace(/[^a-z0-9]/g, '');
  const cleanSlug = slug.replace(/[^a-z0-9]/g, '');
  if (cleanTarget && cleanTarget === cleanSlug) return true;
  if ((cleanTarget === 'yangordinho' && cleanSlug === 'yangordin') || (cleanTarget === 'yangordin' && cleanSlug === 'yangordinho')) {
    return true;
  }
  return false;
}

/**
 * Injeta metadados Open Graph / WhatsApp dinâmicos em /galeria?id=<slug>
 * usando exatamente a mesma foto de capa / tela de login do álbum.
 */
export default async function middleware(request) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.has('__og_raw') || url.searchParams.get('preview') === '1') {
      return next();
    }

    const rawSlug = (url.searchParams.get('id') || url.searchParams.get('album') || '').trim();
    const forwardedProto = String(request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    const publicOrigin = forwardedProto === 'https' && url.origin.startsWith('http://')
      ? `https://${url.origin.slice('http://'.length)}`
      : url.origin;

    const [htmlRes, dataRes] = await Promise.all([
      fetch(new URL('/galeria.html?__og_raw=1', url.origin)),
      fetch(new URL(`/assets/js/data.js?t=${Date.now()}`, url.origin), { cache: 'no-store' })
    ]);

    if (!htmlRes.ok) {
      return next();
    }

    let html = await htmlRes.text();
    let siteData = null;
    if (dataRes.ok) {
      try {
        siteData = parseSiteDataJson(await dataRes.text());
      } catch (_) {}
    }

    const albums = Array.isArray(siteData?.clientAlbums) ? siteData.clientAlbums : [];
    const album = rawSlug ? albums.find((a) => isMatchingSlug(a, rawSlug)) : null;

    const brandName = (siteData?.brand?.name || 'Instantes de Carly').trim();
    const profilePhoto = siteData?.sections?.sobre?.profilePhoto
      || siteData?.sections?.sobre?.image
      || 'assets/images/carly-perfil.jpg';

    let rawCover = album
      ? (album.coverSrc || album.photos?.[0]?.originalSrc || profilePhoto)
      : profilePhoto;
    if (!rawCover || String(rawCover).startsWith('data:')) {
      rawCover = profilePhoto;
    }
    rawCover = String(rawCover).replace(/^(\.\/|\/)+/, '').trim();

    const ogImageUrl = /^https?:\/\//i.test(rawCover)
      ? rawCover
      : `${publicOrigin}/api/og-image?src=${encodeURIComponent(rawCover)}&focal=${encodeURIComponent(album?.coverFocal || '50% 35%')}`;

    let ogTitle = `Área do Cliente — ${brandName}`;
    let ogDescription = `Acesse sua galeria privada de fotografias — ${brandName}.`;
    if (album) {
      const baseTitle = String(album.title || album.clientName || 'Galeria Privada').trim();
      ogTitle = baseTitle.toLowerCase().includes(brandName.toLowerCase())
        ? baseTitle
        : `${baseTitle} — ${brandName}`;
      ogDescription = album.subtitle
        ? `${album.subtitle} · Galeria privada de fotografias — ${brandName}`
        : (album.welcomeMessage || `Galeria privada de fotografias — ${brandName}`);
    }

    const pageUrl = `${publicOrigin}${url.pathname}${url.search}`;
    const safeTitle = escapeAttr(ogTitle);
    const safeDesc = escapeAttr(ogDescription);
    const safeBrand = escapeAttr(brandName);
    const safeImg = escapeAttr(ogImageUrl);
    const safeUrl = escapeAttr(pageUrl);

    const ogBlock = [
      '<!-- OG_META_START -->',
      `  <meta name="description" content="${safeDesc}" />`,
      '  <meta property="og:type" content="website" />',
      `  <meta property="og:site_name" content="${safeBrand}" />`,
      `  <meta property="og:url" content="${safeUrl}" />`,
      `  <meta property="og:title" content="${safeTitle}" />`,
      `  <meta property="og:description" content="${safeDesc}" />`,
      `  <meta property="og:image" content="${safeImg}" />`,
      `  <meta property="og:image:secure_url" content="${safeImg}" />`,
      '  <meta property="og:image:type" content="image/jpeg" />',
      '  <meta property="og:image:width" content="1200" />',
      '  <meta property="og:image:height" content="630" />',
      `  <meta property="og:image:alt" content="${safeTitle}" />`,
      '  <meta name="twitter:card" content="summary_large_image" />',
      `  <meta name="twitter:title" content="${safeTitle}" />`,
      `  <meta name="twitter:description" content="${safeDesc}" />`,
      `  <meta name="twitter:image" content="${safeImg}" />`,
      '  <!-- OG_META_END -->'
    ].join('\n');

    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
      .replace(/<!--\s*OG_META_START\s*-->[\s\S]*?<!--\s*OG_META_END\s*-->/, ogBlock);

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate'
      }
    });
  } catch (_) {
    return next();
  }
}
