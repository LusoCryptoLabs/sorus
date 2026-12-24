// node --test year.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeYear, decodeYear, isOf, yearCard } from './year.mjs'

const X = { login: 'Octo-Cat', year: 2026, commits: 521, months: [0, 0, 17, 11, 0, 2, 1, 0, 43, 103, 334, 10], best: 10, weeks: 18, weeksOf: 49, top: 4, rank: 12, people: 362, since: '2025-11' }
const NOW = Date.UTC(2026, 11, 22, 12)

test('the 32 bytes give every number back', () => {
  const c = encodeYear(X, NOW), d = decodeYear(c)
  assert.equal(c.length, 32)
  assert.deepEqual([d.year, d.day, d.commits, d.best, d.weeks, d.weeksOf, d.top, d.rank, d.people, d.sinceMonth, d.sinceYear], [2026, '2026-12-22', 521, 10, 18, 49, 4, 12, 362, 10, 2025])
  assert.equal(d.levels[0], 0); assert.equal(d.levels[10], 8); assert.ok(d.levels[6] >= 1)
})
test('the largest values fit and larger ones are refused', () => {
  const big = { ...X, commits: 0xffffff, months: Array(12).fill(0xffffff), rank: 65535, people: 65535, weeks: 53, weeksOf: 53, top: 100, since: '2255-12' }
  assert.equal(decodeYear(encodeYear(big, NOW)).commits, 0xffffff)
  for (const bad of [{ commits: 0x1000000 }, { rank: 65536 }, { weeks: 54 }, { since: '2256-01' }, { since: '2025-13' }, { months: [1] }, { commits: 1.5 }]) assert.throws(() => encodeYear({ ...X, ...bad }, NOW))
})
test('the badge names one login, whatever the letter case', () => {
  const c = encodeYear(X, NOW)
  assert.ok(isOf(c, 'octo-cat')); assert.ok(!isOf(c, 'octo-cat2'))
  assert.ok(yearCard(c, { login: 'Octo-Cat' }).includes('>@Octo-Cat<'))
  assert.ok(!yearCard(c, { login: 'someone' }).includes('someone'))
})
test('a login or a word cannot add markup to the card', () => {
  assert.ok(!yearCard(encodeYear(X, NOW), { words: { weeks: '<script>' } }).includes('<script>'))
})
