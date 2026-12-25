using System;
using UnityEditor;
using UnityEditor.PackageManager;
using UnityEditor.PackageManager.Requests;
using UnityEngine;
using UnityEngine.Rendering;
using PackageInfo = UnityEditor.PackageManager.PackageInfo;

namespace Modelwright.Bridge
{
    internal enum ColliderMode { None = 0, Box = 1, Mesh = 2, Convex = 3, Capsule = 4 }
    internal enum PlacementMode { SceneViewPivot = 0, AtSelection = 1, WorldOrigin = 2 }
    internal enum RenderPipelineKind { BuiltIn = 0, URP = 1, HDRP = 2, Custom = 3 }

    [FilePath("ProjectSettings/ModelwrightBridgeSettings.asset", FilePathAttribute.Location.ProjectFolder)]
    internal sealed class BridgeSettings : ScriptableSingleton<BridgeSettings>
    {
        public string importRoot = "Assets/Modelwright";
        public bool autoConnect = true;
        public bool placeInScene = true;
        public PlacementMode placement = PlacementMode.SceneViewPivot;
        public bool selectAfterImport = true;
        public bool frameAfterImport = true;
        public ColliderMode defaultCollider = ColliderMode.None;
        public bool markStatic = false;
        public bool createLodGroup = true;
        public float[] lodScreenHeights = { 0.6f, 0.3f, 0.12f, 0.04f };
        public float lodCullHeight = 0.01f;
        public bool importDuringPlayMode = false;
        public float hdrpEmissiveNits = 1000f;
        /// <summary>0 = the app decides. Sent with the registration, import workers cannot read it.</summary>
        public int maxTextureSize = 0;

        public void SaveSettings()
        {
            Save(true); // true = YAML text
        }

        const string k_PortPref = "Modelwright.Bridge.PortOverride";
        const string k_VerbosePref = "Modelwright.Bridge.Verbose";

        public static int PortOverride
        {
            get { return EditorPrefs.GetInt(k_PortPref, 0); }
            set { EditorPrefs.SetInt(k_PortPref, value); }
        }

        public static bool Verbose
        {
            get { return EditorPrefs.GetBool(k_VerbosePref, false); }
            set { EditorPrefs.SetBool(k_VerbosePref, value); }
        }

        [SettingsProvider]
        static SettingsProvider CreateProvider()
        {
            var provider = new SettingsProvider("Project/Modelwright Bridge", SettingsScope.Project);
            provider.label = "Modelwright Bridge";
            provider.guiHandler = _ => DrawSettingsGUI();
            return provider;
        }

        static readonly string[] s_LanguageValues = { "auto", "zh", "en", "ja" };
        static readonly int[] s_TextureSizes = { 0, 512, 1024, 2048, 4096, 8192 };

        public static void DrawSettingsGUI()
        {
            BridgeSettings s = instance;
            EditorGUI.BeginChangeCheck();
            string root = EditorGUILayout.DelayedTextField(L.T("导入文件夹", "Import folder", "インポート先フォルダー"), s.importRoot);
            bool autoConnect = EditorGUILayout.Toggle(L.T("自动连接模匠", "Connect automatically", "Modelwright に自動接続"), s.autoConnect);
            bool place = EditorGUILayout.Toggle(L.T("导入后放入场景", "Place in scene after import", "インポート後にシーンに配置"), s.placeInScene);
            var placement = (PlacementMode)EditorGUILayout.Popup(L.T("放置位置", "Placement", "配置場所"), (int)s.placement, new[]
            {
                L.T("场景视图中心", "Scene view pivot", "シーンビューの中心"), L.T("当前选中物体处", "At selection", "選択中のオブジェクトの位置"), L.T("世界原点", "World origin", "ワールド原点")
            });
            bool select = EditorGUILayout.Toggle(L.T("导入后选中", "Select after import", "インポート後に選択"), s.selectAfterImport);
            bool frame = EditorGUILayout.Toggle(L.T("导入后聚焦", "Frame after import", "インポート後にフォーカス"), s.frameAfterImport);
            var collider = (ColliderMode)EditorGUILayout.Popup(L.T("默认碰撞体", "Default collider", "既定のコライダー"), (int)s.defaultCollider, new[]
            {
                L.T("无", "None", "なし"), L.T("盒体", "Box", "ボックス"), L.T("网格", "Mesh", "メッシュ"), L.T("凸包", "Convex hull", "凸包"), L.T("胶囊体", "Capsule", "カプセル")
            });
            bool markStatic = EditorGUILayout.Toggle(L.T("标记为静态", "Mark static", "Static に設定"), s.markStatic);
            bool lod = EditorGUILayout.Toggle(L.T("生成 LODGroup", "Create LODGroup", "LODGroup を作成"), s.createLodGroup);
            float cull = EditorGUILayout.FloatField(L.T("默认 LOD 剔除高度 (0–0.5)", "Default LOD cull height (0–0.5)", "既定の LOD カリング高さ (0–0.5)"), s.lodCullHeight);
            bool playMode = EditorGUILayout.Toggle(L.T("播放模式下也导入", "Import during Play Mode", "Play モード中もインポート"), s.importDuringPlayMode);
            float nits = EditorGUILayout.FloatField(L.T("HDRP 自发光强度 (nits)", "HDRP emissive intensity (nits)", "HDRP エミッシブの強度 (nits)"), s.hdrpEmissiveNits);
            int texSize = EditorGUILayout.IntPopup(L.T("贴图最大尺寸", "Max texture size", "テクスチャの最大サイズ"), s.maxTextureSize, new[]
            {
                L.T("由模匠决定", "Set by Modelwright", "Modelwright の設定に従う"), "512", "1024", "2048", "4096", "8192"
            }, s_TextureSizes);
            if (EditorGUI.EndChangeCheck())
            {
                root = (root ?? string.Empty).Replace('\\', '/').Trim().TrimEnd('/');
                if (root != "Assets" && !root.StartsWith("Assets/", StringComparison.Ordinal)) root = "Assets/Modelwright";
                if (Array.IndexOf(s_TextureSizes, texSize) < 0) texSize = 0;
                bool reregister = s.importRoot != root || s.maxTextureSize != texSize;
                s.importRoot = root;
                s.maxTextureSize = texSize;
                s.autoConnect = autoConnect;
                s.placeInScene = place;
                s.placement = placement;
                s.selectAfterImport = select;
                s.frameAfterImport = frame;
                s.defaultCollider = collider;
                s.markStatic = markStatic;
                s.createLodGroup = lod;
                s.lodCullHeight = Mathf.Clamp(cull, 0f, 0.5f);
                s.importDuringPlayMode = playMode;
                s.hdrpEmissiveNits = Mathf.Max(0f, nits);
                s.SaveSettings();
                if (reregister) BridgeClient.Reregister();
            }

            EditorGUILayout.Space();
            GUILayout.Label(L.T("本机设置", "This computer only", "この PC のみの設定"), EditorStyles.miniLabel);
            int lang = Array.IndexOf(s_LanguageValues, L.LanguagePref);
            if (lang < 0) lang = 0;
            int newLang = EditorGUILayout.Popup(L.T("界面语言", "Language", "表示言語"), lang, new[] { L.T("跟随系统", "Follow system", "システムに合わせる"), "简体中文", "English", "日本語" });
            if (newLang != lang) L.SetLanguage(s_LanguageValues[newLang]);
            int port = EditorGUILayout.IntField(L.T("指定端口 (0 = 自动)", "Port override (0 = auto)", "ポートを指定 (0 = 自動)"), PortOverride);
            if (port != PortOverride) PortOverride = Mathf.Clamp(port, 0, 65535);
            bool verbose = EditorGUILayout.Toggle(L.T("详细日志（输出到 Console）", "Verbose log (to Console)", "詳細ログ（Console に出力）"), Verbose);
            if (verbose != Verbose) Verbose = verbose;
        }
    }

    internal static class RenderPipelineDetector
    {
        public static RenderPipelineKind Current
        {
            get
            {
                RenderPipelineAsset rp = GraphicsSettings.currentRenderPipeline; // includes the override of the active Quality level
                if (rp == null) return RenderPipelineKind.BuiltIn;
                string n = rp.GetType().FullName ?? string.Empty;
                if (n.Contains("Universal")) return RenderPipelineKind.URP;
                if (n.Contains("HighDefinition") || n.Contains("HDRenderPipeline")) return RenderPipelineKind.HDRP;
                return RenderPipelineKind.Custom;
            }
        }

        public static string CurrentId
        {
            get
            {
                switch (Current)
                {
                    case RenderPipelineKind.URP: return "urp";
                    case RenderPipelineKind.HDRP: return "hdrp";
                    case RenderPipelineKind.Custom: return "custom";
                    default: return "builtin";
                }
            }
        }
    }

    internal static class GltfSupport
    {
        public const string GltfastId = "com.unity.cloud.gltfast";
        public const string GltfastLegacyId = "com.atteneder.gltfast";
        public const string UnityGltfId = "org.khronos.unitygltf";

        static AddRequest s_Add;
        static Action<bool, string> s_Done;

        // read once per domain, package changes reload it
        static bool s_Cached;
        static string s_CachedId = "none";
        static string s_CachedVersion = string.Empty;

        public static bool TryGetImporter(out string id, out string version)
        {
            if (!s_Cached)
            {
                s_CachedId = "none";
                s_CachedVersion = string.Empty;
                try
                {
                    PackageInfo[] all = PackageInfo.GetAllRegisteredPackages();
                    for (int i = 0; i < all.Length; i++)
                    {
                        string n = all[i].name;
                        if (n == GltfastId || n == GltfastLegacyId)
                        {
                            s_CachedId = "gltfast";
                            s_CachedVersion = all[i].version;
                            break;
                        }
                        if (n == UnityGltfId && s_CachedId == "none")
                        {
                            s_CachedId = "unitygltf";
                            s_CachedVersion = all[i].version;
                        }
                    }
                }
                catch (Exception)
                {
                    // package database not ready
                }
                s_Cached = true;
            }
            id = s_CachedId;
            version = s_CachedVersion;
            return s_CachedId != "none";
        }

        /// <summary>
        /// glTFast versions on packages.unity.com and packages.unity.cn, as of 2026-10:
        ///   6.20.0: Unity 6000.0
        ///   6.18.0: Unity 2022.3.67f2 (Enterprise patch level)
        ///   6.14.1: Unity 2021.3.46f1, covers public 2022.3.x, China f1c1 builds and Tuanjie 1.x (2022.3.NtM)
        /// </summary>
        public static string RecommendedGltfastVersion(string unityVersion)
        {
            int major, minor, patch;
            char type;
            ParseUnityVersion(unityVersion, out major, out minor, out patch, out type);
            if (major >= 6000) return "6.20.0";
            if (major == 2022 && minor == 3 && type == 'f' && patch >= 67) return "6.18.0";
            return "6.14.1";
        }

        public static void ParseUnityVersion(string v, out int major, out int minor, out int patch, out char type)
        {
            major = 0; minor = 0; patch = 0; type = 'f';
            if (string.IsNullOrEmpty(v)) return;
            string[] parts = v.Split('.');
            if (parts.Length > 0) int.TryParse(parts[0], out major);
            if (parts.Length > 1) int.TryParse(parts[1], out minor);
            if (parts.Length > 2)
            {
                string p = parts[2];
                int i = 0;
                while (i < p.Length && char.IsDigit(p[i])) i++;
                int.TryParse(p.Substring(0, i), out patch);
                if (i < p.Length) type = p[i]; // a, b, f, p, x, or t = Tuanjie
            }
        }

        public static bool IsTuanjie
        {
            get
            {
#if TUANJIE_1 || TUANJIE_1_1_OR_NEWER || TUANJIE_2
                return true;
#else
                int major, minor, patch;
                char type;
                ParseUnityVersion(Application.unityVersion, out major, out minor, out patch, out type);
                return type == 't';
#endif
            }
        }

        public static bool InstallInProgress
        {
            get { return s_Add != null; }
        }

        public static bool IsAllowedPackageId(string packageId)
        {
            if (string.IsNullOrEmpty(packageId)) return false;
            if (packageId == GltfastId) return true;
            if (!packageId.StartsWith(GltfastId + "@", StringComparison.Ordinal)) return false;
            string version = packageId.Substring(GltfastId.Length + 1);
            if (version.Length == 0 || version.Length > 32) return false;
            for (int i = 0; i < version.Length; i++)
            {
                char c = version[i];
                if (!(char.IsLetterOrDigit(c) || c == '.' || c == '-')) return false;
            }
            return true;
        }

        /// <summary>A successful install reloads the domain. When that happens first, `done` does not fire.</summary>
        public static void Install(string packageId, Action<bool, string> done)
        {
            if (string.IsNullOrEmpty(packageId))
                packageId = GltfastId + "@" + RecommendedGltfastVersion(Application.unityVersion);
            if (!IsAllowedPackageId(packageId))
            {
                if (done != null) done(false, L.T("不支持安装此软件包：", "This package is not supported: ", "このパッケージのインストールには対応していません：") + packageId);
                return;
            }
            if (s_Add != null)
            {
                s_Done += done;
                return;
            }
            s_Done = done;
            try
            {
                s_Add = Client.Add(packageId);
            }
            catch (Exception e)
            {
                s_Add = null;
                s_Done = null;
                if (done != null) done(false, e.Message);
                return;
            }
            EditorApplication.update += PollInstall;
        }

        static void PollInstall()
        {
            if (s_Add == null) { EditorApplication.update -= PollInstall; return; }
            if (!s_Add.IsCompleted) return;
            EditorApplication.update -= PollInstall;
            bool ok = s_Add.Status == StatusCode.Success;
            string message = ok ? s_Add.Result.packageId : (s_Add.Error != null ? s_Add.Error.message : L.T("未知错误", "unknown error", "不明なエラー"));
            s_Add = null;
            Action<bool, string> cb = s_Done;
            s_Done = null;
            if (cb != null) cb(ok, message);
        }
    }
}
