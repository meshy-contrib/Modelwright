import { useState } from 'react'
import { ArrowRight, Type } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslation } from '@/i18n'
import { workspacePath } from '@/lib/paths'
import { Button, Input, cn } from '@/ui'

/** Kept while another page is open. */
let typed = ''

/** Opens the generate panel in text mode with this prompt. */
export function TextEntry({ className }: { className?: string }) {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  const [prompt, setPrompt] = useState(typed)
  const trimmed = prompt.trim()

  return (
    <form
      className={cn('flex min-w-0 items-center gap-2', className)}
      onSubmit={(event) => {
        event.preventDefault()
        if (trimmed === '') return
        typed = ''
        useWorkspace.getState().seedGenerate({ kind: 'text', prompt: trimmed })
        void navigate(workspacePath({ module: 'generate' }))
      }}
    >
      <Input
        size="lg"
        value={prompt}
        maxLength={1000}
        placeholder={t('text.placeholder')}
        aria-label={t('text.label')}
        prefix={<Type aria-hidden />}
        className="flex-1"
        onChange={(event) => {
          typed = event.target.value
          setPrompt(typed)
        }}
      />
      <Button type="submit" size="lg" variant="secondary" disabled={trimmed === ''} trailingIcon={<ArrowRight aria-hidden />}>
        {t('text.submit')}
      </Button>
    </form>
  )
}
