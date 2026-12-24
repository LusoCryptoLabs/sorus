// The one layout. A page file starts with a line of JSON in a comment, { title, nav, script, over,
// dark, head }, and goes on with what sits under the header. `head` is the colour of the first band.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const CODE = process.env.CODE_URL // set once the code is public
const NAV = [['/', 'Album'], ['/mine', 'Mine'], ['/how', 'How it works']]
const MARK = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="6" fill="#14110f"/><rect x="6" y="6" width="9" height="9" rx="2" fill="#fff"/><rect x="17" y="6" width="9" height="9" rx="2" fill="#ff7a1f"/><rect x="6" y="17" width="9" height="9" rx="2" fill="#5fc8f2"/><rect x="18.5" y="17" width="9" height="9" rx="2" fill="#ff9fc6" transform="rotate(14 23 21)"/></svg>'
const MAP = JSON.stringify({ imports: { '@noble/hashes/blake2.js': '/lib/hashes/blake2.js', '@noble/hashes/crypto': '/lib/hashes/crypto.js', three: '/lib/three/build/three.module.js', 'three/addons/': '/lib/three/examples/jsm/' } })
/** What a page may load. Everything comes from this site; the node a page asks may be anyone's, and a wallet lives elsewhere. */
export const POLICY = `default-src 'self'; script-src 'self' 'sha256-${createHash('sha256').update(MAP).digest('base64')}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src * data: blob:; connect-src * ws: wss:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
/** `fill` has what the chain says, for the {{names}} of the page file; without it, what follows the bar in {{name|...}}
 *  stands in its place. `given` is for the page's script. */
export function page(name, { fill = {}, given = {}, ...more } = {}) {
  const raw = readFileSync(new URL(`${name}.html`, import.meta.url), 'utf8'), m = raw.match(/^<!--(\{.*?\})-->\r?\n/), o = { ...JSON.parse(m[1]), ...more }
  const src = raw.slice(m[0].length).replace(/\{\{(\w+)(?:\|([^]*?))?\}\}/g, (_, k, other = '') => fill[k] ?? other)
  const data = Object.entries(given).map(([k, v]) => `<script type="application/json" id="given-${k}">${(typeof v === 'string' ? v : JSON.stringify(v)).replace(/</g, '\\u003c')}</script>\n`).join('')
  const nav = NAV.map(([href, t]) => `<a href="${href}"${o.nav === href ? ' aria-current="page"' : ''}>${t}</a>`).join('')
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${o.dark ? '#08070a' : o.head ?? '#ffffff'}">${CODE && o.nav ? '<meta name="description" content="Digital stickers that belong to whoever receives them, on CKB. Receiving one is free.">' : '<meta name="robots" content="noindex">'}
<title>${o.title.replace(/[&<]/g, c => `&#${c.charCodeAt(0)};`)} · Sorus</title>
<link rel="preload" href="/fonts/Archivo-latin-wdth.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/ui.css">${o.script ? ['/ui.mjs', '/art.mjs', o.script].map(x => `\n<link rel="modulepreload" href="${x}">`).join('') : ''}
<script type="importmap">${MAP}</script>
</head>
<body${o.dark ? ' class="dark"' : ''}${o.head ? ` style="--head:${o.head};--headink:${o.headink ?? '#14110f'}${o.bg ? `;--bg:${o.bg}` : ''}"` : ''}>
<header class="top"${o.over ? ' id="top"' : ''}><a class="logo" href="/" aria-label="Sorus, home">${MARK}<span>Sorus</span></a><nav aria-label="Pages">${nav}</nav></header>
${src}${o.over ? '' : `<footer class="foot"><p>An experiment on the CKB testnet. The coins are test coins, and everything here can be reset.</p><nav aria-label="Footer"><a href="/b/example">An example in 3D</a><a href="/how#who">Who makes this</a>${CODE ? `<a href="${CODE}/blob/main/docs/GUIDE.md">Make your own collection</a><a href="${CODE}">The code</a>` : ''}</nav></footer>
`}${data}${o.script ? `<script type="module" src="${o.script}"></script>\n` : ''}</body>
</html>
`
}
