// Text field that saves on blur or Enter and restores the stored value on Esc.

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Field, Input } from '@/ui'
import type { FieldLayout, InputProps } from '@/ui'

export interface TextSettingProps extends Omit<InputProps, 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyDown'> {
  value: string
  /** Resolves false when the save was refused. */
  onCommit: (next: string) => Promise<boolean> | boolean
  /** Error text, null = fine. */
  validate?: (draft: string) => string | null
  onMessage?: (message: string | null) => void
  onDraft?: (draft: string) => void
}

export function TextSetting({ value, onCommit, validate, onMessage, onDraft, ...props }: TextSettingProps) {
  // null = the stored value is shown
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(0)
  const sent = useRef<string | null>(null)

  // the text just sent comes back as the stored value while the user may be typing on
  useEffect(() => {
    if (saving > 0 || value === sent.current) return
    sent.current = null
    setDraft(null)
  }, [value])

  const message = draft !== null && validate !== undefined ? validate(draft.trim()) : null
  const report = useRef(onMessage)
  report.current = onMessage
  useEffect(() => {
    report.current?.(message)
  }, [message])

  const revert = (): void => {
    setDraft(null)
    onDraft?.(value)
  }

  const commit = async (): Promise<void> => {
    if (draft === null) return
    const next = draft.trim()
    if (saving > 0) {
      if (next === sent.current) return
    } else if (next === value) {
      revert()
      return
    }
    if (validate !== undefined && validate(next) !== null) return
    sent.current = next
    setSaving((count) => count + 1)
    let saved = false
    try {
      saved = await onCommit(next)
    } finally {
      setSaving((count) => count - 1)
      setDraft((current) => (current === draft ? null : current))
      if (!saved) onDraft?.(value)
    }
  }

  return (
    <Input
      value={draft ?? value}
      aria-busy={saving > 0 || undefined}
      onChange={(event) => {
        setDraft(event.target.value)
        onDraft?.(event.target.value.trim())
      }}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') void commit()
        else if (event.key === 'Escape' && draft !== null) {
          event.preventDefault()
          revert()
        }
      }}
      {...props}
    />
  )
}

export interface TextSettingFieldProps extends TextSettingProps {
  label?: ReactNode
  hint?: ReactNode
  layout?: FieldLayout
  labelWidth?: number | string
}

export function TextSettingField({ label, hint, layout, labelWidth, ...setting }: TextSettingFieldProps) {
  const [message, setMessage] = useState<string | null>(null)
  return (
    <Field label={label} hint={hint} error={message ?? undefined} layout={layout} labelWidth={labelWidth}>
      <TextSetting {...setting} onMessage={setMessage} />
    </Field>
  )
}
