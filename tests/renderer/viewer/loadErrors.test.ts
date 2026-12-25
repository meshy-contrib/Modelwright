import type * as THREE from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { loadModel } from '@/viewer/loaders'
import { describeViewerError } from '@/viewer/types'

const noGpu = { extensions: { has: () => false }, capabilities: {} } as unknown as THREE.WebGLRenderer
afterEach(() => vi.unstubAllGlobals())

it('reports a missing model file by name', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
  const failure: unknown = await loadModel('m3d-asset://lib/assets/ast_1/ver_1/Wooden%20Chair.glb', noGpu).catch((thrown: unknown) => thrown)
  expect(describeViewerError(failure, 'zh-CN')).toBe('无法读取模型文件 Wooden Chair.glb，文件可能已被移动或删除。')
  expect(describeViewerError(failure, 'en')).toBe('The model file Wooden Chair.glb cannot be read. It may have been moved or deleted.')
  expect(describeViewerError(failure, 'ja')).toBe('モデルファイル Wooden Chair.glb を読み取れません。移動または削除された可能性があります。')
})

it('reports an unreadable model file in the interface language', async () => {
  const junk = new TextEncoder().encode('not a model').buffer
  const failure: unknown = await loadModel(junk, noGpu, { format: 'fbx' }).catch((thrown: unknown) => thrown)
  expect(describeViewerError(failure, 'zh-CN')).toBe('FBX 文件已损坏，或格式不受支持。')
  expect(describeViewerError(failure, 'en')).toBe('The FBX file is damaged or its format is not supported.')
  expect(describeViewerError(failure, 'ja')).toBe('FBX ファイルが壊れているか、対応していない形式です。')
  expect((failure as Error).cause).toBeInstanceOf(Error)
})
