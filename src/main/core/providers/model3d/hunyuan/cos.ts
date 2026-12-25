// Results lie on Tencent COS. The regional host can be unreachable from outside mainland China.

import { AppFailure, appError, detailsOf, toAppError } from '@shared/common'
import type { AppError } from '@shared/common'
import { hostOf } from '../../../../net/errors'
import type { DownloadOptions, DownloadResult } from '../../../../net/types'
import type { ProviderContext } from '../types'
import { HUNYUAN_ID } from './catalog'

/** Global-acceleration URL of a COS result, null for other URLs. */
function accelerateUrl(url: string): string | null {
  try {
    const u = new URL(url)
    const m = /^([^.]+)\.cos\.([a-z0-9-]+)\.(tencentcos\.cn|myqcloud\.com)$/i.exec(u.hostname)
    if (m === null || m[2]!.toLowerCase() === 'accelerate') return null
    u.hostname = `${m[1]}.cos.accelerate.myqcloud.com`
    return u.toString()
  } catch {
    return null
  }
}

/** The download layer reports HTTP statuses as `network` too. */
function unreachable(error: AppError): boolean {
  return (error.kind === 'timeout' || error.kind === 'network') && (detailsOf(error)['httpStatus'] ?? null) === null
}

/** Tries the acceleration domain once when the regional host is unreachable. */
export function cosDownload(ctx: Pick<ProviderContext, 'download' | 'signal' | 'log'>): (options: DownloadOptions) => Promise<DownloadResult> {
  return async (options) => {
    try {
      return await ctx.download(options)
    } catch (first) {
      const original = toAppError(first)
      const twin = !ctx.signal.aborted && unreachable(original) ? accelerateUrl(options.url) : null
      if (twin === null) throw first
      ctx.log.warn(`${HUNYUAN_ID}: result host unreachable (${original.kind}), trying the COS acceleration domain`, { host: hostOf(options.url) })
      const refresh = options.refreshUrl
      const refreshTwin = async (): Promise<string> => {
        const fresh = await refresh!()
        return accelerateUrl(fresh) ?? fresh
      }
      let result: DownloadResult
      try {
        result = await ctx.download({ ...options, url: twin, ...(refresh === undefined ? {} : { refreshUrl: refreshTwin }) })
      } catch (second) {
        // the `vcg-prod` bucket of rig results has no acceleration domain (HTTP 400 BucketAccelerateNotEnabled)
        const answer = toAppError(second)
        if (ctx.signal.aborted || answer.kind === 'cancelled' || answer.kind === 'io' || answer.kind === 'expired' || unreachable(answer)) throw second
        const { httpStatus: status = null, serverCode: code = null } = detailsOf(answer)
        ctx.log.warn(`${HUNYUAN_ID}: the COS acceleration domain answered ${String(status ?? answer.kind)}${code === null ? '' : ` ${String(code)}`}`)
        throw new AppFailure(
          appError(original.kind, original.message, {
            ...original,
            details: { ...detailsOf(original), accelerate: code === 'BucketAccelerateNotEnabled' ? 'not-enabled' : 'refused', accelerateHttpStatus: status, accelerateCode: code }
          }),
          { cause: first }
        )
      }
      ctx.log.info(`${HUNYUAN_ID}: result fetched through the COS acceleration domain`)
      return result
    }
  }
}
