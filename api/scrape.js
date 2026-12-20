// Web Scraper Zip — Developed by Ramzan Ahsan
// Fetches a public web page + its same-page assets (css/js/images/fonts)
// and returns everything as one zip, keeping folder structure.
const JSZip = require('jszip');

const MAX_ASSETS = 80;
const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB per file
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';

function assetPath(url) {
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  return p.replace(/\.\.+/g, '.');
}

module.exports = async (req, res) => {
  const target = (req.query && req.query.url) || '';
  let pageUrl;
  try { pageUrl = new URL(target); } catch { return res.status(400).json({ error: 'Sahi link dein, maslan https://example.com' }); }
  if (!/^https?:$/.test(pageUrl.protocol)) return res.status(400).json({ error: 'Sirf http/https link chalega' });

  try {
    const pageRes = await fetch(pageUrl.href, { headers: { 'User-Agent': UA }, redirect: 'follow' });
    if (!pageRes.ok) return res.status(502).json({ error: 'Site ne jawab nahi diya: HTTP ' + pageRes.status });
    const html = await pageRes.text();
    const finalUrl = pageRes.url || pageUrl.href;

    // collect asset URLs from html (src/href) and inline css url(...)
    const found = new Set();
    const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(html))) {
      const v = m[1].trim();
      if (!v || v.startsWith('#') || v.startsWith('data:') || v.startsWith('javascript:') || v.startsWith('mailto:')) continue;
      try { found.add(new URL(v, finalUrl).href); } catch {}
    }
    const cssRe = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
    while ((m = cssRe.exec(html))) {
      try { found.add(new URL(m[1].trim(), finalUrl).href); } catch {}
    }

    const zip = new JSZip();
    zip.file('index.html', html);
    const log = ['Source: ' + finalUrl, 'Downloaded: ' + new Date().toISOString(), 'Developed by Ramzan Ahsan', ''];
    let saved = 0, skipped = 0;

    for (const assetUrl of [...found].slice(0, MAX_ASSETS)) {
      // skip other pages (html links) — only files/assets
      const path = assetPath(assetUrl);
      if (/\.html?$/i.test(path) && assetUrl !== finalUrl) { skipped++; continue; }
      try {
        const r = await fetch(assetUrl, { headers: { 'User-Agent': UA, Referer: finalUrl } });
        if (!r.ok) { log.push('FAIL ' + r.status + ' ' + assetUrl); skipped++; continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > MAX_FILE_BYTES) { log.push('SKIP bara file ' + assetUrl); skipped++; continue; }
        zip.file(path, buf);
        log.push('OK ' + path + ' (' + buf.length + ' bytes)');
        saved++;
        // one level deep: assets referenced inside css files
        if (/\.css$/i.test(path)) {
          const cssText = buf.toString('utf8');
          let cm;
          while ((cm = cssRe.exec(cssText))) {
            try {
              const inner = new URL(cm[1].trim(), assetUrl).href;
              const innerPath = assetPath(inner);
              if (zip.file(innerPath)) continue;
              const ir = await fetch(inner, { headers: { 'User-Agent': UA, Referer: assetUrl } });
              if (!ir.ok) continue;
              const ibuf = Buffer.from(await ir.arrayBuffer());
              if (ibuf.length > MAX_FILE_BYTES) continue;
              zip.file(innerPath, ibuf);
              log.push('OK ' + innerPath + ' (css se)');
              saved++;
            } catch {}
          }
        }
      } catch (e) { log.push('FAIL ' + assetUrl + ' ' + e.message); skipped++; }
    }

    log.push('', 'Total saved: ' + saved + ', skipped: ' + skipped);
    zip.file('_download-log.txt', log.join('\n'));

    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const name = pageUrl.hostname.replace(/[^a-z0-9.-]/gi, '') + '-web.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
    return res.status(200).send(out);
  } catch (e) {
    return res.status(500).json({ error: 'Download fail: ' + e.message });
  }
};
