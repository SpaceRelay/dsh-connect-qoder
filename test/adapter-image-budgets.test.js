/**
 * The image budgets handed to the host's PiAiAdapter must include every field
 * the host reads.
 *
 * Run: node --test test/adapter-image-budgets.test.js
 *
 * DSH 0.3.0-rc.5's PiAiAdapter computes its image-count limit from
 * `requestImageBudgetCount` (default 20). A profile built without the field
 * yields NaN in that computation — no error is raised, the limit is simply
 * wrong. adapter.ts cannot be imported by a bare-Node test (it pulls in pi-ai),
 * so this pins the constant by source text, the way route-retry-policy.test.js
 * pins its wiring.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/host/adapter.ts', import.meta.url), 'utf8')

test('REQUEST_IMAGE_BUDGETS carries requestImageBudgetCount: 20', () => {
  const start = source.indexOf('const REQUEST_IMAGE_BUDGETS')
  assert.notEqual(start, -1, 'adapter.ts lost its REQUEST_IMAGE_BUDGETS constant')
  const block = source.slice(start, source.indexOf('}', start))
  assert.match(block, /requestImageBudgetCount:\s*20/, 'the host computes its image-count limit from this field')
  assert.match(block, /maxRequestImageBytes:/, 'the existing budgets must stay')
  assert.match(block, /requestImagePixelBudget:/, 'the existing budgets must stay')
  assert.match(block, /requestImageMaxBytes:/, 'the existing budgets must stay')
})

test('the budgets reach the profile handed to the host', () => {
  assert.match(source, /\.\.\.REQUEST_IMAGE_BUDGETS/, 'profiles.set must spread the budgets')
})
