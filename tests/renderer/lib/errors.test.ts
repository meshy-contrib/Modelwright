import { describe, expect, it } from 'vitest'
import { appError } from '@shared/common'
import { errorMessage } from '@/i18n'
import { asAppError } from '@/lib/errors'
import { isPlainMistake } from '@/lib/present-error'
import { ViewerError } from '@/viewer/types'

describe('asAppError', () => {
  it('keeps the three texts of a viewer error', () => {
    const error = asAppError(new ViewerError('parse', { zh: '模型解析失败', en: 'Could not parse the file', ja: 'ファイルを解析できませんでした' }))
    expect(errorMessage(error, 'zh-CN')).toBe('模型解析失败')
    expect(errorMessage(error, 'en')).toBe('Could not parse the file')
    expect(errorMessage(error, 'ja')).toBe('ファイルを解析できませんでした')
  })
})

describe('isPlainMistake', () => {
  it('is true for unsupported and missing files and false for provider errors', () => {
    const missing = appError('not_found', 'Unity Hub was not found on this computer', { messageZh: '未在本机找到 Unity Hub' })
    expect(isPlainMistake(missing, 'zh-CN')).toBe(true)
    const texts = { messageZh: '不支持 SVG 图片', messageJa: 'SVG 画像には対応していません' }
    expect(isPlainMistake(appError('unsupported', 'SVG images are not supported', texts), 'zh-CN')).toBe(true)
    expect(isPlainMistake(appError('unsupported', 'No segmentation', { ...texts, provider: { provider: 'meshy', code: null, httpStatus: null, requestId: null, message: null } }), 'zh-CN')).toBe(false)
    expect(isPlainMistake(appError('network', 'Offline', texts), 'zh-CN')).toBe(false)
  })
})
