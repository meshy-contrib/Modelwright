// Library tables. Model, texture and image bytes stay on disk. `versions` holds typed blobs as JSON text plus columns
// for SQL filters and sorts, its `task_id` (provider task) is kept after `clearHandle`.
// No ON DELETE CASCADE, rows are removed in dependency order.

import type { Db, Migration } from '@main/db/types'
import { repairSearchIndex } from './search'

const LIBRARY_MIGRATION_OWNER = 'library'

/** SQLite uses the `images_task_result` index only for these exact expressions. */
export const TASK_RESULT_REQUEST = `(CASE WHEN json_valid(origin) THEN json_extract(origin, '$.collect.requestId') END)`
export const TASK_RESULT_KEY = `(CASE WHEN json_valid(origin) THEN json_extract(origin, '$.collect.key') END)`

const LIBRARY_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'assets, versions, files, images, search index',
    sql: `
CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  category TEXT NOT NULL,
  asset_type TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  favourite INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL,
  provider TEXT,
  prompt TEXT,
  batch_id TEXT,
  current_version_id TEXT NOT NULL,
  version_seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) WITHOUT ROWID;
CREATE INDEX assets_created ON assets (created_at);
CREATE INDEX assets_batch ON assets (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX assets_slug ON assets (lower(slug));

CREATE TABLE versions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets (id),
  parent_id TEXT,
  idx INTEGER NOT NULL,
  op TEXT NOT NULL,
  label TEXT,
  job_id TEXT,
  provenance TEXT,
  task_id TEXT,
  recipe TEXT NOT NULL,
  prompt TEXT,
  input_image_ids TEXT NOT NULL DEFAULT '[]',
  preset TEXT,
  model_path TEXT NOT NULL,
  model_format TEXT NOT NULL,
  kind TEXT NOT NULL,
  textured INTEGER NOT NULL DEFAULT 0,
  pbr INTEGER NOT NULL DEFAULT 0,
  rigged INTEGER NOT NULL DEFAULT 0,
  animated INTEGER NOT NULL DEFAULT 0,
  quad INTEGER NOT NULL DEFAULT 0,
  lods INTEGER NOT NULL DEFAULT 0,
  collider INTEGER NOT NULL DEFAULT 0,
  postprocessed INTEGER NOT NULL DEFAULT 0,
  stats TEXT,
  quality TEXT,
  acceptance TEXT,
  pipeline TEXT,
  triangles INTEGER,
  grade TEXT,
  thumb_rev INTEGER NOT NULL DEFAULT 0,
  turntable_rev INTEGER NOT NULL DEFAULT 0,
  thumb_error TEXT,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX versions_asset ON versions (asset_id, idx);
CREATE INDEX versions_task ON versions (task_id) WHERE task_id IS NOT NULL;

CREATE TABLE files (
  version_id TEXT NOT NULL REFERENCES versions (id),
  path TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  format TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT,
  label TEXT,
  PRIMARY KEY (version_id, path)
) WITHOUT ROWID;

CREATE TABLE version_images (
  version_id TEXT NOT NULL REFERENCES versions (id),
  image_id TEXT NOT NULL,
  PRIMARY KEY (version_id, image_id)
) WITHOUT ROWID;
CREATE INDEX version_images_image ON version_images (image_id);

CREATE TABLE images (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  has_alpha INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  origin TEXT NOT NULL,
  prep TEXT,
  metrics TEXT,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX images_sha ON images (sha256, kind);
CREATE INDEX images_kind ON images (kind, created_at);

CREATE VIRTUAL TABLE assets_fts USING fts5 (asset_id UNINDEXED, name, slug, prompt, tags, tokenize = 'trigram');
`
  },
  {
    version: 2,
    name: 'clean-up journal, case-folded search text',
    // `migrateLibrary` fills it, the text is folded in JS
    sql: `
CREATE TABLE library_journal (
  path TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE assets_folded (
  asset_id TEXT PRIMARY KEY,
  text TEXT NOT NULL
) WITHOUT ROWID;
`
  },
  {
    version: 3,
    name: 'quad flag of versions measured as quad models',
    // older versions stored `quad = 0` for imported FBX files (rule: `isQuadDominant`)
    sql: `
UPDATE versions SET quad = 1
 WHERE quad = 0
   AND json_valid(stats)
   AND json_extract(stats, '$.polygons.quads') > 0
   AND json_extract(stats, '$.polygons.quads') * 2 >
       json_extract(stats, '$.polygons.triangles') + json_extract(stats, '$.polygons.quads') + json_extract(stats, '$.polygons.ngons');
`
  },
  {
    version: 4,
    name: 'sample models of the demo provider, what a grade covers',
    // `sample`: made by the demo provider, processed versions inherit it.
    // `grade_scope`: `gradeScopeOf` of the acceptance report in SQL.
    sql: `
ALTER TABLE versions ADD COLUMN sample INTEGER NOT NULL DEFAULT 0;
ALTER TABLE versions ADD COLUMN grade_scope TEXT;

WITH RECURSIVE lineage (id, sample) AS (
  SELECT id, CASE WHEN json_valid(provenance) AND json_extract(provenance, '$.provider') = 'demo' THEN 1 ELSE 0 END
    FROM versions
   WHERE provenance IS NOT NULL OR op = 'import' OR parent_id IS NULL
  UNION
  SELECT v.id, l.sample
    FROM versions v JOIN lineage l ON v.parent_id = l.id
   WHERE v.provenance IS NULL AND v.op <> 'import'
)
UPDATE versions SET sample = 1 WHERE id IN (SELECT id FROM lineage WHERE sample = 1);

UPDATE versions SET grade_scope = CASE
    WHEN json_type(acceptance, '$.gatesJudged') = 'array'
     AND NOT EXISTS (SELECT 1 FROM json_each(versions.acceptance, '$.gatesJudged') WHERE value = 'A') THEN 'unmeasured'
    WHEN COALESCE(json_extract(acceptance, '$.provisional'),
                  NOT EXISTS (SELECT 1 FROM json_each(versions.acceptance, '$.gates') WHERE value = 'B')) THEN 'unprocessed'
    ELSE 'full' END
 WHERE acceptance IS NOT NULL AND json_valid(acceptance);
`
  },
  {
    version: 5,
    name: 'versions left unrigged by a failed rig step',
    sql: `
ALTER TABLE versions ADD COLUMN rig_skipped TEXT;
`
  },
  {
    version: 6,
    name: '拆件建模 plans',
    sql: `
CREATE TABLE IF NOT EXISTS parts_plans (
  asset_id TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
`
  },
  {
    version: 7,
    name: 'asset folders',
    // Folders and 「通用」. An asset named by `part-of:<id>` tags gets a folder with its parts and assemblies.
    // Ids are `fld_` + 20 hex characters, a subset of the base32 alphabet of `isId`.
    sql: `
CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  name TEXT,
  slug TEXT NOT NULL,
  system TEXT,
  seed_asset_id TEXT,
  cover_image_id TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
ALTER TABLE assets ADD COLUMN folder_id TEXT;
CREATE INDEX assets_folder ON assets (folder_id) WHERE folder_id IS NOT NULL;
INSERT INTO folders (id, name, slug, system, seed_asset_id, cover_image_id, sort, created_at, updated_at)
  VALUES ('fld_' || lower(hex(randomblob(10))), NULL, 'General', 'general', NULL, NULL, 0,
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
INSERT INTO folders (id, name, slug, system, seed_asset_id, cover_image_id, sort, created_at, updated_at)
  SELECT 'fld_' || lower(hex(randomblob(10))), t.name, t.slug, NULL, t.id, NULL, 0, t.created_at, t.created_at
    FROM assets t
   WHERE t.deleted_at IS NULL
     AND t.id IN (SELECT substr(j.value, 9) FROM assets a, json_each(a.tags) j WHERE j.value LIKE 'part-of:%' AND a.deleted_at IS NULL);
UPDATE assets SET folder_id = (SELECT f.id FROM folders f WHERE f.seed_asset_id = assets.id)
 WHERE folder_id IS NULL AND id IN (SELECT seed_asset_id FROM folders WHERE seed_asset_id IS NOT NULL);
UPDATE assets SET folder_id = (
    SELECT f.id FROM folders f
     WHERE f.seed_asset_id = (SELECT substr(j.value, 9) FROM json_each(assets.tags) j WHERE j.value LIKE 'part-of:%' LIMIT 1))
 WHERE folder_id IS NULL
   AND EXISTS (SELECT 1 FROM json_each(assets.tags) j WHERE j.value LIKE 'part-of:%');
`
  },
  {
    version: 8,
    name: 'one image per provider task result',
    // one image per request + result key (`origin.collect`)
    // IF NOT EXISTS: tests replay migrations
    sql: `
CREATE UNIQUE INDEX IF NOT EXISTS images_task_result ON images (${TASK_RESULT_REQUEST}, ${TASK_RESULT_KEY}) WHERE ${TASK_RESULT_REQUEST} IS NOT NULL;
`
  },
  {
    version: 9,
    name: 'clean-up notes name their library folder',
    sql: `
ALTER TABLE library_journal ADD COLUMN root TEXT;
ALTER TABLE library_journal ADD COLUMN root_id TEXT;
`
  },
  {
    version: 10,
    name: 'the digest a save is about to write',
    // digest `saveMotions` is about to write, identifies a save that was cut short
    sql: `
ALTER TABLE files ADD COLUMN pending_sha256 TEXT;
`
  }
]

export function migrateLibrary(db: Db): void {
  db.migrate(LIBRARY_MIGRATION_OWNER, LIBRARY_MIGRATIONS)
  repairSearchIndex(db)
}
