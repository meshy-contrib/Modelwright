import { useEffect } from 'react'
import { startConvertService } from './service'

export function ConvertHost() {
  useEffect(() => startConvertService(), [])
  return null
}
