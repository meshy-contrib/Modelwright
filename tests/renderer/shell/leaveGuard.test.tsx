// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { RouterProvider, createMemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitField } from '@/features/shell/back'
import { LeaveGuard, closeAskers, keepsWithinPage, useDirtyDrafts, useLeaveDirty } from '@/features/shell/leaveGuard'
import type { LeaveGuardText } from '@/features/shell/leaveGuard'
import { commit, createHistory, dropHistories, useHistories } from '@/lib/history'

function Draft({ id, dirty, text }: { id: string; dirty: boolean; text: LeaveGuardText }) {
  useLeaveDirty(id, dirty, text)
  return null
}

const MAPPING: LeaveGuardText = { title: 'mapping', description: 'joint mapping not saved', keeps: keepsWithinPage }
const SECRET: LeaveGuardText = { title: 'secret', description: 'key not saved' }

let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  dropHistories()
  document.body.replaceChildren()
})

const registered = (): string[] => [...useDirtyDrafts.getState().entries.keys()]

describe('useLeaveDirty', () => {
  it('registers a draft while it is dirty and mounted', async () => {
    const show = (mapping: boolean, secret: boolean) =>
      act(async () =>
        root.render(
          <>
            <Draft id="motion-mapping" dirty={mapping} text={MAPPING} />
            <Draft id="secret:tripo" dirty={secret} text={SECRET} />
          </>
        )
      )
    await show(false, false)
    expect(registered()).toEqual([])
    await show(false, true)
    await show(true, true)
    expect(registered()).toEqual(['secret:tripo', 'motion-mapping'])
    await show(true, false)
    expect(registered()).toEqual(['motion-mapping'])
    await act(async () => root.render(null))
    expect(registered()).toEqual([])
  })
})

describe('commitField', () => {
  it('saves the text of the field and keeps the focus there', async () => {
    let saved = ''
    await act(async () => root.render(<input defaultValue="WW_" onBlur={(event) => (saved = event.target.value)} />))
    const field = document.querySelector('input')!
    field.focus()
    await act(async () => commitField())
    expect(saved).toBe('WW_')
    expect(document.activeElement).toBe(field)
  })
})

describe('LeaveGuard', () => {
  async function open(drafts: ReadonlyArray<[id: string, text: LeaveGuardText]>) {
    const page = (
      <>
        <LeaveGuard />
        {drafts.map(([id, text]) => (
          <Draft key={id} id={id} dirty text={text} />
        ))}
      </>
    )
    const router = createMemoryRouter([{ path: '/workspace', element: page }, { path: '/home', element: null }], { initialEntries: ['/workspace'] })
    await act(async () => root.render(<RouterProvider router={router} />))
    return { router, go: (to: string) => act(async () => router.navigate(to)) }
  }

  it('asks about the first draft that a navigation would lose', async () => {
    const { router, go } = await open([['motion-mapping', MAPPING], ['secret:tripo', SECRET]])
    await go('/workspace?module=rig')
    expect(document.body.textContent).toContain('key not saved')
    expect(document.body.textContent).not.toContain('joint mapping not saved')
    expect(router.state.location.search).toBe('')
  })

  it('allows a navigation that keeps every draft', async () => {
    const { router, go } = await open([['motion-mapping', MAPPING]])
    await go('/workspace?module=rig')
    expect(router.state.location.search).toBe('?module=rig')
    await go('/home')
    expect(document.body.textContent).toContain('joint mapping not saved')
    expect(router.state.location.pathname).toBe('/workspace')
  })

  const close = async (): Promise<boolean> => {
    const event = new Event('beforeunload', { cancelable: true })
    await act(async () => void window.dispatchEvent(event))
    return event.defaultPrevented
  }

  it('asks once about the drafts of both studios before the window closes', async () => {
    await open([])
    const saved = createHistory('a')
    await act(async () => useHistories.setState({ docs: { 'parts-manual:v1': saved, 'motion-mapping:v2': saved } }))
    expect(await close()).toBe(false)
    const edited = commit(saved, 'b', 'step')
    await act(async () => useHistories.setState({ docs: { 'parts-manual:v1': edited, 'motion-mapping:v2': edited } }))
    expect(await close()).toBe(true)
    const dialogs = document.querySelectorAll('[role="alertdialog"]')
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]!.textContent).toContain('manual placement')
    expect(dialogs[0]!.textContent).toContain('joint mapping')
    await act(async () => dropHistories())
    expect(await close()).toBe(false)
  })

  it('waits for a panel that asks about the closing window itself', async () => {
    await open([])
    await act(async () => useHistories.setState({ docs: { 'motion-mapping:v2': commit(createHistory('a'), 'b', 'step') } }))
    const asks = (): boolean => true
    closeAskers.add(asks)
    await close()
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(0)
    closeAskers.delete(asks)
    await close()
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1)
  })
})
