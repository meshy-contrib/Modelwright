import type { SkirtPolicy } from '@/viewer/skirtUpright'
import { Bone, Box, Camera, Diamond, Eclipse, Grid3x3, Maximize, Rotate3d, RotateCcw, Shield, Sun, Triangle, View, Shirt } from 'lucide-react'
import { useFormat, useTranslation } from '@/i18n'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
  ToolbarToggle
} from '@/ui'
import { RENDER_MODES, VIEW_PRESETS } from '@/viewer'
import type { LodLevelInfo, RenderMode, ViewPreset } from '@/viewer'
import { DEFAULT_VIEW, useViewStore } from './viewStore'

const TEXT_ITEM = 'w-auto! px-2 text-sm'

export function DisplayModeToolbar() {
  const { t } = useTranslation('workspace')
  const mode = useViewStore((s) => s.renderMode)
  const patch = useViewStore((s) => s.patch)
  return (
    <Toolbar aria-label={t('viewport.mode.label')}>
      <ToolbarGroup value={mode} onValueChange={(value) => patch({ renderMode: value as RenderMode })} aria-label={t('viewport.mode.label')}>
        {RENDER_MODES.map((id, index) => (
          <ToolbarToggle key={id} value={id} label={t(`viewport.mode.${id}.hint`)} shortcut={String(index + 1)} className={TEXT_ITEM}>
            {t(`viewport.mode.${id}.name`)}
          </ToolbarToggle>
        ))}
      </ToolbarGroup>
    </Toolbar>
  )
}

export interface ModelToolbarProps {
  lods: readonly LodLevelInfo[]
  lod: number | 'auto'
  onLod: (level: number) => void
  hasColliders: boolean
  hasSkeleton: boolean
  /** No LOD or skirt policy change during a paint stroke. */
  paintLocked?: boolean
}

export function ModelToolbar({ lods, lod, onLod, hasColliders, hasSkeleton, paintLocked = false }: ModelToolbarProps) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const colliders = useViewStore((s) => s.colliders)
  const skeleton = useViewStore((s) => s.skeleton)
  const skirt = useViewStore((s) => s.skirt)
  const patch = useViewStore((s) => s.patch)
  const nextSkirt: Record<SkirtPolicy, SkirtPolicy> = { auto: 'off', off: 'legacy', legacy: 'auto' }
  const chain = lods.length > 1
  if (!chain && !hasColliders && !hasSkeleton) return null
  const shown = lod === 'auto' ? (lods[0]?.level ?? 0) : lod
  return (
    <Toolbar aria-label={t('viewport.model.label')}>
      {chain && (
        <ToolbarGroup value={String(shown)} onValueChange={(value) => onLod(Number(value))} aria-label={t('viewport.model.lodGroup')}>
          {lods.map((level) => (
            <ToolbarToggle
              key={level.level}
              value={String(level.level)}
              label={paintLocked ? t('viewport.model.paintLocked') : t('viewport.model.lodHint', { level: level.level, triangles: f.number(level.triangles) })}
              className={`${TEXT_ITEM} tabular-nums`}
              disabled={paintLocked}
            >
              {t('viewport.model.lod', { level: level.level })}
            </ToolbarToggle>
          ))}
        </ToolbarGroup>
      )}
      {chain && (hasColliders || hasSkeleton) && <ToolbarSeparator />}
      {hasColliders && (
        <ToolbarToggle label={t('viewport.model.colliders')} pressed={colliders} onPressedChange={(pressed) => patch({ colliders: pressed })}>
          <Shield aria-hidden />
        </ToolbarToggle>
      )}
      {hasSkeleton && (
        <ToolbarToggle label={t('viewport.model.skeleton')} pressed={skeleton} onPressedChange={(pressed) => patch({ skeleton: pressed })}>
          <Bone aria-hidden />
        </ToolbarToggle>
      )}
      {hasSkeleton && (
        <ToolbarToggle label={paintLocked ? t('viewport.model.paintLocked') : t(`viewport.model.skirt.${skirt}`)} pressed={skirt !== 'off'} disabled={paintLocked} onPressedChange={() => patch({ skirt: nextSkirt[skirt] })}>
          <Shirt aria-hidden />
        </ToolbarToggle>
      )}
    </Toolbar>
  )
}

export interface CameraToolbarProps {
  orientation?: 'horizontal' | 'vertical'
  disabled: boolean
  onView: (preset: ViewPreset) => void
  onFit: () => void
  onReset: () => void
  onScreenshot: () => void
  capturing: boolean
}

export function CameraToolbar({ orientation = 'horizontal', disabled, onView, onFit, onReset, onScreenshot, capturing }: CameraToolbarProps) {
  const { t } = useTranslation('workspace')
  const vertical = orientation === 'vertical'
  const tip = vertical ? 'left' : undefined
  return (
    <Toolbar orientation={orientation} aria-label={t('viewport.camera.label')}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <ToolbarButton label={t('viewport.camera.presets')} tooltipSide={tip}>
            <View aria-hidden />
          </ToolbarButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side={vertical ? 'left' : 'bottom'} align={vertical ? 'start' : 'end'} className="min-w-36">
          {VIEW_PRESETS.map((preset) => (
            <DropdownMenuItem key={preset} onSelect={() => onView(preset)}>
              {t(`viewport.camera.${preset}`)}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={<RotateCcw aria-hidden />} onSelect={onReset}>
            {t('viewport.camera.reset')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolbarButton label={t('viewport.camera.fit')} shortcut="F" tooltipSide={tip} disabled={disabled} onClick={onFit}>
        <Maximize aria-hidden />
      </ToolbarButton>
      <ToolbarSeparator />
      <ToolbarButton label={t('viewport.camera.screenshot')} tooltipSide={tip} disabled={disabled || capturing} onClick={onScreenshot}>
        <Camera aria-hidden />
      </ToolbarButton>
    </Toolbar>
  )
}

export function OverlayToolbar({ polygons }: { polygons: boolean }) {
  const { t } = useTranslation('workspace')
  const wireframe = useViewStore((s) => s.wireframe)
  const triangulated = useViewStore((s) => s.triangulated)
  const flatShading = useViewStore((s) => s.flatShading)
  const grid = useViewStore((s) => s.grid)
  const shadow = useViewStore((s) => s.shadow)
  const autoRotate = useViewStore((s) => s.autoRotate)
  const envRotation = useViewStore((s) => s.envRotation)
  const envIntensity = useViewStore((s) => s.envIntensity)
  const patch = useViewStore((s) => s.patch)
  const resetLighting = useViewStore((s) => s.resetLighting)
  const lightingChanged = envRotation !== DEFAULT_VIEW.envRotation || envIntensity !== DEFAULT_VIEW.envIntensity
  return (
    <Toolbar orientation="vertical" aria-label={t('viewport.overlay.label')}>
      <ToolbarToggle
        label={t(polygons && !triangulated ? 'viewport.overlay.wireframeQuad' : 'viewport.overlay.wireframe')}
        shortcut="W"
        pressed={wireframe}
        onPressedChange={(pressed) => patch({ wireframe: pressed })}
      >
        <Box aria-hidden />
      </ToolbarToggle>
      {polygons && wireframe && (
        <ToolbarToggle label={t('viewport.overlay.triangulated')} pressed={triangulated} onPressedChange={(pressed) => patch({ triangulated: pressed })}>
          <Triangle aria-hidden />
        </ToolbarToggle>
      )}
      <ToolbarToggle label={t('viewport.overlay.flat')} pressed={flatShading} onPressedChange={(pressed) => patch({ flatShading: pressed })}>
        <Diamond aria-hidden />
      </ToolbarToggle>
      <ToolbarSeparator />
      <ToolbarToggle label={t('viewport.overlay.grid')} shortcut="G" pressed={grid} onPressedChange={(pressed) => patch({ grid: pressed })}>
        <Grid3x3 aria-hidden />
      </ToolbarToggle>
      <ToolbarToggle label={t('viewport.overlay.shadow')} pressed={shadow} onPressedChange={(pressed) => patch({ shadow: pressed })}>
        <Eclipse aria-hidden />
      </ToolbarToggle>
      <Popover>
        <PopoverTrigger asChild>
          <ToolbarButton label={t('viewport.overlay.lighting')} className={lightingChanged ? 'text-accent-text' : undefined}>
            <Sun aria-hidden />
          </ToolbarButton>
        </PopoverTrigger>
        <PopoverContent side="right" align="start" className="w-64">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-base font-semibold text-fg">{t('viewport.lighting.title')}</span>
              <Button size="sm" variant="ghost" className="-mr-1.5 h-6 px-1.5" disabled={!lightingChanged} onClick={resetLighting}>
                {t('viewport.lighting.reset')}
              </Button>
            </div>
            <div className="flex flex-col gap-1 text-sm text-muted">
              <span>{t('viewport.lighting.rotation')}</span>
              <Slider
                aria-label={t('viewport.lighting.rotation')}
                min={0}
                max={360}
                step={5}
                value={envRotation}
                unit="°"
                onValueChange={(value) => patch({ envRotation: value })}
              />
            </div>
            <div className="flex flex-col gap-1 text-sm text-muted">
              <span>{t('viewport.lighting.intensity')}</span>
              <Slider
                aria-label={t('viewport.lighting.intensity')}
                min={0}
                max={2.5}
                step={0.05}
                value={envIntensity}
                formatValue={(value) => value.toFixed(2)}
                onValueChange={(value) => patch({ envIntensity: value })}
              />
            </div>
          </div>
        </PopoverContent>
      </Popover>
      <ToolbarToggle label={t('viewport.overlay.autoRotate')} pressed={autoRotate} onPressedChange={(pressed) => patch({ autoRotate: pressed })}>
        <Rotate3d aria-hidden />
      </ToolbarToggle>
    </Toolbar>
  )
}
