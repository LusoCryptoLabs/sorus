// For tests: the tree by the Rust library (tools/smt-tool: cargo build --release, then SMT_TOOL=<its path>). `state` is a
// Map of key hex to value hex.
import { execFileSync } from 'node:child_process'
import { hex, ZERO } from './shard.mjs'

const [file, ...args] = (process.env.SMT_TOOL ?? '').split(' '); if (!file) throw new Error('these tests compare with the Rust library: build tools/smt-tool and set SMT_TOOL to its path')
export const TOOL = [file, args]
const tool = lines => Object.fromEntries(execFileSync(...TOOL, { input: lines.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n').map(l => l.trim().split(' ')))
const sets = state => [...state].filter(([, v]) => v !== hex(ZERO)).map(([k, v]) => `set ${k} ${v}`)
export const rootOf = state => tool([...sets(state), 'root']).root
export const proofOf = (state, key) => tool([...sets(state), 'prove ' + hex(key)]).proof
