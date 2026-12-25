import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { logToMain } from './stores'

// errors outside React (event handlers, timers, rejected promises) go to the main log, capped
let reported = 0
function report(kind: string, detail: unknown): void {
  if (reported >= 50) return
  reported++
  const text = detail instanceof Error ? (detail.stack ?? detail.message) : String(detail)
  logToMain('error', 'renderer', `${kind}: ${text}`)
}
window.addEventListener('error', (event) => report('uncaught error', event.error ?? event.message))
window.addEventListener('unhandledrejection', (event) => report('unhandled rejection', event.reason))

const container = document.getElementById('root')
if (container === null) throw new Error('index.html has no #root element')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
