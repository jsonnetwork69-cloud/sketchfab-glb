const https = require('https');

function fetch(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return fetch(res.headers.location).then(resolve, reject);
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve(Buffer.concat(c)));
    }).on('error', reject);
  });
}

async function main() {
  const uid = process.env.MODEL_UID || '958f8c410b954637a605c3306a5b15dd';
  const html = (await fetch(`https://sketchfab.com/models/${uid}/embed`)).toString('utf8');
  const bundles = [...new Set(html.match(/https:\/\/static\.sketchfab\.com\/static\/builds\/web\/dist\/[^"&]+\.js/g) || [])];
  for (const u of bundles) {
    const js = (await fetch(u)).toString('utf8');
    const m = js.match(/exports\s*=\s*"([0-9a-f]{40})/);
    if (m) { console.log(m[1]); return; }
  }
  throw new Error('key not found');
}
main().catch(e => { console.error(e.message); process.exit(1); });
