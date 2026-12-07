import { describe, expect, it } from 'vitest'
import { fingerprintOf } from './photos'

describe('fingerprintOf', () => {
  it('is stable for the same bytes and differs for different bytes', async () => {
    const a = new Blob([new Uint8Array([1, 2, 3, 4, 5])])
    const b = new Blob([new Uint8Array([1, 2, 3, 4, 5])])
    const c = new Blob([new Uint8Array([1, 2, 3, 4, 6])])
    expect(await fingerprintOf(a)).toBe(await fingerprintOf(b))
    expect(await fingerprintOf(a)).not.toBe(await fingerprintOf(c))
    expect(await fingerprintOf(a)).toMatch(/^5-[0-9a-f]+$/)
  })
})
