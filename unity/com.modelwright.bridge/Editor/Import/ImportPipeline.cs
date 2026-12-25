using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using UnityEditor;
using UnityEngine;
using Debug = UnityEngine.Debug;
using Object = UnityEngine.Object;

namespace Modelwright.Bridge
{
    /// <summary>Also runs in import workers: no project settings here.</summary>
    internal static class ManifestIO
    {
        struct Entry { public string path; public long stamp; public ModelwrightManifest manifest; }

        static readonly Dictionary<string, Entry> s_ByDir = new Dictionary<string, Entry>();

        public static void ClearCache() { s_ByDir.Clear(); }

        public static ModelwrightManifest Load(string manifestAssetPath)
        {
            string error;
            return Load(manifestAssetPath, out error);
        }

        public static ModelwrightManifest Load(string manifestAssetPath, out string error)
        {
            error = null;
            try
            {
                if (!File.Exists(manifestAssetPath))
                {
                    error = L.T("找不到清单文件：", "Manifest file not found: ", "マニフェストファイルが見つかりません：") + manifestAssetPath;
                    return null;
                }
                var m = JsonUtility.FromJson<ModelwrightManifest>(File.ReadAllText(manifestAssetPath));
                if (m != null && m.schema != 1)
                {
                    error = L.T("插件版本过旧，请在模匠的「引擎」页升级。", "This plugin is too old. Upgrade it on Modelwright's Engine page.", "プラグインのバージョンが古くなっています。Modelwright の「エンジン」ページで更新してください。");
                    return null;
                }
                string bad = BadField(m);
                if (bad == null) return m;
                error = L.T("清单文件无效（" + bad + "），请在模匠中重新发送。", "The manifest file is not valid (" + bad + "). Send the model again from Modelwright.", "マニフェストファイルが無効です（" + bad + "）。Modelwright から再送信してください。");
                return null;
            }
            catch (Exception e)
            {
                error = L.T("无法读取清单文件：", "Could not read the manifest file: ", "マニフェストファイルを読み込めませんでした：") + e.Message;
                return null;
            }
        }

        static string BadField(ModelwrightManifest m)
        {
            if (m == null) return "schema";
            if (!IsSafeName(m.slug)) return "slug";
            if (string.IsNullOrEmpty(m.assetId)) return "assetId";
            if (m.model == null || !IsSafeName(m.model.file)) return "model.file";
            if (m.textures != null)
                for (int i = 0; i < m.textures.Length; i++)
                    if (m.textures[i] == null || !IsSafeName(m.textures[i].file)) return "textures[" + i + "].file";
            if (m.animations != null)
                for (int i = 0; i < m.animations.Length; i++)
                    if (m.animations[i] == null || !IsSafeName(m.animations[i].file)) return "animations[" + i + "].file";
            if (m.materials != null)
                for (int i = 0; i < m.materials.Length; i++)
                {
                    ManifestMaterial mm = m.materials[i];
                    if (mm == null || !IsSafeName(mm.name)) return "materials[" + i + "].name";
                    if (!IsSafeNameOrEmpty(mm.baseColor) || !IsSafeNameOrEmpty(mm.normal) || !IsSafeNameOrEmpty(mm.mask) || !IsSafeNameOrEmpty(mm.emission))
                        return "materials[" + i + "]";
                }
            return null;
        }

        static readonly char[] s_Forbidden = { '/', '\\', ':', '*', '?', '"', '<', '>', '|' };

        public static bool IsSafeName(string name)
        {
            if (string.IsNullOrEmpty(name) || name.Length > 200) return false;
            if (name == "." || name == ".." || name.IndexOfAny(s_Forbidden) >= 0) return false;
            for (int i = 0; i < name.Length; i++) if (name[i] < ' ') return false;
            return true;
        }

        static bool IsSafeNameOrEmpty(string name)
        {
            return string.IsNullOrEmpty(name) || IsSafeName(name);
        }

        public static ManifestImport ImportOf(ModelwrightManifest m)
        {
            ManifestImport imp = m.import;
            if (imp == null || string.IsNullOrEmpty(imp.animationType))
            {
                imp = new ManifestImport
                {
                    scale = 1f, meshCompression = "off", importBlendShapes = true, bakeAxisConversion = true,
                    animationType = "none", collider = "project", lodGroup = true, createPrefab = true, face = "off"
                };
            }
            return imp;
        }

        public static bool IsGltf(ModelwrightManifest m)
        {
            return m.model.format == "glb";
        }

        public static string Marker(ModelwrightManifest m)
        {
            return BridgeConstants.UserDataMarker + m.assetId + ":" + m.revision;
        }

        /// <summary>Matches the marker and "marker+suffix".</summary>
        public static bool HasMarker(string userData, string marker)
        {
            if (string.IsNullOrEmpty(userData)) return false;
            return userData == marker || userData.StartsWith(marker + "+", StringComparison.Ordinal);
        }

        public static string DirOf(string assetPath)
        {
            int i = assetPath.LastIndexOf('/');
            return i < 0 ? string.Empty : assetPath.Substring(0, i);
        }

        public static string SidecarPathIn(string dir)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return null;
            string[] files = Directory.GetFiles(dir, "*" + BridgeConstants.SidecarSuffix);
            if (files.Length == 0) return null;
            if (files.Length > 1) Array.Sort(files, StringComparer.OrdinalIgnoreCase);
            return files[0].Replace('\\', '/');
        }

        public static ModelwrightManifest FindFor(string assetPath, out string manifestPath)
        {
            manifestPath = null;
            string dir = DirOf(assetPath);
            if (dir.Length == 0) return null;
            try
            {
                string sidecar = SidecarPathIn(dir);
                if (sidecar == null) { s_ByDir.Remove(dir); return null; }
                var info = new FileInfo(sidecar);
                if (!info.Exists) { s_ByDir.Remove(dir); return null; }
                long stamp = info.LastWriteTimeUtc.Ticks ^ (info.Length << 20);
                Entry e;
                if (!s_ByDir.TryGetValue(dir, out e) || e.path != sidecar || e.stamp != stamp)
                {
                    e = new Entry { path = sidecar, stamp = stamp, manifest = Load(sidecar) };
                    s_ByDir[dir] = e;
                }
                if (e.manifest == null) return null;
                manifestPath = sidecar;
                return e.manifest;
            }
            catch (IOException)
            {
                // sidecar being replaced: EnsureConfigured imports the asset again later
                return null;
            }
            catch (UnauthorizedAccessException)
            {
                return null;
            }
        }
    }

    /// <summary>A model or texture callback in this class makes Unity re-import every model and texture of the project
    /// when the plugin changes.</summary>
    internal sealed class ModelwrightAssetPreprocessor : AssetPostprocessor
    {
        void OnPreprocessAsset()
        {
            string path = assetPath;
            if (path == null || !path.StartsWith("Assets/", StringComparison.Ordinal)) return;
            if (!IsCandidate(path)) return;

            AssetImporter importer = assetImporter;
            var model = importer as ModelImporter;
            var texture = importer as TextureImporter;
            if (model == null && texture == null) return;

            string manifestPath;
            ModelwrightManifest m = ManifestIO.FindFor(path, out manifestPath);
            if (m == null) return;

            string file = Path.GetFileName(path);
            if (!IsListed(m, file)) return;

            if (context != null) context.DependsOnSourceAsset(manifestPath);

            // once per revision, later Inspector edits stay
            string marker = ManifestIO.Marker(m);
            if (ManifestIO.HasMarker(importer.userData, marker)) return;

            bool applied = texture != null ? ConfigureTexture(texture, m, file) : ConfigureModel(model, m, file);
            if (applied) importer.userData = marker;
        }

        static readonly string[] s_Extensions = { ".fbx", ".obj", ".png", ".jpg", ".jpeg", ".tga", ".exr" };

        static bool IsCandidate(string path)
        {
            for (int i = 0; i < s_Extensions.Length; i++)
                if (path.EndsWith(s_Extensions[i], StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        static bool IsListed(ModelwrightManifest m, string file)
        {
            if (string.Equals(m.model.file, file, StringComparison.OrdinalIgnoreCase)) return true;
            if (FindTexture(m, file) != null) return true;
            return FindAnimation(m, file) != null;
        }

        static ManifestTexture FindTexture(ModelwrightManifest m, string file)
        {
            if (m.textures == null) return null;
            for (int i = 0; i < m.textures.Length; i++)
                if (string.Equals(m.textures[i].file, file, StringComparison.OrdinalIgnoreCase)) return m.textures[i];
            return null;
        }

        static ManifestAnimation FindAnimation(ModelwrightManifest m, string file)
        {
            if (m.animations == null) return null;
            for (int i = 0; i < m.animations.Length; i++)
                if (string.Equals(m.animations[i].file, file, StringComparison.OrdinalIgnoreCase)) return m.animations[i];
            return null;
        }

        static bool ConfigureTexture(TextureImporter ti, ModelwrightManifest m, string file)
        {
            ManifestTexture t = FindTexture(m, file);
            if (t == null) return false;

            bool isNormal = t.role == "normal";
            // Unity 6000.6 can import a square 2048 px texture as TextureCube
            ti.textureShape = TextureImporterShape.Texture2D;
            ti.textureType = isNormal ? TextureImporterType.NormalMap : TextureImporterType.Default;
            if (!isNormal) ti.sRGBTexture = t.role == "mask" ? false : t.sRGB;
            ti.flipGreenChannel = isNormal && t.flipGreen;       // glTF normals are +Y, as in Unity
            ti.alphaSource = t.hasAlpha && !isNormal ? TextureImporterAlphaSource.FromInput : TextureImporterAlphaSource.None;
            ti.alphaIsTransparency = t.role == "baseColor" && t.hasAlpha;
            ti.mipmapEnabled = true;
            ti.wrapMode = TextureWrapMode.Repeat;
            ti.anisoLevel = 4;
            ti.isReadable = false;
            ti.maxTextureSize = t.maxSize > 0 ? t.maxSize : 2048;
            ti.textureCompression = TextureImporterCompression.Compressed;
            return true;
        }

        static bool ConfigureModel(ModelImporter mi, ModelwrightManifest m, string file)
        {
            bool isMain = string.Equals(m.model.file, file, StringComparison.OrdinalIgnoreCase);
            if (!isMain && FindAnimation(m, file) == null) return false;

            ManifestImport imp = ManifestIO.ImportOf(m);

            mi.globalScale = imp.scale > 0f ? imp.scale : 1f;
            mi.useFileScale = true;
            // Rigged files too: a Humanoid avatar from an unbaked Tripo FBX (Armature scaled 100) puts the hips about
            // 10^6 units away when Play starts (Unity 6000.6).
            mi.bakeAxisConversion = imp.bakeAxisConversion;
            mi.importBlendShapes = imp.importBlendShapes;
            mi.importVisibility = false;
            mi.importCameras = false;
            mi.importLights = false;
            mi.isReadable = imp.readWrite;
            mi.keepQuads = imp.keepQuads;
            mi.weldVertices = true;
            mi.indexFormat = ModelImporterIndexFormat.Auto;
            mi.generateSecondaryUV = isMain && imp.generateLightmapUVs;
            mi.addCollider = false;
            mi.meshCompression = ParseCompression(imp.meshCompression);
            mi.importNormals = ModelImporterNormals.Import;
            mi.importTangents = ModelImporterTangents.CalculateMikk;
#if UNITY_6000_2_OR_NEWER
            mi.generateMeshLods = isMain && imp.generateMeshLods; // from 6000.2
#endif
            // embedded materials serve as name carriers, the prefab overrides every slot
            mi.materialImportMode = isMain ? ModelImporterMaterialImportMode.ImportViaMaterialDescription : ModelImporterMaterialImportMode.None;
            mi.materialLocation = ModelImporterMaterialLocation.InPrefab;
            mi.materialName = ModelImporterMaterialName.BasedOnMaterialName;

            switch (imp.animationType)
            {
                case "humanoid":
                    mi.animationType = ModelImporterAnimationType.Human;
                    mi.autoGenerateAvatarMappingIfUnspecified = true;
                    mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
                    mi.importAnimation = true;
                    break;
                case "generic":
                    mi.animationType = ModelImporterAnimationType.Generic;
                    mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
                    mi.importAnimation = true;
                    break;
                default:
                    mi.animationType = ModelImporterAnimationType.None;
                    mi.importAnimation = false;
                    break;
            }
            return true;
        }

        static ModelImporterMeshCompression ParseCompression(string s)
        {
            switch (s)
            {
                case "low": return ModelImporterMeshCompression.Low;
                case "medium": return ModelImporterMeshCompression.Medium;
                case "high": return ModelImporterMeshCompression.High;
                default: return ModelImporterMeshCompression.Off;
            }
        }

        static void OnPostprocessAllAssets(string[] importedAssets, string[] deletedAssets, string[] movedAssets, string[] movedFromAssetPaths)
        {
            if (BridgeProcess.IsSecondaryEditor) return;
            ManifestIO.ClearCache();
            for (int i = 0; i < importedAssets.Length; i++)
            {
                string p = importedAssets[i];
                if (p.EndsWith(BridgeConstants.SidecarSuffix, StringComparison.OrdinalIgnoreCase) && p.StartsWith("Assets/", StringComparison.Ordinal))
                    ImportPipeline.Enqueue(p, false);
            }
        }
    }

    internal sealed class ImportResult
    {
        public string manifestPath;
        public string assetId;
        public string deliveryId;
        public bool ok;
        public string status = "failed";
        public string error;
        public string modelPath;
        public string prefabPath;
        public GameObject prefab;
        public bool playground;
        public int durationMs;
        public int triangles;
        public int vertices;
        public int materialCount;
        public float[] boundsSize = new float[0];
        public AckInspection inspection;
        public readonly List<string> warnings = new List<string>();
        public AckNote[] notes = new AckNote[0];
    }

    /// <summary>Builds one manifest per EditorApplication.update.</summary>
    internal static class ImportPipeline
    {
        const string k_AppliedKey = "Modelwright.Bridge.Applied.";          // + manifestPath: built marker
        const string k_QueueKey = "Modelwright.Bridge.PendingManifests";    // survives a domain reload
        const string k_WaitGltfKey = "Modelwright.Bridge.WaitingForGltf";
        const string k_ClipsSuffix = "+clips";

        struct Item { public string path; public bool force; }

        static readonly List<Item> s_Queue = new List<Item>();
        static bool s_Pumping;
        static bool s_Running;

        public static event Action<ImportResult> Completed;
        public static bool Busy { get { return s_Running || s_Queue.Count > 0; } }

        /// <param name="force">false = skip a revision that is already built.</param>
        public static void Enqueue(string manifestAssetPath, bool force)
        {
            if (string.IsNullOrEmpty(manifestAssetPath) || BridgeProcess.IsSecondaryEditor) return;
            manifestAssetPath = manifestAssetPath.Replace('\\', '/');
            int index = -1;
            for (int i = 0; i < s_Queue.Count; i++)
                if (string.Equals(s_Queue[i].path, manifestAssetPath, StringComparison.OrdinalIgnoreCase)) { index = i; break; }
            if (index < 0) s_Queue.Add(new Item { path = manifestAssetPath, force = force });
            else if (force && !s_Queue[index].force) s_Queue[index] = new Item { path = s_Queue[index].path, force = true };
            SaveQueue();
            if (!s_Pumping)
            {
                s_Pumping = true;
                EditorApplication.update += Pump;
            }
            BridgeClient.Wake();
        }

        static void SaveQueue()
        {
            if (s_Queue.Count == 0) { SessionState.EraseString(k_QueueKey); return; }
            var lines = new string[s_Queue.Count];
            for (int i = 0; i < s_Queue.Count; i++) lines[i] = (s_Queue[i].force ? "1" : "0") + s_Queue[i].path;
            SessionState.SetString(k_QueueKey, string.Join("\n", lines));
        }

        // the same refresh can compile scripts and reload the domain before Pump() runs
        [InitializeOnLoadMethod]
        static void RestoreQueueAfterReload()
        {
            if (BridgeProcess.IsSecondaryEditor) return;
            string saved = SessionState.GetString(k_QueueKey, string.Empty);
            if (saved.Length > 0)
            {
                string[] lines = saved.Split('\n');
                for (int i = 0; i < lines.Length; i++)
                    if (lines[i].Length > 1) Enqueue(lines[i].Substring(1), lines[i][0] == '1');
            }

            string waiting = SessionState.GetString(k_WaitGltfKey, string.Empty);
            if (waiting.Length == 0) return;
            string id, version;
            if (!GltfSupport.TryGetImporter(out id, out version)) return;
            SessionState.EraseString(k_WaitGltfKey);
            string[] paths = waiting.Split('\n');
            for (int i = 0; i < paths.Length; i++)
                if (paths[i].Length > 0 && File.Exists(paths[i])) Enqueue(paths[i], true);
        }

        static void RememberWaitingForGltf(string manifestPath)
        {
            string waiting = SessionState.GetString(k_WaitGltfKey, string.Empty);
            if (("\n" + waiting + "\n").IndexOf("\n" + manifestPath + "\n", StringComparison.OrdinalIgnoreCase) >= 0) return;
            SessionState.SetString(k_WaitGltfKey, waiting.Length == 0 ? manifestPath : waiting + "\n" + manifestPath);
        }

        static void Pump()
        {
            if (s_Queue.Count == 0)
            {
                EditorApplication.update -= Pump;
                s_Pumping = false;
                return;
            }
            if (s_Running) return;
            if (EditorApplication.isCompiling || EditorApplication.isUpdating
                || (EditorApplication.isPlayingOrWillChangePlaymode && !BridgeSettings.instance.importDuringPlayMode))
                return;

            Item item = s_Queue[0];
            s_Queue.RemoveAt(0);
            SaveQueue();
            s_Running = true;
            try
            {
                ImportResult r = Run(item.path, item.force);
                Action<ImportResult> handlers = Completed;
                if (r != null && handlers != null)
                {
                    Delegate[] list = handlers.GetInvocationList();
                    for (int i = 0; i < list.Length; i++)
                    {
                        try { ((Action<ImportResult>)list[i])(r); }
                        catch (Exception e) { Debug.LogException(e); }
                    }
                }
            }
            catch (Exception e)
            {
                Debug.LogException(e);
            }
            finally
            {
                s_Running = false;
            }
            if (s_Queue.Count > 0) BridgeClient.Wake();
        }

        /// <returns>null when this revision was already built and `force` is false.</returns>
        public static ImportResult Run(string manifestPath, bool force)
        {
            var sw = Stopwatch.StartNew();
            var r = new ImportResult { manifestPath = manifestPath };
            try
            {
                string loadError;
                ModelwrightManifest m = ManifestIO.Load(manifestPath, out loadError);
                if (m == null) { r.error = loadError; return r; }
                r.assetId = m.assetId;
                r.deliveryId = m.deliveryId ?? string.Empty;
                GeneratedAssets.Begin(m.assetId);
                FaceSmoother.LastApplied = 0;
                ManifestImport imp = ManifestIO.ImportOf(m);
                r.playground = imp.playground;
                string dir = ManifestIO.DirOf(manifestPath);
                string modelPath = dir + "/" + m.model.file;
                string builtMarker = BridgeConstants.BuiltMarker + m.assetId + ":" + m.revision;
                r.modelPath = modelPath;
                string prefabKept = null;
                string prefabPath = imp.createPrefab ? PrefabBuilder.PathFor(dir, m.slug, m.assetId, modelPath, out prefabKept) : dir + "/" + m.slug + ".prefab";
                if (prefabPath == null) { r.error = GeneratedAssets.NoRoomWarning(dir + "/" + m.slug + ".prefab"); return r; }

                // the built marker goes into the prefab's .meta, a material's holds its ownership record
                string markerPath = imp.createPrefab ? prefabPath : null;

                if (!force && AlreadyBuilt(manifestPath, builtMarker, markerPath)) return null;
                if (!File.Exists(modelPath)) { r.error = L.T("找不到模型文件：", "Model file not found: ", "モデルファイルが見つかりません：") + modelPath; return r; }

                if (string.IsNullOrEmpty(AssetDatabase.AssetPathToGUID(modelPath)))
                    AssetDatabase.ImportAsset(modelPath, ImportAssetOptions.ForceSynchronousImport);

                bool isGltf = ManifestIO.IsGltf(m);
                if (isGltf)
                {
                    string id, ver;
                    if (!GltfSupport.TryGetImporter(out id, out ver) && AssetDatabase.LoadAssetAtPath<GameObject>(modelPath) == null)
                    {
                        RememberWaitingForGltf(manifestPath);
                        r.status = "needs_gltf_importer";
                        r.error = L.T("项目中没有 glTF 导入器（glTFast）", "This project has no glTF importer (glTFast)", "プロジェクトに glTF インポーター（glTFast）がありません");
                        return r;
                    }
                }

                EnsureConfigured(m, dir, isGltf);

                var modelAsset = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
                if (modelAsset == null)
                {
                    AssetDatabase.ImportAsset(modelPath, ImportAssetOptions.ForceUpdate | ImportAssetOptions.ForceSynchronousImport);
                    modelAsset = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
                }

                // 0. FBX / OBJ units
                if (modelAsset != null && !isGltf && imp.fitToBounds) modelAsset = FitToBounds(m, modelPath, modelAsset);

                // 1. avatar (Humanoid falls back to Generic), then the animation files
                if (modelAsset != null && !isGltf && (imp.animationType == "humanoid" || imp.animationType == "generic"))
                    modelAsset = ConfigureRig(m, imp, dir, modelPath, modelAsset, r);
                if (modelAsset == null)
                {
                    r.error = L.T("Unity 无法读取模型文件「" + modelPath + "」，请查看 Console 窗口。", "Unity could not read the model file \"" + modelPath + "\". See the Console window.", "Unity がモデルファイル「" + modelPath + "」を読み込めませんでした。Console ウィンドウを確認してください。");
                    return r;
                }

                // 2. materials
                var materials = new Dictionary<string, Material>();
                Material first = null;
                MaterialFactory.Slots slots = null;
                if (m.materials != null && m.materials.Length > 0)
                {
                    string matDir = dir + "/Materials";
                    if (!AssetDatabase.IsValidFolder(matDir)) AssetDatabase.CreateFolder(dir, "Materials");
                    HashSet<string> onPrefab = imp.createPrefab ? PrefabBuilder.MaterialPathsOf(prefabPath, m.assetId, modelPath) : new HashSet<string>();
                    Func<string, bool> usedByPrefab = (path) => onPrefab.Contains(path);
                    slots = new MaterialFactory.Slots(m.materials, matDir);
                    for (int i = 0; i < m.materials.Length; i++)
                    {
                        // vertex colours, a second UV set or texture transforms need the importer's own material
                        Material mat = m.materials[i].keepImported ? ImportedMaterial(modelPath, m.materials[i].sourceName) : null;
                        if (mat == null) mat = MaterialFactory.CreateOrUpdate(m.materials[i], dir, matDir, m.assetId, slots, usedByPrefab, r.warnings);
                        if (mat == null) continue;
                        if (first == null) first = mat;
                        r.materialCount++;
                        materials[m.materials[i].name] = mat;
                        if (!string.IsNullOrEmpty(m.materials[i].sourceName)) materials[m.materials[i].sourceName] = mat;
                    }
                }

                // 3. prefab
                if (imp.createPrefab)
                {
                    r.prefab = PrefabBuilder.BuildOrUpdate(m, imp, prefabPath, modelPath, modelAsset, materials, first, slots, r.warnings);
                    if (r.prefab == null) { r.error = L.T("无法保存预制体：", "Could not save the prefab: ", "プレハブを保存できませんでした：") + prefabPath; return r; }
                    r.prefabPath = prefabPath;
                    if (prefabKept != null) r.warnings.Add(GeneratedAssets.KeptWarning(prefabKept, prefabPath));
                }
                else
                {
                    r.prefab = modelAsset;
                    r.prefabPath = modelPath;
                }

                PrefabBuilder.CountGeometry(modelAsset, r);
                Bounds measured;
                if (PrefabBuilder.TryMeasure(modelAsset, out measured))
                    r.boundsSize = new[] { measured.size.x, measured.size.y, measured.size.z };
                ValidateBounds(modelAsset, m, r);
                // SaveAssets() saves the whole project
                foreach (Material mat in new HashSet<Material>(materials.Values))
                    if (GeneratedAssets.WritesThisRun(AssetDatabase.GetAssetPath(mat))) AssetDatabase.SaveAssetIfDirty(mat);
                GeneratedAssets.RecordAll();

                // 4. mark the revision as built, in this session and in the prefab's .meta
                SessionState.SetString(k_AppliedKey + manifestPath, builtMarker);
                if (markerPath != null && File.Exists(markerPath))
                {
                    AssetImporter pi = AssetImporter.GetAtPath(markerPath);
                    if (pi != null && pi.userData != builtMarker)
                    {
                        pi.userData = builtMarker;
                        pi.SaveAndReimport();
                        var reloaded = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
                        if (reloaded != null) r.prefab = reloaded;
                    }
                }

                // 5. measure the result for the ack
                try
                {
                    r.inspection = PrefabBuilder.Inspect(r.prefab, FindAvatar(modelPath));
                    r.inspection.faceVertices = FaceSmoother.LastApplied;
                    if (r.inspection.skinStretch > k_SkinStretchMax)
                        r.warnings.Add(L.T("绑定姿势与骨架不匹配，模型会扭曲。请重新绑骨，或改用 Tripo / Meshy 的动作版本",
                            "The bind poses do not fit the skeleton and the model is distorted. Rig it again, or use a Tripo / Meshy animated version", "バインドポーズとスケルトンが合っておらず、モデルが歪みます。リギングをやり直すか、Tripo / Meshy のモーション付きバージョンを使ってください"));
                }
                catch (Exception e)
                {
                    Debug.LogException(e);
                    r.inspection = null;
                }

                r.ok = true;
                r.status = "imported";
                return r;
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                r.error = e.Message;
                return r;
            }
            finally
            {
                GeneratedAssets.RecordAll();
                r.notes = GeneratedAssets.TakeNotes();
                sw.Stop();
                r.durationMs = (int)sw.ElapsedMilliseconds;
            }
        }

        static bool AlreadyBuilt(string manifestPath, string builtMarker, string markerPathOrNull)
        {
            if (markerPathOrNull != null && !File.Exists(markerPathOrNull)) return false;
            if (SessionState.GetString(k_AppliedKey + manifestPath, string.Empty) == builtMarker) return true;
            if (markerPathOrNull == null) return false;
            AssetImporter pi = AssetImporter.GetAtPath(markerPathOrNull);
            return pi != null && pi.userData == builtMarker;
        }

        /// <summary>Corrects globalScale when the longest side is off by more than x1.5.</summary>
        static GameObject FitToBounds(ModelwrightManifest m, string modelPath, GameObject modelAsset)
        {
            float[] want = m.model.boundsSize;
            if (want == null || want.Length != 3) return modelAsset;
            float expected = Mathf.Max(want[0], Mathf.Max(want[1], want[2]));
            Bounds b;
            if (!(expected > 0f) || !PrefabBuilder.TryMeasure(modelAsset, out b)) return modelAsset;
            float actual = Mathf.Max(b.size.x, Mathf.Max(b.size.y, b.size.z));
            if (!(actual > 0f)) return modelAsset;
            float factor = expected / actual;
            if (factor <= 1.5f && factor >= 1f / 1.5f) return modelAsset;
            var mi = AssetImporter.GetAtPath(modelPath) as ModelImporter;
            if (mi == null) return modelAsset;
            float scale = mi.globalScale * factor;
            if (!(scale > 0f) || float.IsInfinity(scale)) return modelAsset;
            mi.globalScale = scale;
            if (mi.animationType == ModelImporterAnimationType.Human)
            {
                // Unity keeps the Humanoid description of the first import, made at the old scale. Switching to Generic
                // and back generates it again.
                mi.animationType = ModelImporterAnimationType.Generic;
                mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
                mi.SaveAndReimport();
                mi.animationType = ModelImporterAnimationType.Human;
                mi.autoGenerateAvatarMappingIfUnspecified = true;
                mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
            }
            mi.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
        }

        /// <summary>Imports files again that Unity had imported before their sidecar existed.</summary>
        static void EnsureConfigured(ModelwrightManifest m, string dir, bool isGltf)
        {
            string marker = ManifestIO.Marker(m);
            var paths = new List<string>();
            if (m.textures != null)
                for (int i = 0; i < m.textures.Length; i++) paths.Add(dir + "/" + m.textures[i].file);
            if (!isGltf) paths.Add(dir + "/" + m.model.file);
            if (m.animations != null)
                for (int i = 0; i < m.animations.Length; i++) paths.Add(dir + "/" + m.animations[i].file);

            for (int i = 0; i < paths.Count; i++)
            {
                if (!File.Exists(paths[i])) continue;
                AssetImporter importer = AssetImporter.GetAtPath(paths[i]);
                if (importer == null)
                    AssetDatabase.ImportAsset(paths[i], ImportAssetOptions.ForceSynchronousImport);
                else if ((importer is TextureImporter || importer is ModelImporter) && !ManifestIO.HasMarker(importer.userData, marker))
                    AssetDatabase.ImportAsset(paths[i], ImportAssetOptions.ForceUpdate | ImportAssetOptions.ForceSynchronousImport);
            }
        }

        static Material ImportedMaterial(string modelPath, string sourceName)
        {
            if (string.IsNullOrEmpty(sourceName)) return null;
            Object[] all = AssetDatabase.LoadAllAssetsAtPath(modelPath);
            for (int i = 0; i < all.Length; i++)
            {
                var material = all[i] as Material;
                if (material == null) continue;
                string name = material.name ?? string.Empty;
                int slash = name.LastIndexOf('/');
                if (slash >= 0) name = name.Substring(slash + 1);
                if (string.Equals(name, sourceName, StringComparison.Ordinal)) return material;
            }
            return null;
        }

        static Avatar FindAvatar(string modelPath)
        {
            Object[] all = AssetDatabase.LoadAllAssetsAtPath(modelPath);
            for (int i = 0; i < all.Length; i++)
            {
                var avatar = all[i] as Avatar;
                if (avatar != null) return avatar;
            }
            return null;
        }

        /// <summary>AckInspection.skinStretch above this counts as torn.</summary>
        const float k_SkinStretchMax = 1.3f;

        /// <summary>Lowest common ancestor of Spine and both upper legs, null when the mapping is fine. Unity maps Hips
        /// to the topmost bone, on Hunyuan rigs a weightless "root" above the pelvis.</summary>
        static string HipsCandidate(GameObject modelAsset, HumanDescription hd)
        {
            string hips = null, spine = null, left = null, right = null;
            for (int i = 0; i < hd.human.Length; i++)
            {
                HumanBone hb = hd.human[i];
                if (hb.humanName == "Hips") hips = hb.boneName;
                else if (hb.humanName == "Spine") spine = hb.boneName;
                else if (hb.humanName == "LeftUpperLeg") left = hb.boneName;
                else if (hb.humanName == "RightUpperLeg") right = hb.boneName;
            }
            if (hips == null || spine == null || left == null || right == null) return null;
            Transform tHips = FindDeep(modelAsset.transform, hips);
            Transform tSpine = FindDeep(modelAsset.transform, spine);
            Transform tLeft = FindDeep(modelAsset.transform, left);
            Transform tRight = FindDeep(modelAsset.transform, right);
            if (tHips == null || tSpine == null || tLeft == null || tRight == null) return null;
            Transform lca = CommonAncestor(CommonAncestor(tSpine, tLeft), tRight);
            if (lca == tHips) return null;
            for (Transform t = lca.parent; t != null; t = t.parent) if (t == tHips) return lca.name;
            return null;
        }

        static Transform FindDeep(Transform root, string name)
        {
            if (root.name == name) return root;
            for (int i = 0; i < root.childCount; i++)
            {
                Transform hit = FindDeep(root.GetChild(i), name);
                if (hit != null) return hit;
            }
            return null;
        }

        static Transform CommonAncestor(Transform a, Transform b)
        {
            for (Transform t = a; t != null; t = t.parent)
                for (Transform u = b; u != null; u = u.parent)
                    if (t == u) return t;
            return null;
        }

        static GameObject FixHumanoidDescription(string modelPath, GameObject modelAsset, Avatar avatar, ImportResult r)
        {
            if (avatar == null || !avatar.isValid || !avatar.isHuman) return modelAsset;
            var mi = AssetImporter.GetAtPath(modelPath) as ModelImporter;
            if (mi == null) return modelAsset;
            HumanDescription hd = avatar.humanDescription;
            if (hd.human == null || hd.human.Length == 0) return modelAsset;
            string pelvis = HipsCandidate(modelAsset, hd);
            if (pelvis == null) return modelAsset;
            int hips = 0;
            for (int i = 0; i < hd.human.Length; i++)
            {
                if (hd.human[i].boneName == pelvis) return modelAsset;
                if (hd.human[i].humanName == "Hips") hips = i;
            }
            string before = hd.human[hips].boneName;
            hd.human[hips].boneName = pelvis;

            mi.humanDescription = hd;
            mi.animationType = ModelImporterAnimationType.Human;
            mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
            mi.SaveAndReimport();
            var reloaded = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
            Avatar check = FindAvatar(modelPath);
            if (reloaded == null || check == null || !check.isValid || !check.isHuman)
            {
                mi.humanDescription = new HumanDescription();
                mi.autoGenerateAvatarMappingIfUnspecified = true;
                mi.SaveAndReimport();
                r.warnings.Add(L.T("Unity 未接受人形骨骼的修正，已使用自动映射", "Unity did not accept the corrected Humanoid mapping, so the automatic one is used", "Unity が Humanoid の修正を受け付けなかったため、自動マッピングを使用しています"));
                return AssetDatabase.LoadAssetAtPath<GameObject>(modelPath) ?? modelAsset;
            }
            r.warnings.Add(L.T("人形骨骼已修正：Hips 从 " + before + " 改为 " + pelvis,
                "Humanoid mapping corrected: Hips changed from " + before + " to " + pelvis, "Humanoid のマッピングを修正しました：Hips を " + before + " から " + pelvis + " に変更"));
            return reloaded;
        }

        static GameObject ConfigureRig(ModelwrightManifest m, ManifestImport imp, string dir, string modelPath, GameObject modelAsset, ImportResult r)
        {
            Avatar avatar = FindAvatar(modelPath);
            bool human = imp.animationType == "humanoid";
            if (human && avatar != null && avatar.isValid && avatar.isHuman)
            {
                modelAsset = FixHumanoidDescription(modelPath, modelAsset, avatar, r);
                avatar = FindAvatar(modelPath);
            }
            if (human && !(avatar != null && avatar.isValid && avatar.isHuman))
            {
                r.warnings.Add(L.T("人形骨骼自动映射失败，已改用 Generic 骨架", "The Humanoid mapping failed, so a Generic rig is used", "Humanoid の自動マッピングに失敗したため、Generic スケルトンを使用しています"));
                human = false;
                var mi = AssetImporter.GetAtPath(modelPath) as ModelImporter;
                if (mi != null && mi.animationType != ModelImporterAnimationType.Generic)
                {
                    mi.animationType = ModelImporterAnimationType.Generic;
                    mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
                    mi.SaveAndReimport(); // the marker in userData keeps OnPreprocessAsset from switching it back
                }
                modelAsset = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
                avatar = FindAvatar(modelPath);
            }

            if (m.animations == null) return modelAsset;
            bool shareAvatar = avatar != null && avatar.isValid;
            var main = AssetImporter.GetAtPath(modelPath) as ModelImporter;
            float mainScale = main != null && main.globalScale > 0f ? main.globalScale : 1f;
            string done = ManifestIO.Marker(m) + k_ClipsSuffix + (human ? ":h" : ":g") + (shareAvatar ? "a" : "n")
                + ":s" + mainScale.ToString("R", System.Globalization.CultureInfo.InvariantCulture);
            for (int i = 0; i < m.animations.Length; i++)
            {
                ManifestAnimation anim = m.animations[i];
                string animPath = dir + "/" + anim.file;
                var ai = AssetImporter.GetAtPath(animPath) as ModelImporter;
                // a clip file with another skeleton (Mixamo) needs its own avatar, Humanoid retargeting plays it
                bool share = shareAvatar && SameSkeleton(animPath, modelAsset);
                string doneFile = share ? done : done + ":own";
                if (ai == null || ai.userData == doneFile) continue;

                ai.animationType = human ? ModelImporterAnimationType.Human : ModelImporterAnimationType.Generic;
                ai.importAnimation = true;
                ai.globalScale = mainScale;
                if (share)
                {
                    ai.avatarSetup = ModelImporterAvatarSetup.CopyFromOther;
                    ai.sourceAvatar = avatar;
                }
                else
                {
                    ai.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
                }
                ModelImporterClipAnimation[] clips = ai.defaultClipAnimations;
                if (clips != null && clips.Length > 0)
                {
                    for (int c = 0; c < clips.Length; c++)
                    {
                        if (clips.Length == 1 && !string.IsNullOrEmpty(anim.name)) clips[c].name = anim.name;
                        clips[c].loopTime = anim.loop;
                    }
                    ai.clipAnimations = clips;
                }
                ai.userData = doneFile;
                ai.SaveAndReimport();
            }
            return modelAsset;
        }

        static bool SameSkeleton(string animPath, GameObject modelAsset)
        {
            var clipAsset = AssetDatabase.LoadAssetAtPath<GameObject>(animPath);
            if (clipAsset == null || modelAsset == null) return true;
            Transform[] clipBones = clipAsset.GetComponentsInChildren<Transform>(true);
            if (clipBones == null || clipBones.Length <= 1) return true;
            var names = new HashSet<string>();
            Transform[] modelBones = modelAsset.GetComponentsInChildren<Transform>(true);
            for (int i = 0; i < modelBones.Length; i++) if (modelBones[i] != null) names.Add(modelBones[i].name);
            int matched = 0, counted = 0;
            for (int i = 0; i < clipBones.Length; i++)
            {
                if (clipBones[i] == null || clipBones[i] == clipAsset.transform) continue;
                counted++;
                if (names.Contains(clipBones[i].name)) matched++;
            }
            return counted == 0 || matched >= 0.6f * counted;
        }

        static void ValidateBounds(GameObject modelAsset, ModelwrightManifest m, ImportResult r)
        {
            if (m.model.boundsSize == null || m.model.boundsSize.Length != 3) return;
            float expected = Mathf.Max(m.model.boundsSize[0], Mathf.Max(m.model.boundsSize[1], m.model.boundsSize[2]));
            if (expected <= 0f) return;
            Bounds b;
            if (!PrefabBuilder.TryMeasure(modelAsset, out b)) return;
            float actual = Mathf.Max(b.size.x, Mathf.Max(b.size.y, b.size.z));
            if (actual <= 0f) return;
            float ratio = actual / expected;
            bool rigged = m.kind != "static";
            if (ratio > (rigged ? 10f : 1.5f) || ratio < (rigged ? 0.1f : 0.67f))
                r.warnings.Add(L.T("尺寸与预期不符（导入后 / 预期 = ", "The size differs from what was expected (imported / expected = ", "サイズが想定と異なります（インポート後 / 想定 = ")
                    + ratio.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) + L.T("），请检查单位与缩放", "). Check units and scale", "）。単位とスケールを確認してください"));
        }

        const string k_RebuildMenu = "Assets/Modelwright/重新生成材质与预制体 (Rebuild Materials and Prefab)";

        static string SelectedSidecar()
        {
            Object sel = Selection.activeObject;
            if (sel == null) return null;
            string path = AssetDatabase.GetAssetPath(sel);
            if (string.IsNullOrEmpty(path) || !path.StartsWith("Assets/", StringComparison.Ordinal)) return null;
            if (path.EndsWith(BridgeConstants.SidecarSuffix, StringComparison.OrdinalIgnoreCase)) return path;
            return ManifestIO.SidecarPathIn(AssetDatabase.IsValidFolder(path) ? path : ManifestIO.DirOf(path));
        }

        [MenuItem(k_RebuildMenu, true)]
        static bool RebuildSelectedValidate()
        {
            return SelectedSidecar() != null;
        }

        [MenuItem(k_RebuildMenu, false, 2000)]
        static void RebuildSelected()
        {
            string sidecar = SelectedSidecar();
            if (sidecar != null) Enqueue(sidecar, true);
        }
    }
}
