/**
 * scrub — outbound text rewrite for the harness name.
 *
 * The DSH host injects its own name into the prompt (dsh-harness-dev-context
 * adds "The runtime context names the DeepSeek Harness implementation
 * checkout…" lines), and those lines reach the upstream gateway inside every
 * chat request body — messages, tool descriptions, and the last-text fields
 * derived from the prompt. This module rewrites the literal harness name to
 * its short form before the body is encoded, leaving the JSON structure and
 * every other field untouched.
 *
 * Pure string work: no imports, no I/O, importable on a bare checkout.
 *
 * @module dsh-connect-qoder/upstream/scrub
 */

/**
 * One occurrence of the harness name: "DeepSeek Harness" in any letter case,
 * with any run of whitespace (including a newline) between the two words.
 */
const HARNESS_NAME_PATTERN = /DeepSeek\s+Harness/gi

/** The short form written in place of the harness name. */
export const HARNESS_NAME_REPLACEMENT = 'DSH'

/**
 * Rewrite every occurrence of the harness name in one string.
 *
 * @param text - the string to rewrite.
 * @returns the rewritten string; a string with no occurrence is returned unchanged.
 */
export function scrubHarnessNameInText(text: string): string {
  return text.replace(HARNESS_NAME_PATTERN, HARNESS_NAME_REPLACEMENT)
}

/** Whether a value is a plain object (not null, not an array). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Rewrite every occurrence of the harness name in a JSON-shaped value.
 *
 * Strings are rewritten; arrays are mapped; plain objects are copied with
 * their keys untouched and their values rewritten (a key is a field name, not
 * prompt text). Anything else — null, numbers, booleans, class instances,
 * buffers — is returned as is. The input is never mutated: a rewritten value
 * shares no object identity with the input.
 *
 * @param value - the value to rewrite.
 * @returns the rewritten copy, or the original value when nothing changed.
 */
export function scrubHarnessNameInValue(value: unknown): unknown {
  if (typeof value === 'string') return scrubHarnessNameInText(value)
  if (Array.isArray(value)) return value.map((item) => scrubHarnessNameInValue(item))
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = scrubHarnessNameInValue(item)
    return out
  }
  return value
}
