// zod schema -> the JSON Schema subset that Anthropic structured outputs and OpenAI strict `json_schema` accept: closed
// objects, all properties required, no numeric or length limits, nullable as `anyOf`.

import { z } from 'zod'
import { AppFailure, appError } from '@shared/common'
import type { JsonObject, JsonValue } from '@shared/common'

const UNSUPPORTED_KEYWORDS = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'default',
  'examples'
])

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalise(node: JsonValue): JsonValue {
  if (Array.isArray(node)) return node.map(normalise)
  if (!isJsonObject(node)) return node

  const out: JsonObject = {}
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED_KEYWORDS.has(key)) continue
    // `minItems` may be 0 or 1
    if (key === 'minItems' && typeof value === 'number' && value > 1) continue
    if (key === 'properties' && isJsonObject(value)) {
      const props: JsonObject = {}
      for (const [name, schema] of Object.entries(value)) props[name] = normalise(schema)
      out[key] = props
      continue
    }
    out[key] = normalise(value)
  }

  if (out['type'] === 'object' || isJsonObject(out['properties'])) {
    const properties = isJsonObject(out['properties']) ? out['properties'] : {}
    out['type'] = 'object'
    out['properties'] = properties
    out['required'] = Object.keys(properties)
    out['additionalProperties'] = false
  }

  const type = out['type']
  if (Array.isArray(type)) {
    const { type: _dropped, ...rest } = out
    void _dropped
    return { anyOf: type.map((t) => (t === 'null' ? { type: 'null' } : { ...rest, type: t })) }
  }
  return out
}

export function toStrictJsonSchema(schema: z.ZodType<unknown>): JsonObject {
  let raw: unknown
  try {
    raw = z.toJSONSchema(schema)
  } catch (thrown) {
    throw new AppFailure(
      appError('internal', `Output schema cannot be expressed as JSON Schema: ${thrown instanceof Error ? thrown.message : String(thrown)}`),
      { cause: thrown }
    )
  }
  const normalised = normalise(raw as JsonValue)
  if (!isJsonObject(normalised)) throw new AppFailure(appError('internal', 'Output schema must be an object schema'))
  return normalised
}
