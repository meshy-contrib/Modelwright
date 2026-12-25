# Changelog

## [0.1.39] - 2026-12-25

- Japanese interface and README.
- Fixed face smoothing keeping the old mesh when another version of a character is sent.
- "Standing Death" and "Standing Walk" no longer count as standing clips when the default state is chosen.
- Chinese and Japanese clip names are recognized.
- Idle, walk and run clips inside a model file loop; jumps, hits and deaths play once.
- `PlaygroundController` no longer has `ContactNote`, `ContactLift`, `ContactPoints` and `InputUnavailable`.
- MIT license, see `LICENSE.md`.

## [0.1.38] - 2026-12-03

- Files you made or edited are kept; new ones go beside them (`Body_2.mat`, `<slug>_2.prefab`).
- One file per material. GLB materials with vertex colors, a second UV set or texture transforms keep the importer's material.
- Mesh and Convex colliders cover every part of the model.
- LOD screen heights are the ones set in Modelwright.
- Playground: the character is centered and stands on the ground.

## [0.1.37] - 2026-12-01

- Same wording as the desktop app.

## [0.1.36] - 2026-11-21

- "World origin" places the model at the origin.
- Fixed the ground height for models made of several parts.

## [0.1.35] - 2026-11-20

- New models find a free spot in the scene and stand on the ground.
- Fixed the Inspector showing the old model after an update.

## [0.1.34] - 2026-11-12

- Playground works with the Input System package.

## [0.1.33] - 2026-11-11

- Playground: smoother fades between standing, walking and running.

## [0.1.32] - 2026-11-10

- Fixed mesh copies being removed while the prefab still used them.
- Playground: walk and run switch in step at any playback speed.

## [0.1.31] - 2026-11-09

- Playground: characters facing ±X walk forward.

## [0.1.30] - 2026-11-09

- Turning face smoothing off removes the unused mesh copy.
- Playground: steadier feet during fades.

## [0.1.29] - 2026-11-09

- Models keep their own skin; skirt re-skinning is off by default.

## [0.1.28] - 2026-11-09

- Playground: walk and run switch in step.
- Fixed the open scene being marked as modified after a first delivery.

## [0.1.27] - 2026-11-08

- Playground: feet stay on the floor when starting and stopping.

## [0.1.26] - 2026-11-08

- Playground controls only the Animator Controller made by the plugin.

## [0.1.25] - 2026-11-08

- Fixed walk and run speed for scaled models.

## [0.1.24] - 2026-11-07

- Playground matches walk and run speed to the clip.
- State changes cross-fade.

## [0.1.23] - 2026-11-02

- Characters with skirt helper joints use their own clips for the skirt.

## [0.1.22] - 2026-10-29

- One state per clip, also for clips with the same name.

## [0.1.21] - 2026-10-28

- `Animator.Play(clip.name)` finds every generated state.

## [0.1.20] - 2026-10-28

- One-shot clips no longer loop.

## [0.1.19] - 2026-10-28

- Fixed a false skin-stretch warning for Meshy rigs.

## [0.1.8] - 2026-10-25

- Playground scene (试机场): walk and run with a generated character.
- Mixamo clips play on Tripo rigs through Humanoid retargeting.

## [0.1.7] - 2026-10-13

- Face smoothing for anime-style characters.
- Better skirt stabiliser for long dresses.

## [0.1.5] - 2026-10-12

- Skirt stabiliser (裙摆保形).

## [0.1.4] - 2026-10-12

- Fixed rigged characters disappearing in Play Mode in Unity 6.

## [0.1.3] - 2026-10-09

- Placeholder takes in rigged FBX files are skipped.

## [0.1.2] - 2026-10-09

- Rigged models get an Animator Controller with one state per clip.

## [0.1.1] - 2026-10-08

- Fixed white materials in Unity 6.
- Sending a model again updates the instance in the scene.

## [0.1.0] - 2026-10-04

- First version.
