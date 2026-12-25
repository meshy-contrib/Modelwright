import { beforeEach, expect, it, vi } from 'vitest'
import type { ImagePrepOptions } from '@shared/domain/image'
import type { ImageAdjustment } from '@/workers/image.api'
import type { SessionOp } from '@/features/imageprep/session'

const edits: number[] = []
let levels: ImageAdjustment | null = null
const touched = { x: 0, y: 0, w: 4, h: 4 }
const engine = {
  decode: async () => ({ id: 'image', width: 8, height: 8, hasAlpha: false }),
  removeBackground: async () => ({ id: 'mask', source: 'flood' }),
  brush: async (_mask: string, stroke: { radius: number }) => {
    edits.push(stroke.radius)
    return touched
  },
  undo: async () => (edits.pop() === undefined ? null : touched),
  adjust: async () => undefined,
  autoLevels: async () => levels,
  release: async () => undefined
}
vi.mock('@/features/imageprep/engine', () => ({ getImagePrepEngine: () => engine }))

const { PrepSession } = await import('@/features/imageprep/session')

const stroke = (radius: number): SessionOp => ({ kind: 'brush', points: new Float32Array(3), radius, hardness: 1, mode: 'erase' })
const options = { matting: { method: 'auto' }, frame: { size: 1024 } } as unknown as ImagePrepOptions

async function opened() {
  const session = await PrepSession.open(new Uint8Array(1), null, options, null)
  await session.matte()
  return session
}

beforeEach(() => {
  edits.length = 0
  levels = null
})

it('returns to the marked edits after undone and new ones', async () => {
  const session = await opened()
  for (const radius of [1, 2]) await session.apply(stroke(radius))
  const mark = session.mark()
  await session.undo()
  await session.apply(stroke(3))
  session.setOptions({ frame: { size: 512 } })
  expect(await session.rewind(mark)).toBe(true)
  expect(edits).toEqual([1, 2])
  expect(session.options.frame.size).toBe(1024)
})

it('cannot return to a mark from before new matting', async () => {
  const session = await opened()
  const mark = session.mark()
  await session.matte()
  expect(await session.rewind(mark)).toBe(false)
})

it('adds an undo step for auto levels only when they change the picture', async () => {
  const session = await opened()
  expect(await session.autoLevels(true)).toBeNull()
  expect(session.canUndo).toBe(false)
  levels = { gamma: 1.2, black: 10, white: 240 }
  expect(await session.autoLevels(true)).toBe('all')
  expect(session.canUndo).toBe(true)
})
