// The entrance: the album read from the chain, what it costs, and a door to each collection. The server
// sends the page with all of it; this turns the pages of the book, and fills in what did not come.
import { $, api, given } from './ui.mjs'
import { doors, keyBytes, starOf, weigh } from './views.mjs'
import { book } from './book.mjs'

try {
  let s = given('state')
  if (!s) { s = await api('/api/state'); $('weigh').innerHTML = weigh(s); $('cols').innerHTML = doors(s); $('bytes').innerHTML = keyBytes(s); $('see').href = $('see2').href = starOf(s) }
  book(s.events, s.badges); document.body.dataset.ready = 1
} catch (e) { $('where').textContent = 'The chain could not be read. Try again in a moment.'; for (const x of document.querySelectorAll('.sk')) x.remove(); console.log(e.message) }
