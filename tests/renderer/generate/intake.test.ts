import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImageFinding, InputImage } from '@shared/domain/image'
import type { GenerateJobRequest } from '@shared/domain/job'
import type { PreparedInput } from '@/features/imageprep'
import type { Plan } from '@/features/workspace/generate/usePlan'

const lab = vi.hoisted(() => ({ prepare: vi.fn(), fix: vi.fn(), prepareStored: vi.fn(), limits: vi.fn(), invoke: vi.fn() }))
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: lab.invoke }))
vi.mock('@/features/flows', () => ({ autoPrepareImage: lab.prepare }))
vi.mock('@/features/imageprep', () => ({ adoptStored: vi.fn(), applyStoredFix: lab.fix, discardImages: vi.fn(), forgetOwnership: vi.fn(), forgetSessions: vi.fn(), limitsOf: lab.limits, prepareStoredImage: lab.prepareStored }))

const { fixEntry, intakeBatchFiles, intakeFile } = await import('@/features/workspace/generate/intake')
const { restoreLast } = await import('@/features/workspace/generate/restore')
const { applySeed } = await import('@/features/workspace/generate/seed')
const { toast } = await import('@/ui')
const { PrepError } = await import('@/features/imageprep/engine/errors')
const { useDraft } = await import('@/features/workspace/generate/store')

const picture = (id: string): PreparedInput => ({ source: null, prepared: { id }, findings: [], maskSource: null, review: null }) as unknown as PreparedInput

beforeEach(() => {
  useDraft.getState().clearInput()
  lab.prepare.mockReset()
})

describe('batch intake', () => {
  it('keeps the error of one picture while the next ones are taken in', async () => {
    lab.prepare.mockImplementation(async (file: Blob) => {
      const name = await file.text()
      if (name === 'b') throw new Error('unreadable')
      return { source: { id: `src-${name}` }, prepared: { id: name }, findings: [], maskSource: 'flood' }
    })
    await intakeBatchFiles(['a', 'b', 'c'].map((name) => new Blob([name])), 'tripo')
    const draft = useDraft.getState()
    expect(draft.batchImages.map((entry) => entry.prepared.id)).toEqual(['a', 'c'])
    expect(draft.imageError?.target).toBe('batch')
  })

  it('names every picture that could not be used', async () => {
    lab.prepare.mockRejectedValue(new Error('unreadable'))
    await intakeBatchFiles(['a.heic', 'b.heic'].map((name) => new File([name], name)), 'tripo')
    expect(useDraft.getState().imageError?.files).toEqual(['a.heic', 'b.heic'])
    await intakeBatchFiles([new File(['c'], 'c.heic')], 'tripo')
    expect(useDraft.getState().imageError?.files).toEqual(['c.heic'])
  })

  it('makes a batch of several dropped pictures and extends it with the next ones', async () => {
    lab.prepare.mockImplementation(async (file: File) => ({ source: { id: `src-${file.name}` }, prepared: { id: file.name }, findings: [], maskSource: 'flood' }))
    const drop = (...names: string[]): Promise<void> => applySeed({ kind: 'files', files: names.map((name) => new File([name], name)) }, { provider: 'tripo' } as Plan, null)
    await drop('a')
    expect(useDraft.getState()).toMatchObject({ mode: 'image', image: { prepared: { id: 'a' } } })
    const first = drop('b', 'c')
    await drop('d')
    await first
    expect(useDraft.getState().mode).toBe('batch')
    expect(useDraft.getState().batchImages.map((entry) => entry.prepared.id)).toEqual(['b', 'c', 'd'])
  })
})

describe('single picture', () => {
  it('asks for another picture when no subject was found', async () => {
    lab.prepare.mockRejectedValue(new PrepError({ code: 'no_subject', text: { zh: '请手动涂抹', en: 'Paint the mask by hand', ja: '手動で塗ってください' }, detail: null }))
    await intakeFile(new Blob(['a']), 'image', 'tripo')
    expect(useDraft.getState().imageError).toMatchObject({ target: 'image', error: { kind: 'validation', messageZh: '未识别到主体，请更换图片。' } })
  })
})

describe('view slots', () => {
  it('prepares a dropped picture with the limits of a view slot', async () => {
    const share = { image: { maxBytes: 750 }, multiview: null }
    lab.limits.mockResolvedValue(share)
    lab.prepare.mockResolvedValue({ source: { id: 'src' }, prepared: { id: 'a' }, findings: [], maskSource: 'flood' })
    await intakeFile(new Blob(['a']), 'left', 'hunyuan')
    await intakeFile(new Blob(['a']), 'image', 'hunyuan')
    expect(lab.limits.mock.calls).toEqual([['hunyuan', true]])
    expect(lab.prepare.mock.calls.map((call) => call[1].limits)).toEqual([share, undefined])
    expect(useDraft.getState().views.left?.prepared.id).toBe('a')
  })
})

describe('fixes', () => {
  it('says when a fix changes nothing', async () => {
    const info = vi.spyOn(toast, 'info')
    useDraft.setState({ mode: 'image', image: picture('a') })
    lab.fix.mockResolvedValue(null)
    await fixEntry('image', 'auto-levels', 'tripo')
    expect(info).toHaveBeenCalledTimes(1)
    expect(useDraft.getState().image?.prepared.id).toBe('a')
  })
})

describe('recipe of a version', () => {
  const plan = { configured: ['tripo'], provider: 'tripo', selection: {}, settings: { defaults: { oneClick: { enabled: true, postprocess: true, deliver: true, projectPath: null } } } } as unknown as Plan
  const request = {
    kind: 'generate',
    provider: 'tripo',
    input: { mode: 'image', imageId: 'a' },
    params: { texture: false, extra: {} },
    preset: null,
    chain: [],
    postprocess: null,
    deliver: null,
    naming: { name: '铁剑', slug: null, category: null, tags: [] },
    targetAssetId: null
  } as unknown as GenerateJobRequest

  it('keeps its parameters when the picture cannot be prepared', async () => {
    lab.invoke.mockImplementation(async (channel: string) => (channel === 'images:get' ? { images: [{ id: 'a' }] } : { mapping: { chain: [], params: { texture: true, extra: {} } } }))
    lab.prepareStored.mockRejectedValue(new Error('unreadable'))
    await applySeed({ kind: 'recipe', request }, plan, null)
    expect(useDraft.getState()).toMatchObject({ imageError: { target: 'image' }, paramEdits: { texture: false } })
  })

  it('leaves one-click delivery switched on', async () => {
    lab.invoke.mockImplementation(async (channel: string) => (channel === 'images:get' ? { images: [] } : { mapping: { chain: [], params: { texture: true, extra: {} } } }))
    await applySeed({ kind: 'recipe', request }, plan, null)
    expect(useDraft.getState().oneClickForOne).toEqual({ enabled: true, postprocess: false, deliver: true, projectPath: null })
  })
})

describe('last input', () => {
  it('restores the views still stored and does not remember their preset', async () => {
    const last = { prompt: '', negativePrompt: '', imageId: null, views: { front: 'a', left: 'gone' }, selection: { assetType: 'prop_small' } }
    useDraft.setState({ mode: 'multiview', selectionRemembered: true, lastInputs: { multiview: last } as never })
    lab.invoke.mockResolvedValue({ images: [{ id: 'a' }] })
    lab.prepareStored.mockImplementation(async (image: InputImage) => picture(image.id))
    expect(await restoreLast({ provider: 'tripo', selection: { assetType: 'weapon' } } as Plan)).toBe('partial')
    expect(useDraft.getState()).toMatchObject({ views: { front: { prepared: { id: 'a' } } }, selection: last.selection, selectionRemembered: false })
  })
})

describe('draft', () => {
  it('keeps the view findings when a slot gets the same picture again', () => {
    const findings = [{ id: 'views.duplicate' }] as unknown as ImageFinding[]
    const { setView, patch } = useDraft.getState()
    setView('front', picture('a'))
    patch({ viewFindings: findings })
    setView('front', picture('a'))
    expect(useDraft.getState().viewFindings).toBe(findings)
    setView('front', picture('b'))
    expect(useDraft.getState().viewFindings).toEqual([])
  })

  it('clears the category with the name', () => {
    useDraft.getState().patch({ name: '铁剑', category: 'weapon' })
    useDraft.getState().clearInput()
    expect(useDraft.getState()).toMatchObject({ name: null, category: null })
  })

  it('clears the naming when a creation starts from Home', async () => {
    useDraft.getState().patch({ name: '铁剑', category: 'weapon', tags: ['剑'] })
    await applySeed({ kind: 'text', prompt: '木桶' }, {} as Plan, null)
    expect(useDraft.getState()).toMatchObject({ mode: 'text', prompt: '木桶', name: null, category: null, tags: [] })
  })
})
