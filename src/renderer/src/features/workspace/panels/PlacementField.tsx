export interface PlacementFieldProps {
  label: string
  value: number
  step: string
  min?: string
  onValue: (value: number) => void
}

/** Uncontrolled, so that a typed "-" stays. The owner re-keys it when the value changes from outside. */
export function PlacementField({ label, value, step, min, onValue }: PlacementFieldProps) {
  return (
    <label className="flex flex-col gap-0.5">
      {label}
      <input
        type="number"
        step={step}
        min={min}
        className="w-full rounded border border-line bg-transparent px-1 py-0.5 text-xs text-fg"
        defaultValue={value}
        onChange={(event) => {
          if (event.target.value !== '') onValue(Number(event.target.value))
        }}
        onBlur={(event) => {
          // an empty field or a scale of 0 was not taken
          event.target.value = String(value)
        }}
      />
    </label>
  )
}
