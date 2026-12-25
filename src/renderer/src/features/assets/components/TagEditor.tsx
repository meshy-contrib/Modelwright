import { useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { cn, controlFrame, focusFrameField } from '@/ui'
import { TAGS_MAX, TAG_MAX_LENGTH, mergeTags, parseTags } from '../model'

export interface TagEditorProps {
  tags: readonly string[]
  onChange: (tags: string[]) => void
  label: string
  placeholder?: string
  disabled?: boolean
  className?: string
}

export function TagEditor({ tags, onChange, label, placeholder, disabled = false, className }: TagEditorProps) {
  const { t } = useTranslation('assets')
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const problemId = useId()

  const commit = (text: string): boolean => {
    const typed = parseTags(text)
    if (typed.length === 0) {
      setDraft('')
      setProblem(null)
      return true
    }
    if (typed.some((tag) => tag.length > TAG_MAX_LENGTH)) {
      setProblem(t('tagsDialog.tooLong'))
      return false
    }
    const merged = mergeTags(tags, typed)
    if (merged.length > TAGS_MAX) {
      setProblem(t('tagsDialog.tooMany'))
      return false
    }
    setDraft('')
    setProblem(null)
    if (merged.length !== tags.length) onChange(merged)
    return true
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div
        data-invalid={problem !== null || undefined}
        data-disabled={disabled || undefined}
        className={cn(controlFrame({ size: 'md' }), 'h-auto min-h-8 flex-wrap gap-1 px-1.5 py-1')}
        onMouseDown={focusFrameField}
      >
        {tags.map((tag) => (
          <span key={tag} className="inline-flex h-[22px] max-w-full items-center gap-0.5 rounded-xs bg-hover pr-0.5 pl-1.5 text-sm text-fg">
            <span className="truncate">{tag}</span>
            {!disabled && (
              <button
                type="button"
                aria-label={t('info.removeTag', { tag })}
                className="flex size-4 shrink-0 cursor-default items-center justify-center rounded-xs text-subtle transition-colors duration-150 hover:bg-active hover:text-fg"
                onClick={() => onChange(tags.filter((other) => other !== tag))}
              >
                <X aria-hidden className="size-3" />
              </button>
            )}
          </span>
        ))}
        <input
          ref={input}
          value={draft}
          disabled={disabled}
          aria-label={label}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem !== null ? problemId : undefined}
          placeholder={tags.length === 0 || draft !== '' ? placeholder : undefined}
          spellCheck={false}
          autoComplete="off"
          className="h-[22px] min-w-24 flex-1 bg-transparent px-1 text-base text-fg outline-none placeholder:text-subtle disabled:cursor-not-allowed"
          onChange={(event) => {
            const text = event.target.value
            setProblem(null)
            if (/[,，;；\n]/u.test(text) && !(event.nativeEvent as InputEvent).isComposing) {
              const cut = Math.max(text.lastIndexOf(','), text.lastIndexOf('，'), text.lastIndexOf(';'), text.lastIndexOf('；'), text.lastIndexOf('\n'))
              if (commit(text.slice(0, cut))) setDraft(text.slice(cut + 1))
              else setDraft(text)
              return
            }
            setDraft(text)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              if (draft.trim() === '') return
              // keep Enter from pressing the dialog's default button
              event.preventDefault()
              event.stopPropagation()
              commit(draft)
            } else if (event.key === 'Backspace' && draft === '' && tags.length > 0) {
              event.preventDefault()
              onChange(tags.slice(0, -1))
            } else if (event.key === 'Escape' && draft !== '') {
              event.preventDefault()
              event.stopPropagation()
              setDraft('')
              setProblem(null)
            }
          }}
          onBlur={() => {
            if (draft.trim() !== '') commit(draft)
          }}
        />
      </div>
      {problem !== null && (
        <p id={problemId} role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  )
}
