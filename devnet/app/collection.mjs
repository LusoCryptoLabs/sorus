// One collection. The server sends the page with every place of it; this fills it in when it could not.
import { $, api, esc, given } from './ui.mjs'
import { collection, dress } from './views.mjs'

try {
  const had = given('state'), slug = location.pathname.split('/')[2], s = had ?? await api('/api/state'), e = s.events.find(e => e.slug === slug); if (!e) throw new Error('this site did not make a collection with this address, and shows only its own')
  if (!had) { const w = dress(e); document.title = `${e.name} · Sorus`; document.body.style.cssText = `--head:${w.head};--headink:${w.headink};--bg:${w.bg}`; document.querySelector('meta[name=theme-color]').content = w.head; $('col').innerHTML = collection(s, e) }
  document.body.dataset.ready = 1
} catch (e) { $('col').innerHTML = `<section class="band chead"><div><h1>The collection could not be opened</h1><p class="lead">${esc(e.message)}. <a href="/">Back to the album</a></p></div></section>` }
