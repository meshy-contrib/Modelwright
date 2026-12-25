import { describe, expect, it } from 'vitest'
import { acceptedJsonValues, extractJson, withoutThinkTags } from '@main/core/providers/llm/shared/extract'

/** Same rule as a pattern, slow on openers without a closer. */
const byPattern = (text: string): string => text.replace(/<think>[\s\S]*?<\/think>/gi, '')

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null

describe('withoutThinkTags', () => {
  it('removes each think block up to its first closing tag', () => {
    expect(withoutThinkTags('<think>plan</think>{"a":1}')).toBe('{"a":1}')
    expect(withoutThinkTags('a<think>1</think>b<think>2</think>c')).toBe('abc')
    expect(withoutThinkTags('<THINK>x</Think>y')).toBe('y')
    expect(withoutThinkTags('<think>\nline one\nline two\n</think>\n{"a":1}')).toBe('\n{"a":1}')
    expect(withoutThinkTags('<think></think>')).toBe('')
  })

  it('keeps unmatched tags and text without tags', () => {
    expect(withoutThinkTags('<think>never closed {"a":1}')).toBe('<think>never closed {"a":1}')
    expect(withoutThinkTags('stray</think> {"a":1}')).toBe('stray</think> {"a":1}')
    expect(withoutThinkTags('</think><think>')).toBe('</think><think>')
    expect(withoutThinkTags('{"a":1}')).toBe('{"a":1}')
    expect(withoutThinkTags('')).toBe('')
    expect(withoutThinkTags('<thinking>not the tag</thinking>')).toBe('<thinking>not the tag</thinking>')
  })

  it('ends a nested block at the first closing tag', () => {
    expect(withoutThinkTags('<think>a<think>b</think>c</think>d')).toBe('c</think>d')
    expect(withoutThinkTags('x<think>a</think>y</think>z<think>b</think>')).toBe('xy</think>z')
  })

  it('cuts correctly after characters that grow in lower case', () => {
    // İ (U+0130) becomes two code units in lower case, which shifts the offsets
    const text = 'İİİ<think>draft</think>{"şehir":"İstanbul"}'
    expect(withoutThinkTags(text)).toBe('İİİ{"şehir":"İstanbul"}')
    expect(text.toLowerCase().length).toBeGreaterThan(text.length)
  })

  it('matches the regular expression on generated input', () => {
    const pieces = ['<think>', '</think>', '<THINK>', '</Think>', 'a', '{"k":[1,2]}', '\n', '<thin', 'k>', 'İ', '<', '>']
    let seed = 17
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed
    }
    for (let sample = 0; sample < 500; sample++) {
      let text = ''
      const count = 1 + (next() % 14)
      for (let i = 0; i < count; i++) text += pieces[next() % pieces.length]
      expect(withoutThinkTags(text), JSON.stringify(text)).toBe(byPattern(text))
    }
  })

  it('handles 200,000 unclosed tags within two seconds', () => {
    const openers = '<think>'.repeat(200_000)
    const started = performance.now()
    expect(withoutThinkTags(openers)).toBe(openers)
    expect(withoutThinkTags(`${openers}</think>{"a":1}`)).toBe('{"a":1}')
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('JSON readers with think tags', () => {
  it('reads the JSON after a think block', () => {
    expect(extractJson('<think>{"draft":true}</think>\n{"a":1,}')).toEqual({ ok: true, value: { a: 1 } })
    expect(extractJson('<THINK>{"draft":true}</THINK>{"a":2}')).toEqual({ ok: true, value: { a: 2 } })
    expect(acceptedJsonValues('<think>{"draft":true}</think>\n{"a":1}', isObject)).toEqual([{ a: 1 }])
    expect(acceptedJsonValues('<think>{"draft":true} then {"a":1}', isObject)).toEqual([{ draft: true }, { a: 1 }])
  })

  it('reads JSON after 200,000 unclosed tags within two seconds', () => {
    const raw = `${'<think>'.repeat(200_000)}{"a":1}`
    const started = performance.now()
    expect(extractJson(raw)).toEqual({ ok: true, value: { a: 1 } })
    expect(acceptedJsonValues(raw, isObject)).toEqual([{ a: 1 }])
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
