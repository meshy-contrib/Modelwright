// Unity 2022.3 and Tuanjie 1.x compile C# 9: no file-scoped namespaces, no global usings.
using System;
using System.IO;
using System.Runtime.InteropServices;
using UnityEngine;

namespace Modelwright.Bridge
{
    internal static class BridgeConstants
    {
        public const string PluginVersion = "0.1.39"; // keep in sync with package.json
        public const int ProtocolVersion = 1;
        public const string DiscoveryFileName = "bridge.json";
        public const string SidecarSuffix = ".modelwright.json";
        public const string UserDataMarker = "modelwright:";        // importer userData: modelwright:<assetId>:<revision>
        public const string BuiltMarker = "modelwright-built:";     // prefab importer userData: the pipeline already ran
        public const string LogPrefix = "[Modelwright] ";
        // ack error when the sidecar at that path belongs to a later delivery
        public const string SupersededAck = "superseded";
    }

    /// <summary>
    /// Editor static constructors also run in asset-import workers ("-name AssetImportWorkerN"), -batchmode editors
    /// and Multiplayer Play Mode clones (a project copy under Library/VP). The bridge stays off in all of them.
    /// </summary>
    internal static class BridgeProcess
    {
        public static readonly bool IsSecondaryEditor =
            UnityEditor.AssetDatabase.IsAssetImportWorkerProcess()
            || Application.isBatchMode
            || Application.dataPath.Replace('\\', '/').Contains("/Library/VP/");
    }

    // JsonUtility needs public fields and knows no dictionaries, nullables or top-level arrays
#pragma warning disable 0649

    [Serializable]
    internal class DiscoveryFile
    {
        public int protocol;
        public string base_url;
        public int port;
        public string token;
        public int pid;
        public string app_version;
        public string started_at;
    }

    [Serializable]
    internal class RegisterRequest
    {
        public string sessionId;
        public string projectPath;
        public string projectName;
        public string unityVersion;
        public bool isTuanjie;
        public string renderPipeline;   // "builtin" | "urp" | "hdrp" | "custom"
        public string colorSpace;       // "Linear" | "Gamma"
        public string buildTarget;
        public string pluginVersion;
        public int protocol;
        public int pid;
        public string gltfImporter;     // "gltfast" | "unitygltf" | "none"
        public string gltfImporterVersion;
        public string importRoot;
        public string state;            // "ready" | "compiling" | "playing" | "importing"
        public int maxTextureSize;      // pixels, 0 = not set
    }

    [Serializable]
    internal class RegisterResponse
    {
        public string editorId;
        public int pollTimeoutSec;
        public string appVersion;
        public string minPluginVersion;
        public string latestPluginVersion;
    }

    [Serializable]
    internal class BridgeCommand
    {
        public string id;
        public string type;             // "import" | "ping" | "refresh" | "installGltf" | "select"
        public string deliveryId;
        public string manifestPath;     // project-relative, e.g. Assets/Modelwright/Chair_ab12cd/Chair.modelwright.json
        public bool placeInScene;
        public bool select;
        public bool ping;
        public bool frame;
        public string packageId;        // for installGltf, e.g. com.unity.cloud.gltfast@6.14.1
    }

    [Serializable]
    internal class PollResponse
    {
        public BridgeCommand[] commands;
    }

    [Serializable]
    internal class AckInspection
    {
        public int version;                 // 1 = measured, 0 = not
        public float[] rootPosition;        // local, metres
        public float[] rootRotation;
        public float[] rootScale;
        public int materialSlots;
        public int emptySlots;
        public string[] brokenMaterials;
        public int lodLevels;               // 0 = no LODGroup
        public string[] colliders;          // one entry per collider: "box" | "sphere" | "capsule" | "mesh" | "convex" | "other"
        public bool staticFlags;
        public string avatar;               // "none" | "invalid" | "generic" | "humanoid"
        public bool animatorController;
        public int animationClips;
        public int clothVertices;
        public float skinStretch;           // rest-pose size over bound size: 1 = sound, > 1.3 = torn, 0 = not skinned
        public int faceVertices;
    }

    [Serializable]
    internal class AckRequest
    {
        public string commandId;
        public string deliveryId;
        public string status;           // "imported" | "failed" | "deferred" | "needs_gltf_importer" | "ok"
        public string error;            // for "deferred": "compiling" | "playing" | "importing"
        public string prefabPath;
        public string modelPath;
        public string[] warnings;
        public int durationMs;
        public int triangles;
        public int vertices;
        public int materials;
        public bool placed;
        public bool playground;
        public bool updatedInScene;
        public float[] boundsSize;      // metres, empty when not measured
        public AckInspection inspection;
        public AckNote[] notes;
    }

    [Serializable]
    internal class AckNote
    {
        public string code;             // "legacy_material_kept" | "legacy_controller_kept"
        public string[] paths;
        public string text;
    }

    [Serializable]
    internal class StateRequest
    {
        public string state;
        public string activeScene;
        public string gltfImporter;
        public string gltfImporterVersion;
        public string renderPipeline;
    }

    [Serializable]
    internal class LibraryItem
    {
        public string id;
        public string name;
        public string kind;             // "static" | "rigged" | "animated"
        public string thumbnailPath;
        public string createdAt;
        public int triangles;
        public bool delivered;
    }

    [Serializable]
    internal class LibraryPage
    {
        public LibraryItem[] items;
        public int total;
    }

    [Serializable]
    internal class DeliveryRequest
    {
        public string editorId;
        public string assetId;
        public bool placeInScene;
    }

    /// <summary>POST /v1/editors/{id}/bye. Older apps answer 404.</summary>
    [Serializable]
    internal class ByeRequest
    {
        public string reason;
    }

    // Sidecar manifest (<Slug>.modelwright.json). JsonUtility gives 0/false/null for missing fields.

    [Serializable]
    internal class ModelwrightManifest
    {
        public int schema;
        public string assetId;
        public string deliveryId;
        public int revision;            // counts re-deliveries
        public string name;
        public string slug;
        public string kind;             // "static" | "rigged" | "animated"
        public string provider;
        public string prompt;
        public ManifestModel model;
        public ManifestMaterial[] materials;
        public ManifestTexture[] textures;
        public ManifestAnimation[] animations;
        public ManifestImport import;
        public ManifestFile[] files;
    }

    [Serializable]
    internal class ManifestFile
    {
        public string name;
        public string sha256;           // lowercase hex
    }

    [Serializable]
    internal class ManifestModel
    {
        public string file;
        public string format;           // "glb" | "fbx" | "obj"
        public string guid;
        public float[] boundsCenter;    // metres, Unity space
        public float[] boundsSize;
        public int triangles;
        public int vertices;
    }

    [Serializable]
    internal class ManifestMaterial
    {
        public string name;
        public string sourceName;       // name inside the model file
        public string baseColor;        // file name, "" when absent
        public string normal;
        public string mask;             // R=metallic G=occlusion B=255 A=smoothness (linear)
        public string emission;
        public float[] baseColorFactor; // RGBA linear
        public float metallicFactor;    // used when mask == ""
        public float roughnessFactor;   // used when mask == ""
        public float[] emissiveFactor;  // RGB linear
        public float normalScale;
        public float occlusionStrength;
        public bool maskHasOcclusion;
        public string alphaMode;        // "OPAQUE" | "MASK" | "BLEND"
        public float alphaCutoff;
        public bool doubleSided;
        public bool keepImported;
    }

    [Serializable]
    internal class ManifestTexture
    {
        public string file;
        public string guid;
        public string role;             // "baseColor" | "normal" | "mask" | "emission"
        public bool sRGB;
        public bool hasAlpha;
        public bool flipGreen;          // DirectX normal map
        public int maxSize;             // 0 = 2048
    }

    [Serializable]
    internal class ManifestAnimation
    {
        public string file;             // "Hero@Walk.fbx"
        public string guid;
        public string name;
        public bool loop;
    }

    [Serializable]
    internal class ManifestImport
    {
        public float scale;
        public bool fitToBounds;            // FBX / OBJ: rescale once when the size is off by more than x1.5
        public string meshCompression;      // "off" | "low" | "medium" | "high"
        public bool readWrite;
        public bool generateLightmapUVs;
        public bool importBlendShapes;
        public bool keepQuads;
        public bool bakeAxisConversion;
        public bool generateMeshLods;       // Unity 6.2+ only
        public string animationType;        // "none" | "generic" | "humanoid"
        public string collider;             // "none" | "box" | "mesh" | "convex" | "capsule" | "project"
        public bool lodGroup;
        public float[] lodScreenHeights;    // per LOD level, descending
        public bool staticFlags;
        public bool createPrefab;
        public string face;                 // "auto" | "off" (= ""): face smoothing
        public bool playground;
    }
#pragma warning restore 0649

    internal static class BridgeDiscovery
    {
        /// <summary>For development: discovery file of one app instance, instead of ~/.modelwright/bridge.json.</summary>
        public const string DiscoveryOverrideVariable = "MODELWRIGHT_BRIDGE_DISCOVERY";

        static string FilePath
        {
            get
            {
                string named = Environment.GetEnvironmentVariable(DiscoveryOverrideVariable);
                if (!string.IsNullOrEmpty(named)) return named;
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".modelwright", BridgeConstants.DiscoveryFileName);
            }
        }

        /// <summary>Changes when the discovery file is written or deleted, 0 = no file.</summary>
        public static long Stamp()
        {
            try
            {
                return File.Exists(FilePath) ? File.GetLastWriteTimeUtc(FilePath).Ticks : 0;
            }
            catch (Exception)
            {
                return 0;
            }
        }

        public static bool TryRead(out DiscoveryFile file, out int port)
        {
            file = null;
            port = 0;
            try
            {
                if (!File.Exists(FilePath)) return false;
                var d = JsonUtility.FromJson<DiscoveryFile>(File.ReadAllText(FilePath));
                if (d == null || string.IsNullOrEmpty(d.token)) return false;
                int p = d.port;
                if (!string.IsNullOrEmpty(d.base_url))
                {
                    Uri uri;
                    if (!Uri.TryCreate(d.base_url, UriKind.Absolute, out uri)) return false;
                    if (uri.Scheme != "http" || (uri.Host != "127.0.0.1" && uri.Host != "localhost")) return false;
                    if (p <= 0) p = uri.Port;
                }
                if (p <= 0 || p > 65535 || !IsProcessAlive(d.pid)) return false;
                file = d;
                port = p;
                return true;
            }
            catch (Exception)
            {
                // the app is rewriting the file
                return false;
            }
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr OpenProcess(uint desiredAccess, bool inheritHandle, uint processId);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);

        /// <summary>Mono's Process reports "access denied" and "no such process" alike.</summary>
        static bool IsProcessAlive(int pid)
        {
            if (pid <= 0) return true;
            if (Environment.OSVersion.Platform != PlatformID.Win32NT) return true;
            try
            {
                const uint queryLimitedInformation = 0x1000; // PROCESS_QUERY_LIMITED_INFORMATION, works across integrity levels
                IntPtr handle = OpenProcess(queryLimitedInformation, false, (uint)pid);
                if (handle == IntPtr.Zero)
                    return Marshal.GetLastWin32Error() != 87; // ERROR_INVALID_PARAMETER = no such pid
                try
                {
                    uint code;
                    if (!GetExitCodeProcess(handle, out code)) return true;
                    return code == 259; // STILL_ACTIVE
                }
                finally
                {
                    CloseHandle(handle);
                }
            }
            catch (Exception)
            {
                return true;
            }
        }
    }

    internal static class L
    {
        const string k_LangPref = "Modelwright.Bridge.Language"; // "auto" | "zh" | "en" | "ja"
        static string s_Current;

        static string Current
        {
            get
            {
                if (s_Current == null)
                {
                    string pref = LanguagePref;
                    s_Current = pref == "auto" ? OfSystem(Application.systemLanguage) : pref;
                }
                return s_Current;
            }
        }

        static string OfSystem(SystemLanguage language)
        {
            switch (language)
            {
                case SystemLanguage.ChineseSimplified:
                case SystemLanguage.ChineseTraditional:
                case SystemLanguage.Chinese:
                    return "zh";
                case SystemLanguage.Japanese:
                    return "ja";
                default:
                    return "en";
            }
        }

        public static string LanguagePref
        {
            get { return UnityEditor.EditorPrefs.GetString(k_LangPref, "auto"); }
        }

        public static void SetLanguage(string pref)
        {
            UnityEditor.EditorPrefs.SetString(k_LangPref, pref);
            s_Current = null;
            ShareLanguage();
        }

        /// <summary>The runtime assembly cannot read the preference itself.</summary>
        [UnityEditor.InitializeOnLoadMethod]
        static void ShareLanguage()
        {
            PlaygroundController.Language = Current;
        }

        public static string T(string zh, string en, string ja)
        {
            string current = Current;
            return current == "zh" ? zh : current == "ja" ? ja : en;
        }
    }
}
