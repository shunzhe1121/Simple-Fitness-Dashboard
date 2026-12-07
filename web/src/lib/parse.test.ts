// The app's reading of recognised food text must match the server's on the shared contract.
import { describe, expect, it } from 'vitest'
import contract from '../../../shared/contract/parse.json'
import { parseFoods } from './parse'

describe('food text contract', () => {
  for (const c of contract.cases) {
    it(c.name, () => {
      expect(parseFoods(c.text)).toEqual(c.diet)
    })
  }
})
