import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { isModelFile } from '@/features/assets/model'
import { isEditableTarget, modalLayerOpen } from '@/hooks'
import { isPictureFile } from '@/lib/pictures'
import { AttentionCallout } from './AttentionCallout'
import { Gallery } from './gallery/Gallery'
import { Hero } from './hero/Hero'
import { DropList } from './quickdrop/DropList'
import { takeFiles, useCanQuickDrop } from './quickdrop/QuickDropZone'
import { addRemoteDrop } from './quickdrop/store'

/** Files, or the address of an image dragged from a browser. */
function carriesPicture(event: DragEvent<HTMLElement>): boolean {
  const types = Array.from(event.dataTransfer.types)
  return types.includes('Files') || types.includes('text/uri-list')
}

function droppedAddress(event: DragEvent<HTMLElement>): string | null {
  const first = event.dataTransfer
    .getData('text/uri-list')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('#'))
  return first !== undefined && /^https:\/\//i.test(first) ? first : null
}

export default function HomePage() {
  const canDrop = useCanQuickDrop()
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const files = Array.from(event.clipboardData?.files ?? []).filter(isPictureFile)
      if (files.length === 0 || modalLayerOpen()) return
      // Office and browsers put a picture next to copied text
      if (isEditableTarget(event.target) && event.clipboardData?.types.includes('text/plain') === true) return
      event.preventDefault()
      if (canDrop) takeFiles(files, { pasted: true })
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [canDrop])

  const onDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesPicture(event)) return
    depth.current += 1
    setDragging(true)
  }
  const onDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesPicture(event)) return
    depth.current = Math.max(0, depth.current - 1)
    if (depth.current === 0) setDragging(false)
  }
  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesPicture(event)) return
    // keeps the window from opening the file
    event.preventDefault()
    // models have no type here; they are imported without a key
    const mayHoldModel = Array.from(event.dataTransfer.items).some((item) => item.kind === 'file' && !item.type.startsWith('image/'))
    event.dataTransfer.dropEffect = canDrop || mayHoldModel ? 'copy' : 'none'
  }
  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    depth.current = 0
    setDragging(false)
    if (!carriesPicture(event)) return
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) {
      if (event.defaultPrevented) return
      event.preventDefault()
      // pictures need a key
      takeFiles(canDrop || files.some((file) => isModelFile(file.name)) ? files : files.filter((file) => !isPictureFile(file)))
      return
    }
    // image dragged from a web page
    const address = droppedAddress(event)
    event.preventDefault()
    if (address !== null && canDrop) addRemoteDrop(address)
  }

  return (
    <div className="size-full overflow-y-auto [scrollbar-gutter:stable]" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
      <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-8 pt-7 pb-12">
        <AttentionCallout />
        <Hero dragging={dragging} />
        <DropList />
        <Gallery />
      </div>
    </div>
  )
}
