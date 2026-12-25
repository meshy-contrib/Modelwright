using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

namespace Modelwright.Bridge
{
    /// <summary>
    /// glTF metallic-roughness to Unity. The app packs one linear mask that fits all pipelines:
    ///   R = metallic, G = occlusion, B = 255 (HDRP detail mask), A = smoothness
    /// Manifest colours are linear. Unity takes ordinary colour properties as sRGB, hence .gamma for the base colour,
    /// and [HDR] ones (URP _EmissionColor, HDRP _EmissiveColor) as linear.
    /// </summary>
    internal static class MaterialFactory
    {
        public static Shader FindLitShader(RenderPipelineKind kind)
        {
            switch (kind)
            {
                case RenderPipelineKind.URP: return Shader.Find("Universal Render Pipeline/Lit");
                case RenderPipelineKind.HDRP: return Shader.Find("HDRP/Lit");
                default: return Shader.Find("Standard");
            }
        }

        /// <summary>Name in the model file. The file name changes with the material count.</summary>
        public static string SlotOf(ManifestMaterial mm)
        {
            return !string.IsNullOrEmpty(mm.sourceName) ? mm.sourceName : mm.name;
        }

        /// <summary>Which .mat file belongs to which slot. The own name of every slot is reserved.</summary>
        internal sealed class Slots
        {
            readonly HashSet<string> m_Primaries = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            readonly Dictionary<string, string> m_Taken = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            readonly HashSet<string> m_Unslotted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            public Slots(ManifestMaterial[] materials, string materialDir)
            {
                for (int i = 0; i < materials.Length; i++) m_Primaries.Add(materialDir + "/" + materials[i].name + ".mat");
            }

            public bool IsAnothersName(string path, string ownPrimary)
            {
                return m_Primaries.Contains(path) && !string.Equals(path, ownPrimary, StringComparison.OrdinalIgnoreCase);
            }

            public bool Taken(string path) { return m_Taken.ContainsKey(path); }

            public void Take(string path, string slot, bool unslottedRecord)
            {
                m_Taken[path] = slot;
                if (unslottedRecord) m_Unslotted.Add(path);
            }

            public bool TookUnslotted(string path) { return !string.IsNullOrEmpty(path) && m_Unslotted.Contains(path); }
        }

        /// <summary>Uses the first of name.mat, name_2.mat, ... recorded for this asset and slot, else a free one.</summary>
        public static Material CreateOrUpdate(ManifestMaterial mm, string textureDir, string materialDir, string assetId, Slots slots, Func<string, bool> onPrefab, List<string> warnings)
        {
            RenderPipelineKind kind = RenderPipelineDetector.Current;
            if (kind == RenderPipelineKind.Custom)
            {
                AddOnce(warnings, L.T("自定义渲染管线：已使用 Standard 着色器，请手动更换。", "Custom render pipeline: the Standard shader was used. Replace it manually.", "カスタムレンダーパイプラインのため、Standard シェーダーを使用しました。手動で変更してください。"));
                kind = RenderPipelineKind.BuiltIn;
            }
            Shader shader = FindLitShader(kind);
            if (shader == null)
            {
                AddOnce(warnings, L.T("找不到 Lit 着色器：", "Lit shader not found: ", "Lit シェーダーが見つかりません：") + kind);
                return null;
            }

            string slot = SlotOf(mm);
            string[] candidates = GeneratedAssets.FileCandidates(materialDir, mm.name, ".mat");
            string primary = candidates[0];
            string path = null;
            bool unslotted = false;
            bool primaryForeign = false;
            for (int i = 0; i < candidates.Length && path == null; i++)
            {
                string c = candidates[i];
                if (slots.Taken(c)) continue;
                string recorded;
                GeneratedAssets.Claim claim = GeneratedAssets.Inspect(c, assetId, GeneratedAssets.Kind.Material, out recorded);
                if (claim == GeneratedAssets.Claim.Ours || claim == GeneratedAssets.Claim.Changed)
                {
                    bool mine = recorded != null ? string.Equals(recorded, slot, StringComparison.Ordinal) : i == 0;
                    if (!mine) continue;
                    if (claim == GeneratedAssets.Claim.Changed)
                    {
                        var edited = AssetDatabase.LoadAssetAtPath<Material>(c);
                        if (edited == null) continue;
                        slots.Take(c, slot, recorded == null);
                        AddOnce(warnings, L.T("材质「" + c + "」已被修改，本次未更新。", "The material \"" + c + "\" was changed by hand, so it was not updated.", "マテリアル「" + c + "」は変更されているため、今回は更新していません。"));
                        return edited;
                    }
                    path = c;
                    unslotted = recorded == null;
                }
                else if (i == 0 && claim == GeneratedAssets.Claim.Unrecorded)
                {
                    var legacy = onPrefab(c) ? AssetDatabase.LoadAssetAtPath<Material>(c) : null;
                    if (legacy == null) { primaryForeign = true; continue; }
                    if (IsWhatWouldBeWritten(legacy, mm, shader, kind, textureDir))
                    {
                        path = c;
                    }
                    else
                    {
                        slots.Take(c, slot, false);
                        GeneratedAssets.KeptLegacy(GeneratedAssets.Kind.Material, c, warnings);
                        return legacy;
                    }
                }
                else if (i == 0 && claim == GeneratedAssets.Claim.Foreign)
                {
                    primaryForeign = true;
                }
            }
            if (path == null)
            {
                for (int i = 0; i < candidates.Length && path == null; i++)
                {
                    string c = candidates[i];
                    if (slots.Taken(c) || (i > 0 && slots.IsAnothersName(c, primary))) continue;
                    if (GeneratedAssets.Inspect(c, assetId, GeneratedAssets.Kind.Material) != GeneratedAssets.Claim.Absent) continue;
                    path = c;
                }
                if (path == null)
                {
                    AddOnce(warnings, GeneratedAssets.NoRoomWarning(primary));
                    return null;
                }
                if (primaryForeign && !string.Equals(path, primary, StringComparison.OrdinalIgnoreCase)) AddOnce(warnings, GeneratedAssets.KeptWarning(primary, path));
            }
            slots.Take(path, slot, unslotted);
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (mat == null)
            {
                mat = new Material(shader) { name = Path.GetFileNameWithoutExtension(path) };
                AssetDatabase.CreateAsset(mat, path);
            }
            else if (mat.shader != shader)
            {
                mat.shader = shader;
            }
            GeneratedAssets.Wrote(path, GeneratedAssets.Kind.Material, slot);
            Apply(mat, mm, kind, textureDir, warnings);
            if (kind == RenderPipelineKind.BuiltIn && mm.doubleSided) warnings.Add(L.T("内置管线的 Standard 着色器不支持双面渲染：", "The Built-in Standard shader cannot render double-sided: ", "Built-in の Standard シェーダーは両面描画に対応していません：") + mm.name);
            EditorUtility.SetDirty(mat);
            return mat;
        }

        static bool IsWhatWouldBeWritten(Material existing, ManifestMaterial mm, Shader shader, RenderPipelineKind kind, string textureDir)
        {
            if (existing.shader != shader) return false;
            var probe = new Material(shader) { name = existing.name };
            try
            {
                Apply(probe, mm, kind, textureDir, new List<string>());
                return string.Equals(GeneratedAssets.Fingerprint(probe), GeneratedAssets.Fingerprint(existing), StringComparison.Ordinal);
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                return false;
            }
            finally
            {
                Object.DestroyImmediate(probe);
            }
        }

        static void Apply(Material mat, ManifestMaterial mm, RenderPipelineKind kind, string textureDir, List<string> warnings)
        {
            Texture2D baseTex = Tex(textureDir, mm.baseColor, warnings);
            Texture2D normalTex = Tex(textureDir, mm.normal, warnings);
            Texture2D maskTex = Tex(textureDir, mm.mask, warnings);
            Texture2D emissionTex = Tex(textureDir, mm.emission, warnings);
            Color baseColor = ToColor(mm.baseColorFactor, Color.white).gamma;   // linear -> sRGB
            Color emissive = ToColor(mm.emissiveFactor, Color.black);          // linear
            emissive.a = 1f;
            bool hasEmission = emissive.maxColorComponent > 0f;
            if (!hasEmission) emissionTex = null;
            float smoothness = Mathf.Clamp01(1f - mm.roughnessFactor);
            float normalScale = mm.normalScale > 0f ? mm.normalScale : 1f;
            bool linearSpace = PlayerSettings.colorSpace == ColorSpace.Linear;

            switch (kind)
            {
                case RenderPipelineKind.URP:
                    ApplyUrp(mat, mm, baseTex, normalTex, maskTex, emissionTex, baseColor, linearSpace ? emissive : emissive.gamma, hasEmission, smoothness, normalScale);
                    break;
                case RenderPipelineKind.HDRP:
                    ApplyHdrp(mat, mm, baseTex, normalTex, maskTex, emissionTex, baseColor, emissive, hasEmission, smoothness, normalScale);
                    break;
                default:
                    ApplyStandard(mat, mm, baseTex, normalTex, maskTex, emissionTex, baseColor, emissive.gamma, hasEmission, smoothness, normalScale);
                    break;
            }
        }

        /// <summary>glTF alpha cutoff, 0 is legal. Default 0.5 for a negative value or NaN.</summary>
        static float Cutoff(ManifestMaterial mm)
        {
            return float.IsNaN(mm.alphaCutoff) || mm.alphaCutoff < 0f ? 0.5f : Mathf.Min(mm.alphaCutoff, 1f);
        }

        static void AddOnce(List<string> warnings, string text)
        {
            if (!warnings.Contains(text)) warnings.Add(text);
        }

        static void ApplyStandard(Material m, ManifestMaterial mm, Texture2D baseTex, Texture2D normalTex, Texture2D maskTex,
            Texture2D emissionTex, Color baseColor, Color emissive, bool hasEmission, float smoothness, float normalScale)
        {
            m.SetColor("_Color", baseColor);
            m.SetTexture("_MainTex", baseTex);

            m.SetTexture("_BumpMap", normalTex);
            m.SetFloat("_BumpScale", normalScale);
            SetKeyword(m, "_NORMALMAP", normalTex != null);

            m.SetTexture("_MetallicGlossMap", maskTex);
            SetKeyword(m, "_METALLICGLOSSMAP", maskTex != null);
            m.SetFloat("_SmoothnessTextureChannel", 0f);   // 0 = Metallic Alpha
            SetKeyword(m, "_SMOOTHNESS_TEXTURE_ALBEDO_CHANNEL_A", false);
            if (maskTex != null)
            {
                m.SetFloat("_GlossMapScale", 1f);          // smoothness = mask.A * _GlossMapScale, _Metallic is ignored
            }
            else
            {
                m.SetFloat("_Metallic", Mathf.Clamp01(mm.metallicFactor));
                m.SetFloat("_Glossiness", smoothness);
            }

            bool ao = maskTex != null && mm.maskHasOcclusion;
            m.SetTexture("_OcclusionMap", ao ? maskTex : null);   // reads G
            m.SetFloat("_OcclusionStrength", mm.occlusionStrength > 0f ? Mathf.Clamp01(mm.occlusionStrength) : 1f);

            m.SetTexture("_EmissionMap", emissionTex);
            m.SetColor("_EmissionColor", hasEmission ? emissive : Color.black);
            SetKeyword(m, "_EMISSION", hasEmission);
            m.globalIlluminationFlags = hasEmission ? MaterialGlobalIlluminationFlags.BakedEmissive : MaterialGlobalIlluminationFlags.EmissiveIsBlack;

            // Rendering Mode: 0 Opaque, 1 Cutout, 2 Fade, 3 Transparent
            if (mm.alphaMode == "MASK")
            {
                m.SetFloat("_Mode", 1f);
                m.SetOverrideTag("RenderType", "TransparentCutout");
                m.SetFloat("_SrcBlend", (float)BlendMode.One);
                m.SetFloat("_DstBlend", (float)BlendMode.Zero);
                m.SetFloat("_ZWrite", 1f);
                m.SetFloat("_Cutoff", Cutoff(mm));
                SetKeyword(m, "_ALPHATEST_ON", true);
                SetKeyword(m, "_ALPHABLEND_ON", false);
                m.renderQueue = (int)RenderQueue.AlphaTest;
            }
            else if (mm.alphaMode == "BLEND")
            {
                m.SetFloat("_Mode", 2f);
                m.SetOverrideTag("RenderType", "Transparent");
                m.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha);
                m.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
                m.SetFloat("_ZWrite", 0f);
                SetKeyword(m, "_ALPHATEST_ON", false);
                SetKeyword(m, "_ALPHABLEND_ON", true);
                m.renderQueue = (int)RenderQueue.Transparent;
            }
            else
            {
                m.SetFloat("_Mode", 0f);
                m.SetOverrideTag("RenderType", "");
                m.SetFloat("_SrcBlend", (float)BlendMode.One);
                m.SetFloat("_DstBlend", (float)BlendMode.Zero);
                m.SetFloat("_ZWrite", 1f);
                SetKeyword(m, "_ALPHATEST_ON", false);
                SetKeyword(m, "_ALPHABLEND_ON", false);
                m.renderQueue = -1;
            }
            SetKeyword(m, "_ALPHAPREMULTIPLY_ON", false);
        }

        static void ApplyUrp(Material m, ManifestMaterial mm, Texture2D baseTex, Texture2D normalTex, Texture2D maskTex,
            Texture2D emissionTex, Color baseColor, Color emissive, bool hasEmission, float smoothness, float normalScale)
        {
            m.SetFloat("_WorkflowMode", 1f);               // 1 = Metallic
            m.SetColor("_BaseColor", baseColor);
            m.SetTexture("_BaseMap", baseTex);

            m.SetTexture("_BumpMap", normalTex);
            m.SetFloat("_BumpScale", normalScale);

            m.SetTexture("_MetallicGlossMap", maskTex);
            m.SetFloat("_SmoothnessTextureChannel", 0f);
            if (maskTex != null)
            {
                m.SetFloat("_Smoothness", 1f);             // multiplies mask.A
            }
            else
            {
                m.SetFloat("_Metallic", Mathf.Clamp01(mm.metallicFactor));
                m.SetFloat("_Smoothness", smoothness);
            }

            bool ao = maskTex != null && mm.maskHasOcclusion;
            m.SetTexture("_OcclusionMap", ao ? maskTex : null);
            m.SetFloat("_OcclusionStrength", mm.occlusionStrength > 0f ? Mathf.Clamp01(mm.occlusionStrength) : 1f);

            m.SetTexture("_EmissionMap", emissionTex);
            m.SetColor("_EmissionColor", hasEmission ? emissive : Color.black);
            // LitGUI derives the _EMISSION keyword from these flags
            m.globalIlluminationFlags = hasEmission ? MaterialGlobalIlluminationFlags.BakedEmissive : MaterialGlobalIlluminationFlags.EmissiveIsBlack;

            bool transparent = mm.alphaMode == "BLEND";
            bool cutout = mm.alphaMode == "MASK";
            m.SetFloat("_Surface", transparent ? 1f : 0f);               // 0 Opaque, 1 Transparent
            m.SetFloat("_Blend", 0f);                                    // 0 Alpha
            m.SetFloat("_AlphaClip", cutout ? 1f : 0f);
            m.SetFloat("_Cutoff", Cutoff(mm));
            m.SetFloat("_Cull", mm.doubleSided ? 0f : 2f);               // CullMode.Off / CullMode.Back

            if (!TryUrpValidate(m))
            {
                // keywords from Lit.shader, URP 14 to 17
                SetKeyword(m, "_NORMALMAP", normalTex != null);
                SetKeyword(m, "_METALLICSPECGLOSSMAP", maskTex != null);
                SetKeyword(m, "_OCCLUSIONMAP", ao);
                SetKeyword(m, "_EMISSION", hasEmission);
                SetKeyword(m, "_ALPHATEST_ON", cutout);
                SetKeyword(m, "_SURFACE_TYPE_TRANSPARENT", transparent);
                m.SetFloat("_SrcBlend", (float)(transparent ? BlendMode.SrcAlpha : BlendMode.One));
                m.SetFloat("_DstBlend", (float)(transparent ? BlendMode.OneMinusSrcAlpha : BlendMode.Zero));
                m.SetFloat("_ZWrite", transparent ? 0f : 1f);
                m.SetOverrideTag("RenderType", transparent ? "Transparent" : (cutout ? "TransparentCutout" : "Opaque"));
                m.renderQueue = transparent ? (int)RenderQueue.Transparent : (cutout ? (int)RenderQueue.AlphaTest : -1);
            }
        }

        /// <summary>LitGUI.SetMaterialKeywords(Material) and BaseShaderGUI.SetMaterialKeywords are public static in
        /// URP 14 to 17.</summary>
        static bool TryUrpValidate(Material m)
        {
            try
            {
                Type baseGui = Type.GetType("UnityEditor.BaseShaderGUI, Unity.RenderPipelines.Universal.Editor");
                Type litGui = Type.GetType("UnityEditor.Rendering.Universal.ShaderGUI.LitGUI, Unity.RenderPipelines.Universal.Editor");
                if (baseGui == null || litGui == null) return false;
                MethodInfo lit = litGui.GetMethod("SetMaterialKeywords", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(Material) }, null);
                MethodInfo set = baseGui.GetMethod("SetMaterialKeywords", BindingFlags.Public | BindingFlags.Static, null,
                    new[] { typeof(Material), typeof(Action<Material>), typeof(Action<Material>) }, null);
                if (lit == null || set == null) return false;
                var litAction = (Action<Material>)Delegate.CreateDelegate(typeof(Action<Material>), lit);
                set.Invoke(null, new object[] { m, litAction, null });
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }

        static void ApplyHdrp(Material m, ManifestMaterial mm, Texture2D baseTex, Texture2D normalTex, Texture2D maskTex,
            Texture2D emissionTex, Color baseColor, Color emissiveLinear, bool hasEmission, float smoothness, float normalScale)
        {
            m.SetColor("_BaseColor", baseColor);
            m.SetTexture("_BaseColorMap", baseTex);

            m.SetTexture("_NormalMap", normalTex);
            m.SetFloat("_NormalScale", normalScale);

            m.SetTexture("_MaskMap", maskTex);              // R metallic, G occlusion, B detail mask, A smoothness
            if (maskTex != null)
            {
                m.SetFloat("_MetallicRemapMin", 0f); m.SetFloat("_MetallicRemapMax", 1f);
                m.SetFloat("_SmoothnessRemapMin", 0f); m.SetFloat("_SmoothnessRemapMax", 1f);
                m.SetFloat("_AORemapMin", mm.maskHasOcclusion ? 1f - Mathf.Clamp01(mm.occlusionStrength > 0f ? mm.occlusionStrength : 1f) : 1f);
                m.SetFloat("_AORemapMax", 1f);
            }
            else
            {
                m.SetFloat("_Metallic", Mathf.Clamp01(mm.metallicFactor));
                m.SetFloat("_Smoothness", smoothness);
            }

            // HDRP emission is in nits, glTF's has no unit
            float nits = hasEmission ? Mathf.Max(0f, BridgeSettings.instance.hdrpEmissiveNits) : 0f;
            m.SetTexture("_EmissiveColorMap", emissionTex);
            m.SetColor("_EmissiveColorLDR", hasEmission ? emissiveLinear.gamma : Color.black);   // sRGB swatch
            m.SetFloat("_UseEmissiveIntensity", 1f);
            m.SetFloat("_EmissiveIntensity", nits);
            m.SetColor("_EmissiveColor", hasEmission ? emissiveLinear * nits : Color.black);     // [HDR], linear nits
            m.globalIlluminationFlags = hasEmission ? MaterialGlobalIlluminationFlags.BakedEmissive : MaterialGlobalIlluminationFlags.EmissiveIsBlack;

            m.SetFloat("_SurfaceType", mm.alphaMode == "BLEND" ? 1f : 0f);
            m.SetFloat("_AlphaCutoffEnable", mm.alphaMode == "MASK" ? 1f : 0f);
            m.SetFloat("_AlphaCutoff", Cutoff(mm));
            m.SetFloat("_DoubleSidedEnable", mm.doubleSided ? 1f : 0f);

            if (!TryHdrpValidate(m))
            {
                SetKeyword(m, "_MASKMAP", maskTex != null);
                SetKeyword(m, "_NORMALMAP", normalTex != null);
                SetKeyword(m, "_NORMALMAP_TANGENT_SPACE", true);
                SetKeyword(m, "_EMISSIVE_COLOR_MAP", emissionTex != null);
                SetKeyword(m, "_ALPHATEST_ON", mm.alphaMode == "MASK");
                SetKeyword(m, "_DOUBLESIDED_ON", mm.doubleSided);
            }
        }

        /// <summary>HDMaterial.ValidateMaterial(Material), public since HDRP 13.</summary>
        static bool TryHdrpValidate(Material m)
        {
            try
            {
                Type t = Type.GetType("UnityEngine.Rendering.HighDefinition.HDMaterial, Unity.RenderPipelines.HighDefinition.Runtime");
                MethodInfo validate = t != null ? t.GetMethod("ValidateMaterial", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(Material) }, null) : null;
                if (validate == null) return false;
                validate.Invoke(null, new object[] { m });
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }

        static void SetKeyword(Material m, string keyword, bool on)
        {
            if (on) m.EnableKeyword(keyword); else m.DisableKeyword(keyword);
        }

        static Texture2D Tex(string dir, string file, List<string> warnings)
        {
            if (string.IsNullOrEmpty(file)) return null;
            var tex = AssetDatabase.LoadAssetAtPath<Texture2D>(dir + "/" + file);
            if (tex == null) AddOnce(warnings, L.T("贴图缺失或导入失败：", "Texture missing or not imported: ", "テクスチャがないか、インポートに失敗しました：") + file);
            return tex;
        }

        static Color ToColor(float[] v, Color fallback)
        {
            if (v == null || v.Length < 3) return fallback;
            return new Color(v[0], v[1], v[2], v.Length > 3 ? v[3] : 1f);
        }
    }

    /// <summary>
    /// Prefab layout:  &lt;Slug&gt; (identity root: LODGroup, primitive colliders, user components)
    ///                   └─ Model (nested instance of the imported model)
    /// "UCX_..." nodes are collision hulls and become convex MeshColliders, "..._LOD&lt;n&gt;" nodes form the LODGroup.
    /// </summary>
    internal static class PrefabBuilder
    {
        const string k_ModelChild = "Model";
        const string k_HullPrefix = "UCX_";
        static readonly Regex s_LodSuffix = new Regex(@"_LOD(\d{1,2})$", RegexOptions.IgnoreCase);

        /// <summary>First of slug.prefab, slug_2.prefab, ... that is free or was built by the plugin for this asset.
        /// `kept` is the name a foreign prefab holds.</summary>
        public static string PathFor(string dir, string slug, string assetId, string modelPath, out string kept)
        {
            kept = null;
            string[] candidates = GeneratedAssets.FileCandidates(dir, slug, ".prefab");
            for (int i = 0; i < candidates.Length; i++) if (IsOurs(candidates[i], assetId, modelPath)) return candidates[i];
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i]) || AssetDatabase.LoadMainAssetAtPath(candidates[i]) != null) continue;
                if (i > 0) kept = candidates[0];
                return candidates[i];
            }
            return null;
        }

        static bool IsOurs(string prefabPath, string assetId, string modelPath)
        {
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
            if (prefab == null) return false;
            AssetImporter pi = AssetImporter.GetAtPath(prefabPath);
            string data = pi != null ? pi.userData : null;
            if (!string.IsNullOrEmpty(data) && data.StartsWith(BridgeConstants.BuiltMarker, StringComparison.Ordinal))
                return data.StartsWith(BridgeConstants.BuiltMarker + assetId + ":", StringComparison.Ordinal);
            return FindModelInstance(prefab, modelPath) != null;
        }

        public static HashSet<string> MaterialPathsOf(string prefabPath, string assetId, string modelPath)
        {
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (!IsOurs(prefabPath, assetId, modelPath)) return paths;
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
            if (prefab == null) return paths;
            foreach (Renderer r in prefab.GetComponentsInChildren<Renderer>(true))
            {
                Material[] shared = r.sharedMaterials;
                if (shared == null) continue;
                for (int k = 0; k < shared.Length; k++)
                {
                    string p = shared[k] != null ? AssetDatabase.GetAssetPath(shared[k]) : null;
                    if (!string.IsNullOrEmpty(p)) paths.Add(p);
                }
            }
            return paths;
        }

        public static GameObject BuildOrUpdate(ModelwrightManifest m, ManifestImport imp, string prefabPath, string modelPath, GameObject modelAsset,
            Dictionary<string, Material> materials, Material fallback, MaterialFactory.Slots slots, List<string> warnings)
        {
            BridgeSettings s = BridgeSettings.instance;
            bool exists = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath) != null;
            if (exists)
            {
                using (var scope = new PrefabUtility.EditPrefabContentsScope(prefabPath))
                {
                    GameObject root = scope.prefabContentsRoot;
                    Transform model = FindModelInstance(root, modelPath);
                    bool replaced = false;
                    if (model == null)
                    {
                        Transform parent = root.transform;
                        Transform stale = FindStaleModel(root, ManifestIO.DirOf(prefabPath));
                        if (stale != null)
                        {
                            if (stale.parent != null) parent = stale.parent;
                            Object.DestroyImmediate(stale.gameObject);
                        }
                        var inst = (GameObject)PrefabUtility.InstantiatePrefab(modelAsset, parent);
                        inst.name = k_ModelChild;
                        model = inst.transform;
                        replaced = true;
                    }
                    else
                    {
                        StripInnerTransformOverrides(model.gameObject);
                    }
                    Configure(m, imp, s, root, model.gameObject, prefabPath, modelPath, materials, fallback, slots, warnings, false, replaced);
                }
                return AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
            }

            // in a preview scene: Configure marks components dirty, and the open scene with them
            Scene stage = EditorSceneManager.NewPreviewScene();
            var newRoot = new GameObject(m.slug);
            try
            {
                SceneManager.MoveGameObjectToScene(newRoot, stage);
                var inst = (GameObject)PrefabUtility.InstantiatePrefab(modelAsset, newRoot.transform);
                inst.name = k_ModelChild;
                Configure(m, imp, s, newRoot, inst, prefabPath, modelPath, materials, fallback, slots, warnings, true, true);
                bool ok;
                GameObject prefab = PrefabUtility.SaveAsPrefabAsset(newRoot, prefabPath, out ok);
                return ok ? prefab : null;
            }
            finally
            {
                Object.DestroyImmediate(newRoot);
                EditorSceneManager.ClosePreviewScene(stage);
            }
        }

        /// <summary>Drops overrides on bones and mesh nodes, they belong to the pose of the previous file.</summary>
        static void StripInnerTransformOverrides(GameObject model)
        {
            PropertyModification[] mods = PrefabUtility.GetPropertyModifications(model);
            if (mods == null || mods.Length == 0) return;
            Object rootSource = PrefabUtility.GetCorrespondingObjectFromSource(model.transform);
            var kept = new List<PropertyModification>(mods.Length);
            for (int i = 0; i < mods.Length; i++)
            {
                PropertyModification mod = mods[i];
                if (mod != null && mod.target is Transform && mod.target != rootSource) continue;
                kept.Add(mod);
            }
            if (kept.Count != mods.Length) PrefabUtility.SetPropertyModifications(model, kept.ToArray());
        }

        static Transform FindModelInstance(GameObject root, string modelPath)
        {
            Transform[] all = root.GetComponentsInChildren<Transform>(true);
            for (int i = 0; i < all.Length; i++)
            {
                GameObject go = all[i].gameObject;
                if (go == root || !PrefabUtility.IsAnyPrefabInstanceRoot(go) || PrefabUtility.IsPrefabAssetMissing(go)) continue;
                GameObject source = PrefabUtility.GetCorrespondingObjectFromSource(go);
                string sourcePath = source != null ? AssetDatabase.GetAssetPath(source) : null;
                if (string.Equals(sourcePath, modelPath, StringComparison.OrdinalIgnoreCase)) return all[i];
            }
            return null;
        }

        /// <summary>A broken instance (Unity names it "Model (Missing Prefab with guid: ...)") or one of another model
        /// file in the delivery folder.</summary>
        static Transform FindStaleModel(GameObject root, string dir)
        {
            Transform[] all = root.GetComponentsInChildren<Transform>(true);
            for (int i = 0; i < all.Length; i++)
            {
                GameObject go = all[i].gameObject;
                if (go == root) continue;
                string n = go.name ?? string.Empty;
                if (n != k_ModelChild && !n.StartsWith(k_ModelChild + " (Missing Prefab", StringComparison.Ordinal)) continue;
                if (PrefabUtility.IsPrefabAssetMissing(go)) return all[i];
                if (!PrefabUtility.IsAnyPrefabInstanceRoot(go)) continue;
                GameObject source = PrefabUtility.GetCorrespondingObjectFromSource(go);
                string sourcePath = source != null ? AssetDatabase.GetAssetPath(source) : null;
                if (!string.IsNullOrEmpty(sourcePath) && sourcePath.StartsWith(dir + "/", StringComparison.OrdinalIgnoreCase) && IsModelFile(sourcePath))
                    return all[i];
            }
            return null;
        }

        static bool IsModelFile(string path)
        {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            return ext == ".glb" || ext == ".gltf" || ext == ".fbx" || ext == ".obj";
        }

        // node classification

        public static bool IsCollisionNode(Transform t, Transform modelRoot)
        {
            for (Transform cur = t; cur != null; cur = cur.parent)
            {
                if (cur.name.StartsWith(k_HullPrefix, StringComparison.OrdinalIgnoreCase)) return true;
                if (cur == modelRoot) break;
            }
            return false;
        }

        /// <summary>Level of the nearest "_LOD&lt;n&gt;" ancestor, else -1. glTFast adds child objects for the extra
        /// primitives of a mesh.</summary>
        public static int LodLevelOf(Transform t, Transform modelRoot)
        {
            for (Transform cur = t; cur != null; cur = cur.parent)
            {
                Match match = s_LodSuffix.Match(cur.name);
                if (match.Success) return int.Parse(match.Groups[1].Value);
                if (cur == modelRoot) break;
            }
            return -1;
        }

        static List<Renderer> DetailRenderers(GameObject model)
        {
            Renderer[] all = model.GetComponentsInChildren<Renderer>(true);
            var levels = new int[all.Length];
            int best = int.MaxValue;
            for (int i = 0; i < all.Length; i++)
            {
                levels[i] = IsCollisionNode(all[i].transform, model.transform) ? -2 : LodLevelOf(all[i].transform, model.transform);
                if (levels[i] >= 0 && levels[i] < best) best = levels[i];
            }
            var result = new List<Renderer>();
            for (int i = 0; i < all.Length; i++)
                if (levels[i] == -1 || levels[i] == best) result.Add(all[i]);
            return result;
        }

        static Mesh MeshOf(Renderer r)
        {
            var skinned = r as SkinnedMeshRenderer;
            if (skinned != null) return skinned.sharedMesh;
            var filter = r.GetComponent<MeshFilter>();
            return filter != null ? filter.sharedMesh : null;
        }

        public static void CountGeometry(GameObject modelAsset, ImportResult r)
        {
            List<Renderer> renderers = DetailRenderers(modelAsset);
            for (int i = 0; i < renderers.Count; i++)
            {
                Mesh mesh = MeshOf(renderers[i]);
                if (mesh == null) continue;
                r.vertices += mesh.vertexCount;
                for (int s = 0; s < mesh.subMeshCount; s++)
                {
                    long indices = mesh.GetIndexCount(s);
                    MeshTopology topology = mesh.GetTopology(s);
                    if (topology == MeshTopology.Triangles) r.triangles += (int)(indices / 3);
                    else if (topology == MeshTopology.Quads) r.triangles += (int)(indices / 2); // 4 indices = 2 triangles
                }
            }
        }

        /// <summary>From mesh bounds and transforms. Renderer.bounds is unreliable on a prefab asset.</summary>
        public static bool TryMeasure(GameObject model, out Bounds bounds)
        {
            bounds = new Bounds(Vector3.zero, Vector3.zero);
            List<Renderer> renderers = DetailRenderers(model);
            bool any = false;
            float minX = 0f, minY = 0f, minZ = 0f, maxX = 0f, maxY = 0f, maxZ = 0f;
            for (int i = 0; i < renderers.Count; i++)
            {
                Mesh mesh = MeshOf(renderers[i]);
                if (mesh == null) continue;
                Bounds mb = mesh.bounds;
                Vector3 c = mb.center;
                Vector3 e = mb.extents;
                Matrix4x4 toWorld = renderers[i].transform.localToWorldMatrix;
                var skinned = renderers[i] as SkinnedMeshRenderer;
                if (skinned != null)
                {
                    // skinning ignores the node's transform: mesh to world is bone * bindpose
                    Transform[] bones = skinned.bones;
                    Matrix4x4[] bind = mesh.bindposes;
                    if (bones != null && bind != null && bones.Length > 0 && bind.Length > 0 && bones[0] != null)
                        toWorld = bones[0].localToWorldMatrix * bind[0];
                }
                for (int corner = 0; corner < 8; corner++)
                {
                    var p = new Vector3(
                        c.x + ((corner & 1) == 0 ? -e.x : e.x),
                        c.y + ((corner & 2) == 0 ? -e.y : e.y),
                        c.z + ((corner & 4) == 0 ? -e.z : e.z));
                    p = toWorld.MultiplyPoint3x4(p);
                    if (!any)
                    {
                        minX = maxX = p.x; minY = maxY = p.y; minZ = maxZ = p.z;
                        any = true;
                        continue;
                    }
                    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
                    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
                    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
                }
            }
            if (!any) return false;
            bounds = new Bounds(
                new Vector3((minX + maxX) * 0.5f, (minY + maxY) * 0.5f, (minZ + maxZ) * 0.5f),
                new Vector3(maxX - minX, maxY - minY, maxZ - minZ));
            return true;
        }

        // inspection

        const int k_MaxReportedNames = 8;
        const int k_MaxReportedColliders = 64;

        public static AckInspection Inspect(GameObject prefab, Avatar avatar)
        {
            var result = new AckInspection { version = 1 };
            Transform root = prefab.transform;
            Vector3 position = root.localPosition;
            Vector3 rotation = root.localEulerAngles;
            Vector3 scale = root.localScale;
            result.rootPosition = new[] { position.x, position.y, position.z };
            result.rootRotation = new[] { rotation.x, rotation.y, rotation.z };
            result.rootScale = new[] { scale.x, scale.y, scale.z };

            RenderPipelineKind pipeline = RenderPipelineDetector.Current;
            var broken = new List<string>();
            Renderer[] renderers = prefab.GetComponentsInChildren<Renderer>(true);
            for (int i = 0; i < renderers.Length; i++)
            {
                if (IsCollisionNode(renderers[i].transform, root)) continue;
                Material[] shared = renderers[i].sharedMaterials;
                if (shared == null) continue;
                for (int k = 0; k < shared.Length; k++)
                {
                    result.materialSlots++;
                    Material material = shared[k];
                    if (material == null) { result.emptySlots++; continue; }
                    if (CanDraw(material, pipeline)) continue;
                    string name = string.IsNullOrEmpty(material.name) ? "?" : material.name;
                    if (broken.Count < k_MaxReportedNames && !broken.Contains(name)) broken.Add(name);
                }
            }
            result.brokenMaterials = broken.ToArray();

            LODGroup group = prefab.GetComponentInChildren<LODGroup>(true);
            LOD[] lods = group != null ? group.GetLODs() : null;
            result.lodLevels = lods != null ? lods.Length : 0;

            var kinds = new List<string>();
            Collider[] colliders = prefab.GetComponentsInChildren<Collider>(true);
            for (int i = 0; i < colliders.Length && kinds.Count < k_MaxReportedColliders; i++)
            {
                var mesh = colliders[i] as MeshCollider;
                if (mesh != null) kinds.Add(mesh.convex ? "convex" : "mesh");
                else if (colliders[i] is BoxCollider) kinds.Add("box");
                else if (colliders[i] is CapsuleCollider) kinds.Add("capsule");
                else if (colliders[i] is SphereCollider) kinds.Add("sphere");
                else kinds.Add("other");
            }
            result.colliders = kinds.ToArray();

            result.staticFlags = GameObjectUtility.GetStaticEditorFlags(prefab) != 0;
            result.avatar = avatar == null ? "none" : (!avatar.isValid ? "invalid" : (avatar.isHuman ? "humanoid" : "generic"));
            Animator animator = prefab.GetComponentInChildren<Animator>(true);
            RuntimeAnimatorController controller = animator != null ? animator.runtimeAnimatorController : null;
            result.animatorController = controller != null;
            result.animationClips = controller != null && controller.animationClips != null ? controller.animationClips.Length : 0;
            ClothUpright cloth = prefab.GetComponentInChildren<ClothUpright>(true);
            result.clothVertices = cloth != null ? cloth.vertices : 0;
            result.skinStretch = SkinStretch(prefab);
            return result;
        }

        /// <summary>
        /// Longest side of the skinned rest pose over the same vertices moved by the heaviest bone's matrix.
        /// 1 = bind pose, about 1.03 on Tripo rigs, far above 1 = bind matrices do not fit, 0 = not skinned.
        /// </summary>
        static float SkinStretch(GameObject prefab)
        {
            var smr = prefab.GetComponentInChildren<SkinnedMeshRenderer>(true);
            if (smr == null || smr.sharedMesh == null || smr.bones == null) return 0f;
            Mesh mesh = smr.sharedMesh;
            Matrix4x4[] bind = mesh.bindposes;
            Transform[] bones = smr.bones;
            BoneWeight[] weights = mesh.boneWeights;
            Vector3[] verts = mesh.vertices;
            if (bind == null || bind.Length != bones.Length || bones.Length == 0 || weights == null || weights.Length != verts.Length || verts.Length == 0) return 0f;
            var skin = new Matrix4x4[bind.Length];
            for (int i = 0; i < bind.Length; i++) skin[i] = bones[i] != null ? bones[i].localToWorldMatrix * bind[i] : Matrix4x4.identity;
            int step = Mathf.Max(1, verts.Length / 20000);
            var load = new float[bind.Length];
            for (int i = 0; i < verts.Length; i += step)
            {
                BoneWeight w = weights[i];
                if (w.boneIndex0 < load.Length) load[w.boneIndex0] += w.weight0;
                if (w.boneIndex1 < load.Length) load[w.boneIndex1] += w.weight1;
                if (w.boneIndex2 < load.Length) load[w.boneIndex2] += w.weight2;
                if (w.boneIndex3 < load.Length) load[w.boneIndex3] += w.weight3;
            }
            int main = 0;
            for (int i = 1; i < load.Length; i++) if (load[i] > load[main]) main = i;
            Matrix4x4 one = skin[main];
            bool any = false;
            Vector3 min = Vector3.zero, max = Vector3.zero, rmin = Vector3.zero, rmax = Vector3.zero;
            for (int i = 0; i < verts.Length; i += step)
            {
                BoneWeight w = weights[i];
                Vector3 p = verts[i];
                Vector3 q = skin[w.boneIndex0].MultiplyPoint3x4(p) * w.weight0 + skin[w.boneIndex1].MultiplyPoint3x4(p) * w.weight1
                    + skin[w.boneIndex2].MultiplyPoint3x4(p) * w.weight2 + skin[w.boneIndex3].MultiplyPoint3x4(p) * w.weight3;
                Vector3 r = one.MultiplyPoint3x4(p);
                if (!any) { min = q; max = q; rmin = r; rmax = r; any = true; }
                else { min = Vector3.Min(min, q); max = Vector3.Max(max, q); rmin = Vector3.Min(rmin, r); rmax = Vector3.Max(rmax, r); }
            }
            if (!any) return 0f;
            Vector3 posed = max - min;
            Vector3 bound = rmax - rmin;
            float a = Mathf.Max(posed.x, Mathf.Max(posed.y, posed.z));
            float b = Mathf.Max(bound.x, Mathf.Max(bound.y, bound.z));
            return b > 0f ? a / b : 0f;
        }

        /// <summary>False when Unity draws magenta or nothing, as with a shader of another pipeline.</summary>
        static bool CanDraw(Material material, RenderPipelineKind pipeline)
        {
            Shader shader = material.shader;
            if (shader == null) return false;
            string name = shader.name ?? string.Empty;
            if (name == "Hidden/InternalErrorShader" || !shader.isSupported) return false;
            bool builtIn = name == "Standard" || name.StartsWith("Standard (", StringComparison.Ordinal)
                || name.StartsWith("Legacy Shaders/", StringComparison.Ordinal) || name.StartsWith("Mobile/", StringComparison.Ordinal);
            bool urp = name.StartsWith("Universal Render Pipeline/", StringComparison.Ordinal);
            bool hdrp = name.StartsWith("HDRP/", StringComparison.Ordinal);
            switch (pipeline)
            {
                case RenderPipelineKind.URP: return !builtIn && !hdrp;
                case RenderPipelineKind.HDRP: return !builtIn && !urp;
                case RenderPipelineKind.BuiltIn: return !urp && !hdrp;
                default: return true;
            }
        }

        static void Configure(ModelwrightManifest m, ManifestImport imp, BridgeSettings s, GameObject root, GameObject model,
            string prefabPath, string modelPath, Dictionary<string, Material> materials, Material fallback, MaterialFactory.Slots slots, List<string> warnings,
            bool firstBuild, bool modelIsNew)
        {
            Renderer[] all = model.GetComponentsInChildren<Renderer>(true);
            var visible = new List<Renderer>();
            var hulls = new List<MeshFilter>();
            for (int i = 0; i < all.Length; i++)
            {
                if (IsCollisionNode(all[i].transform, model.transform))
                {
                    all[i].enabled = false;
                    var filter = all[i].GetComponent<MeshFilter>();
                    if (filter != null && filter.sharedMesh != null) hulls.Add(filter);
                }
                else
                {
                    visible.Add(all[i]);
                }
            }

            string materialDir = ManifestIO.DirOf(prefabPath) + "/Materials";
            bool unmatched = false;
            Material only = m.materials != null && m.materials.Length == 1 ? fallback : null;
            for (int i = 0; i < visible.Count; i++)
            {
                Material[] shared = visible[i].sharedMaterials;
                bool changed = false;
                for (int k = 0; k < shared.Length; k++)
                {
                    if (!IsPluginOwned(shared[k], modelPath, materialDir)) continue;
                    Material found = null;
                    string key = shared[k] != null ? CleanMaterialName(shared[k].name) : null;
                    if (!string.IsNullOrEmpty(key)) materials.TryGetValue(key, out found);
                    string currentPath = shared[k] != null ? AssetDatabase.GetAssetPath(shared[k]) : null;
                    bool rebind = found == null
                        ? string.IsNullOrEmpty(currentPath) || string.Equals(currentPath, modelPath, StringComparison.OrdinalIgnoreCase) || GeneratedAssets.RecordedFor(currentPath, m.assetId)
                        : slots != null && slots.TookUnslotted(currentPath);
                    if (rebind)
                    {
                        string source = SourceMaterialName(visible[i], k);
                        Material bySource;
                        if (!string.IsNullOrEmpty(source) && materials.TryGetValue(source, out bySource) && bySource != null) found = bySource;
                    }
                    if (found == null) found = only;
                    if (found == null && m.materials != null && shared.Length == m.materials.Length) materials.TryGetValue(m.materials[k].name, out found);
                    if (found == null)
                    {
                        if (!materials.ContainsValue(shared[k])) unmatched = true;
                        if (shared[k] != null || fallback == null) continue;
                        found = fallback;
                    }
                    if (shared[k] != found) { shared[k] = found; changed = true; }
                }
                if (changed) visible[i].sharedMaterials = shared;
            }
            if (unmatched && materials.Count > 0)
                warnings.Add(L.T("部分材质槽无法按名称匹配，请检查预制体的材质。", "Some material slots could not be matched by name. Check the materials of the prefab.", "一部のマテリアルスロットを名前で対応付けできませんでした。プレハブのマテリアルを確認してください。"));

            bool delivered = imp.lodScreenHeights != null && imp.lodScreenHeights.Length > 0;
            float[] heights = delivered ? imp.lodScreenHeights : s.lodScreenHeights;
            SetupLodGroup(root, model, visible, heights, delivered, s.lodCullHeight, imp.lodGroup && s.createLodGroup, firstBuild, modelIsNew);

            // UCX_ hulls win over everything but "none", "box" and "capsule"
            string wanted = imp.collider ?? "project";
            bool useHulls = hulls.Count > 0 && wanted != "none" && wanted != "box" && wanted != "capsule";
            if (useHulls)
            {
                // the prefab has other colliders but this hull has none: removed by hand
                bool anyCollider = root.GetComponentInChildren<Collider>(true) != null;
                bool skipped = false;
                for (int i = 0; i < hulls.Count; i++)
                {
                    var mc = hulls[i].GetComponent<MeshCollider>();
                    if (mc == null)
                    {
                        if (!modelIsNew && anyCollider) { skipped = true; continue; }
                        mc = hulls[i].gameObject.AddComponent<MeshCollider>();
                    }
                    mc.sharedMesh = hulls[i].sharedMesh;
                    mc.convex = true;
                }
                if (skipped)
                    warnings.Add(L.T("预制体已存在，部分 UCX_ 碰撞网格未自动添加碰撞体。", "The prefab already exists, so some UCX_ meshes were not given a collider.", "プレハブがすでにあるため、一部の UCX_ メッシュにコライダーを追加していません。"));
            }
            else if (firstBuild || modelIsNew)
            {
                SetupCollider(root, model, ParseCollider(wanted, s.defaultCollider), m.kind != "static", warnings);
            }

            if (firstBuild)
            {
                if ((imp.staticFlags || s.markStatic) && m.kind == "static")
                {
                    const StaticEditorFlags flags = StaticEditorFlags.ContributeGI | StaticEditorFlags.OccluderStatic |
                                                    StaticEditorFlags.OccludeeStatic | StaticEditorFlags.BatchingStatic |
                                                    StaticEditorFlags.ReflectionProbeStatic;
                    Transform[] transforms = root.GetComponentsInChildren<Transform>(true);
                    for (int i = 0; i < transforms.Length; i++) GameObjectUtility.SetStaticEditorFlags(transforms[i].gameObject, flags);
                }
            }
            else if (modelIsNew)
            {
                StaticEditorFlags rootFlags = GameObjectUtility.GetStaticEditorFlags(root);
                if (rootFlags != 0)
                {
                    Transform[] transforms = model.GetComponentsInChildren<Transform>(true);
                    for (int i = 0; i < transforms.Length; i++) GameObjectUtility.SetStaticEditorFlags(transforms[i].gameObject, rootFlags);
                }
            }

            if (m.kind != "static")
            {
                SetupAnimator(m, root, model, prefabPath, modelPath, warnings);
                // after the Animator, which rewrites the rest pose
                try
                {
                    SkirtStabiliser.Remove(root, model, ManifestIO.DirOf(prefabPath), m.slug, prefabPath, warnings);
                }
                catch (Exception e)
                {
                    Debug.LogException(e);
                    warnings.Add(L.T("无法恢复模型原有的蒙皮：", "The original skinning of the model could not be restored: ", "モデル本来のスキンを復元できませんでした：") + e.Message);
                }
                try
                {
                    FaceSmoother.Apply(m, imp, root, model, prefabPath, modelPath, warnings);
                }
                catch (Exception e)
                {
                    Debug.LogException(e);
                    warnings.Add(L.T("面部平滑失败，已按原网格导入：", "Face smoothing failed; imported with the original mesh: ", "顔のスムージングに失敗したため、元のメッシュでインポートしました：") + e.Message);
                }
            }
        }

        static void SetupAnimator(ModelwrightManifest m, GameObject root, GameObject model, string prefabPath, string modelPath, List<string> warnings)
        {
            string dir = ManifestIO.DirOf(prefabPath);
            Dictionary<string, bool> stated = ClipIntent.Stated(modelPath);
            var clips = new List<AnimationClip>();
            var sources = new List<string>();
            CollectClips(modelPath, clips, stated, sources);
            if (m.animations != null)
                for (int i = 0; i < m.animations.Length; i++) CollectClips(dir + "/" + m.animations[i].file, clips, null, sources);

            Animator animator = model.GetComponent<Animator>();
            if (animator == null) animator = model.GetComponentInChildren<Animator>(true);
            if (animator == null) animator = root.GetComponent<Animator>();
            if (clips.Count == 0) return;
            if (animator == null) animator = model.AddComponent<Animator>();

            string[] candidates = GeneratedAssets.FileCandidates(dir, m.slug, ".controller");
            RuntimeAnimatorController current = animator.runtimeAnimatorController;
            string controllerPath;
            string kept = null;
            if (current != null)
            {
                string currentPath = AssetDatabase.GetAssetPath(current);
                if (Array.FindIndex(candidates, (c) => string.Equals(c, currentPath, StringComparison.OrdinalIgnoreCase)) < 0) return;
                GeneratedAssets.Claim claim = GeneratedAssets.Inspect(currentPath, m.assetId, GeneratedAssets.Kind.Controller);
                if (claim == GeneratedAssets.Claim.Unrecorded)
                {
                    GeneratedAssets.KeptLegacy(GeneratedAssets.Kind.Controller, currentPath, warnings);
                    return;
                }
                if (claim != GeneratedAssets.Claim.Ours)
                {
                    warnings.Add(L.T("动画控制器「" + currentPath + "」已被修改，本次的动作片段未加入。如需重新生成，请清空预制体上 Animator 的 Controller 后重新发送。",
                        "The animator controller \"" + currentPath + "\" was changed by hand, so the new clips were not added to it. To rebuild it, clear the Controller of the prefab's Animator and send again.", "アニメーターコントローラー「" + currentPath + "」は変更されているため、今回のアニメーションクリップを追加していません。作り直すには、プレハブの Animator の Controller を空にして再送信してください。"));
                    return;
                }
                controllerPath = currentPath;
            }
            else
            {
                controllerPath = GeneratedAssets.Place(candidates, m.assetId, GeneratedAssets.Kind.Controller, out kept);
                if (controllerPath == null)
                {
                    warnings.Add(GeneratedAssets.NoRoomWarning(candidates[0]));
                    return;
                }
            }
            if (kept != null) warnings.Add(GeneratedAssets.KeptWarning(kept, controllerPath));

            AnimatorController controller = AssetDatabase.LoadAssetAtPath<AnimatorController>(controllerPath);
            if (controller == null) controller = AnimatorController.CreateAnimatorControllerAtPath(controllerPath);
            if (controller != null && (controller.layers == null || controller.layers.Length == 0)) controller.AddLayer("Base Layer");
            if (controller == null || controller.layers == null || controller.layers.Length == 0)
            {
                warnings.Add(L.T("无法创建动画控制器：", "Could not create the animator controller: ", "アニメーターコントローラーを作成できませんでした：") + controllerPath);
                return;
            }
            AnimatorStateMachine machine = controller.layers[0].stateMachine;
            ChildAnimatorState[] old = machine.states;
            if (old != null)
                for (int i = 0; i < old.Length; i++)
                    if (old[i].state != null) machine.RemoveState(old[i].state);
            AnimatorControllerParameter[] parameters = controller.parameters;
            for (int i = parameters.Length - 1; i >= 0; i--)
                if (parameters[i].name.StartsWith(PacePrefix, StringComparison.Ordinal)) controller.RemoveParameter(parameters[i]);

            AnimatorState idle = null, standing = null, safe = null;
            var entries = new List<ModelwrightMotionBindings.Entry>();
            var speeds = new Dictionary<string, Dictionary<string, float>>(StringComparer.OrdinalIgnoreCase);
            var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            AnimationClip[] motions = ClipIntent.Playables(clips, sources, modelPath, stated, dir, m.assetId, warnings);
            for (int i = 0; i < clips.Count; i++)
            {
                AnimationClip motion = motions[i];
                // named after the clip it plays, a copy included: Animator.Play(clip.name) finds the state
                string stateName = string.IsNullOrEmpty(motion.name) ? "Clip" + (i + 1) : motion.name;
                string unique = stateName;
                for (int n = 2; used.Contains(unique); n++) unique = stateName + " " + n;
                used.Add(unique);
                AnimatorState state = machine.AddState(unique);
                state.motion = motion;
                if (!ModelwrightMotionBindings.IsOneShot(stateName))
                {
                    string lower = stateName.ToLowerInvariant();
                    if (idle == null && ModelwrightMotionBindings.IsIdle(stateName)) idle = state;
                    if (standing == null && lower.Contains("standing") && !lower.Contains("walk") && !lower.Contains("run") && !lower.Contains("turn")) standing = state;
                    if (safe == null) safe = state;
                }
                string source = clips[i].name;
                string file = sources[i];
                if (!speeds.TryGetValue(file, out Dictionary<string, float> fileSpeeds)) speeds[file] = fileSpeeds = ClipIntent.StatedSpeeds(file);
                float speed = fileSpeeds.TryGetValue(source, out float s) ? s : 0f;
                string parameter = "";
                if (speed > 0f)
                {
                    parameter = PacePrefix + entries.Count.ToString(System.Globalization.CultureInfo.InvariantCulture);
                    controller.AddParameter(new AnimatorControllerParameter { name = parameter, type = AnimatorControllerParameterType.Float, defaultFloat = 1f });
                    state.speedParameter = parameter;
                    state.speedParameterActive = true;
                }
                entries.Add(new ModelwrightMotionBindings.Entry { source = source, sourceFile = file, state = unique, clip = motion, speed = speed, speedParameter = parameter });
            }
            if (idle == null && safe == null) safe = machine.AddState(RestState);
            machine.defaultState = idle != null ? idle : standing != null ? standing : safe;
            // the setter also writes the avatar's default pose into the skeleton, Unity 6000.6 needs it when Play starts
            animator.runtimeAnimatorController = controller;
            // With root motion off, a Humanoid avatar from a Tripo FBX (Armature scaled 100) puts its hips
            // about 10^6 units away in Unity 6000.6.
            animator.applyRootMotion = true;
            var bindings = root.GetComponent<ModelwrightMotionBindings>();
            if (bindings == null) bindings = root.AddComponent<ModelwrightMotionBindings>();
            bindings.controller = controller;
            bindings.reference = animator.transform;
            Vector3 rootScale = root.transform.lossyScale, modelScale = animator.transform.lossyScale;
            bindings.referenceScale = new Vector3(Ratio(modelScale.x, rootScale.x), Ratio(modelScale.y, rootScale.y), Ratio(modelScale.z, rootScale.z));
            bindings.entries = entries;
            bindings.speedContract = ModelwrightMotionBindings.CurrentSpeedContract;
            EditorUtility.SetDirty(bindings);
            EditorUtility.SetDirty(controller);
            // CreateAnimatorControllerAtPath leaves an empty shell on disk (Unity 6)
            AssetDatabase.SaveAssetIfDirty(controller);
            GeneratedAssets.Wrote(controllerPath, GeneratedAssets.Kind.Controller);
        }

        /// <summary>Without the importer's preview clips.</summary>
        static void CollectClips(string assetPath, List<AnimationClip> into, Dictionary<string, bool> stated, List<string> sources)
        {
            if (string.IsNullOrEmpty(assetPath)) return;
            Object[] subs = AssetDatabase.LoadAllAssetsAtPath(assetPath);
            if (subs == null) return;
            for (int i = 0; i < subs.Length; i++)
            {
                var clip = subs[i] as AnimationClip;
                if (clip == null || clip.name.StartsWith("__preview__", StringComparison.Ordinal)) continue;
                // Meshy's rigged FBX has a take "Armature|clip0|baselayer" with the bind pose
                bool ours = stated != null && stated.ContainsKey(clip.name);
                if ((clip.length < 0.1f && !ours) || System.Text.RegularExpressions.Regex.IsMatch(clip.name, @"\|clip\d+\|baselayer$")) continue;
                if (into.Contains(clip)) continue;
                into.Add(clip);
                sources.Add(assetPath);
            }
        }

        public const string PacePrefix = "MW_Pace_";
        public const string RestState = "Modelwright Rest";

        static float Ratio(float a, float b) => Mathf.Abs(b) < 1e-8f ? a : a / b;

        static bool IsPluginOwned(Material current, string modelPath, string materialDir)
        {
            if (current == null) return true;
            string p = AssetDatabase.GetAssetPath(current);
            if (string.IsNullOrEmpty(p)) return true;
            if (string.Equals(p, modelPath, StringComparison.OrdinalIgnoreCase)) return true;
            if (p.StartsWith(materialDir + "/", StringComparison.OrdinalIgnoreCase)) return true;
            return !p.StartsWith("Assets/", StringComparison.OrdinalIgnoreCase) && !p.StartsWith("Packages/", StringComparison.OrdinalIgnoreCase);
        }

        static string SourceMaterialName(Renderer renderer, int slot)
        {
            Renderer source = PrefabUtility.GetCorrespondingObjectFromSource(renderer);
            if (source == null) return null;
            Material[] own = source.sharedMaterials;
            return own != null && slot < own.Length && own[slot] != null ? CleanMaterialName(own[slot].name) : null;
        }

        static string CleanMaterialName(string name)
        {
            if (string.IsNullOrEmpty(name)) return name;
            const string instance = " (Instance)";
            if (name.EndsWith(instance, StringComparison.Ordinal)) name = name.Substring(0, name.Length - instance.Length);
            int slash = name.LastIndexOf('/');
            return slash >= 0 ? name.Substring(slash + 1) : name;
        }

        /// <summary>Reuses the importer's LODGroup, a Renderer can belong to one group.</summary>
        static void SetupLodGroup(GameObject root, GameObject model, List<Renderer> renderers, float[] heights, bool fromDelivery, float cullHeight,
            bool wanted, bool firstBuild, bool modelIsNew)
        {
            var levels = new SortedDictionary<int, List<Renderer>>();
            for (int i = 0; i < renderers.Count; i++)
            {
                int level = LodLevelOf(renderers[i].transform, model.transform);
                if (level < 0) continue;
                List<Renderer> list;
                if (!levels.TryGetValue(level, out list)) { list = new List<Renderer>(); levels[level] = list; }
                list.Add(renderers[i]);
            }
            if (levels.Count < 2)
            {
                LODGroup stale = firstBuild ? null : root.GetComponent<LODGroup>();
                if (stale != null && DrivesOnlyModel(stale, model.transform)) Object.DestroyImmediate(stale);
                return;
            }
            if (!wanted) return;

            LODGroup group = root.GetComponentInChildren<LODGroup>(true);
            bool created = group == null;
            if (created) group = root.AddComponent<LODGroup>();

            LOD[] old = created ? null : group.GetLODs();
            bool keepHeights = !firstBuild && old != null && old.Length == levels.Count
                && (!modelIsNew || group.gameObject == root);

            cullHeight = Mathf.Clamp(cullHeight, 0.0001f, 0.5f);
            var lods = new List<LOD>();
            int index = 0;
            float previous = 1f;
            foreach (KeyValuePair<int, List<Renderer>> kv in levels)
            {
                float h;
                if (keepHeights)
                {
                    h = old[index].screenRelativeTransitionHeight;
                }
                else
                {
                    bool last = index == levels.Count - 1;
                    h = heights != null && index < heights.Length ? heights[index] : previous * 0.5f;
                    if (last && !(fromDelivery && heights != null && index < heights.Length && heights[index] > 0f)) h = cullHeight;
                }
                if (!keepHeights && (!(h > 0f) || h >= previous)) h = previous * 0.5f; // SetLODs needs descending heights
                var lod = new LOD(h, kv.Value.ToArray());
                if (keepHeights) lod.fadeTransitionWidth = old[index].fadeTransitionWidth;
                lods.Add(lod);
                previous = h;
                index++;
            }
            group.SetLODs(lods.ToArray());
            group.RecalculateBounds();
        }

        static bool DrivesOnlyModel(LODGroup group, Transform model)
        {
            LOD[] lods = group.GetLODs();
            if (lods == null) return true;
            for (int i = 0; i < lods.Length; i++)
            {
                Renderer[] rs = lods[i].renderers;
                if (rs == null) continue;
                for (int k = 0; k < rs.Length; k++)
                    if (rs[k] != null && !rs[k].transform.IsChildOf(model)) return false;
            }
            return true;
        }

        static ColliderMode ParseCollider(string value, ColliderMode projectDefault)
        {
            switch (value)
            {
                case "none": return ColliderMode.None;
                case "box": return ColliderMode.Box;
                case "mesh": return ColliderMode.Mesh;
                case "convex": return ColliderMode.Convex;
                case "capsule": return ColliderMode.Capsule;
                default: return projectDefault;
            }
        }

        internal static List<MeshFilter> ColliderParts(GameObject model)
        {
            var parts = new List<MeshFilter>();
            var levels = new List<int>();
            int coarsest = -1;
            foreach (MeshFilter filter in model.GetComponentsInChildren<MeshFilter>(true))
            {
                if (filter.sharedMesh == null || IsCollisionNode(filter.transform, model.transform)) continue;
                Renderer renderer = filter.GetComponent<Renderer>();
                if (renderer == null) continue;
                int level = LodLevelOf(filter.transform, model.transform);
                parts.Add(filter);
                levels.Add(level);
                if (level > coarsest) coarsest = level;
            }
            var result = new List<MeshFilter>();
            for (int i = 0; i < parts.Count; i++)
                if (levels[i] < 0 || levels[i] == coarsest) result.Add(parts[i]);
            return result;
        }

        static void SetupCollider(GameObject root, GameObject model, ColliderMode mode, bool rigged, List<string> warnings)
        {
            if (mode == ColliderMode.None) return;
            if (root.GetComponentInChildren<Collider>(true) != null) return;

            switch (mode)
            {
                case ColliderMode.Box:
                case ColliderMode.Capsule:
                {
                    Bounds b;
                    if (!TryMeasure(model, out b)) return;
                    if (mode == ColliderMode.Box)
                    {
                        var box = root.AddComponent<BoxCollider>();
                        box.center = b.center;
                        box.size = b.size;
                    }
                    else
                    {
                        var cap = root.AddComponent<CapsuleCollider>();
                        cap.direction = 1;
                        cap.center = b.center;
                        float radius = Mathf.Max(b.size.x, b.size.z) * 0.5f;
                        if (rigged) radius = Mathf.Min(radius, b.size.y * 0.25f);
                        cap.radius = radius;
                        cap.height = Mathf.Max(b.size.y, radius * 2f);
                    }
                    break;
                }
                default:
                {
                    List<MeshFilter> parts = ColliderParts(model);
                    if (parts.Count == 0)
                    {
                        warnings.Add(L.T("没有可用于网格碰撞体的静态网格，蒙皮模型请使用胶囊体。", "There is no static mesh for a mesh collider. Use Capsule for skinned models.", "メッシュコライダーに使える静的メッシュがありません。スキンメッシュのモデルにはカプセルを使用してください。"));
                        return;
                    }
                    for (int i = 0; i < parts.Count; i++)
                    {
                        var mc = parts[i].gameObject.AddComponent<MeshCollider>();
                        mc.sharedMesh = parts[i].sharedMesh;
                        mc.convex = mode == ColliderMode.Convex; // limit: 255 triangles
                    }
                    break;
                }
            }
        }
    }

    internal static class ScenePlacer
    {
        public static GameObject Place(GameObject prefab, PlacementMode mode, bool select, bool frame)
        {
            var inst = PrefabUtility.InstantiatePrefab(prefab) as GameObject;
            if (inst == null) return null;
            StageUtility.PlaceGameObjectInCurrentStage(inst);

            Vector3 pos = Vector3.zero;
            SceneView view = SceneView.lastActiveSceneView;
            Transform sel = Selection.activeTransform;
            if (mode == PlacementMode.AtSelection && sel != null)
            {
                pos = sel.position;
                if (sel.parent != null) inst.transform.SetParent(sel.parent, true);
            }
            else if (mode != PlacementMode.WorldOrigin && view != null)
            {
                pos = view.pivot;
            }
            if (mode == PlacementMode.SceneViewPivot || (mode == PlacementMode.AtSelection && sel == null)) pos = FreeSpot(inst, pos, view);
            inst.transform.position = pos;
            GameObjectUtility.EnsureUniqueNameForSibling(inst);

            Undo.RegisterCreatedObjectUndo(inst, "Place Modelwright Asset");
            EditorSceneManager.MarkSceneDirty(inst.scene);
            Focus(inst, select, frame);
            return inst;
        }

        /// <summary>Alternates right and left of the view centre, one footprint plus a gap per step. Objects many times
        /// larger, such as floors, do not block.</summary>
        static Vector3 FreeSpot(GameObject inst, Vector3 pos, SceneView view)
        {
            Bounds own;
            if (!RendererBounds(inst, out own)) return pos;
            Vector3 offset = own.center - inst.transform.position;
            Vector3 size = own.size;
            float width = Mathf.Max(size.x, size.z, 0.05f);
            float footprint = Mathf.Max(size.x * size.z, 0.01f);

            List<Bounds> others = new List<Bounds>();
            var models = new Dictionary<Transform, Bounds>();
            StageHandle stage = StageUtility.GetStageHandle(inst);
            foreach (Renderer r in stage.FindComponentsOfType<Renderer>())
            {
                if (r == null || !r.enabled || !r.gameObject.activeInHierarchy) continue;
                if (r.transform == inst.transform || r.transform.IsChildOf(inst.transform)) continue;
                Bounds b = r.bounds;
                if (b.size.sqrMagnitude <= 0f) continue;
                GameObject root = PrefabUtility.GetOutermostPrefabInstanceRoot(r.gameObject);
                Transform key = root != null ? root.transform : r.transform;
                Bounds whole;
                if (models.TryGetValue(key, out whole)) { whole.Encapsulate(b); models[key] = whole; }
                else models[key] = b;
                if (b.size.x * b.size.z > 25f * Mathf.Max(footprint, 1f)) continue;
                others.Add(b);
            }
            Bounds? centred = null;
            foreach (KeyValuePair<Transform, Bounds> m in models)
                if (m.Value.Contains(pos) && (centred == null || Volume(m.Value) < Volume(centred.Value))) centred = m.Value;

            Vector3 right = view != null ? view.rotation * Vector3.right : Vector3.right;
            right.y = 0f;
            if (right.sqrMagnitude < 1e-6f) right = Vector3.right;
            right.Normalize();
            float step = width + Mathf.Max(0.25f * width, 0.2f);
            for (int k = 0; k <= 16; k++)
            {
                float along = k == 0 ? 0f : ((k + 1) / 2) * step * (k % 2 == 1 ? 1f : -1f);
                Vector3 candidate = pos + right * along;
                candidate.y = BaseHeight(inst, candidate, pos, own, centred);
                if (!Blocked(new Bounds(candidate + offset, size), others)) return candidate;
            }
            Vector3 fallback = pos;
            fallback.y = BaseHeight(inst, pos, pos, own, centred);
            return fallback;
        }

        static float Volume(Bounds b) { return b.size.x * b.size.y * b.size.z; }

        /// <summary>Pivot height for the highest collider below the view centre, else the level of the model in view,
        /// else the view centre.</summary>
        static float BaseHeight(GameObject inst, Vector3 spot, Vector3 pivot, Bounds own, Bounds? centred)
        {
            float baseOffset = own.min.y - inst.transform.position.y;
            PhysicsScene physics = inst.scene.GetPhysicsScene();
            Physics.SyncTransforms();
            var hits = new RaycastHit[32];
            Vector3 from = new Vector3(spot.x, pivot.y + 0.01f, spot.z);
            int n = physics.Raycast(from, Vector3.down, hits, 100000f, Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore);
            float best = float.NegativeInfinity;
            for (int i = 0; i < n && i < hits.Length; i++)
            {
                Collider c = hits[i].collider;
                if (c == null || c.transform == inst.transform || c.transform.IsChildOf(inst.transform)) continue;
                if (hits[i].point.y > best) best = hits[i].point.y;
            }
            if (!float.IsNegativeInfinity(best)) return best - baseOffset;
            if (centred != null) return centred.Value.min.y - baseOffset;
            return pivot.y;
        }

        static bool Blocked(Bounds box, List<Bounds> others)
        {
            float lift = 0.02f * box.size.y + 0.005f;
            for (int i = 0; i < others.Count; i++)
            {
                Bounds o = others[i];
                bool plan = o.min.x < box.max.x && o.max.x > box.min.x && o.min.z < box.max.z && o.max.z > box.min.z;
                bool height = o.max.y > box.min.y + lift && o.min.y < box.max.y;
                if (plan && height) return true;
            }
            return false;
        }

        static bool RendererBounds(GameObject go, out Bounds bounds)
        {
            bounds = default(Bounds);
            bool any = false;
            foreach (Renderer r in go.GetComponentsInChildren<Renderer>(false))
            {
                if (r == null || r.bounds.size.sqrMagnitude <= 0f) continue;
                if (!any) { bounds = r.bounds; any = true; }
                else bounds.Encapsulate(r.bounds);
            }
            return any;
        }

        public static GameObject FindInstance(string prefabPath)
        {
            if (string.IsNullOrEmpty(prefabPath)) return null;
            PrefabStage stage = PrefabStageUtility.GetCurrentPrefabStage();
            if (stage != null)
            {
                GameObject contents = stage.prefabContentsRoot;
                return contents != null ? FindInstanceBelow(contents, prefabPath) : null;
            }
            // edit mode lists unloaded scenes too, with isLoaded == false
            int count = SceneManager.sceneCount;
            for (int i = 0; i < count; i++)
            {
                Scene scene = SceneManager.GetSceneAt(i);
                if (!scene.IsValid() || !scene.isLoaded) continue;
                GameObject[] roots = scene.GetRootGameObjects();
                for (int k = 0; k < roots.Length; k++)
                {
                    GameObject found = FindInstanceBelow(roots[k], prefabPath);
                    if (found != null) return found;
                }
            }
            return null;
        }

        static GameObject FindInstanceBelow(GameObject root, string prefabPath)
        {
            Transform[] all = root.GetComponentsInChildren<Transform>(true);
            for (int i = 0; i < all.Length; i++)
            {
                GameObject go = all[i].gameObject;
                if (!PrefabUtility.IsAnyPrefabInstanceRoot(go) || PrefabUtility.IsPrefabAssetMissing(go)) continue;
                if (IsInstanceOf(go, prefabPath)) return go;
            }
            return null;
        }

        static bool IsInstanceOf(GameObject instanceRoot, string prefabPath)
        {
            GameObject source = PrefabUtility.GetCorrespondingObjectFromSource(instanceRoot);
            for (int depth = 0; source != null && depth < 32; depth++)
            {
                if (string.Equals(AssetDatabase.GetAssetPath(source), prefabPath, StringComparison.OrdinalIgnoreCase)) return true;
                source = PrefabUtility.GetCorrespondingObjectFromSource(source);
            }
            return false;
        }

        public static void Reveal(GameObject instance, bool select, bool frame, bool ping)
        {
            if (instance == null) return;
            Focus(instance, select, frame);
            if (ping) EditorGUIUtility.PingObject(instance);
        }

        static void Focus(GameObject instance, bool select, bool frame)
        {
            if (!select && !frame) return;
            Selection.activeGameObject = instance;
            SceneView view = SceneView.lastActiveSceneView;
            if (frame && view != null) view.FrameSelected();
        }

        public static void ShowAsset(Object asset, bool select, bool ping)
        {
            if (asset == null) return;
            if (select) Selection.activeObject = asset;
            if (ping) EditorGUIUtility.PingObject(asset);
        }
    }
}
