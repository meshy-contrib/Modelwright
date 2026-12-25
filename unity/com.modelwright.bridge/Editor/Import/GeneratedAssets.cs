// Tracks which files of a delivery folder the plugin wrote. Every generated asset has a record in its .meta:
//     modelwright-owned:<assetId>:<fingerprint>[;slot=<material slot, escaped>][;tex=<shader property>:<guid>,...]
// A changed or foreign file stays, the new asset then goes to the first free name_2, name_3, ...
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace Modelwright.Bridge
{
    internal static class GeneratedAssets
    {
        public const string Marker = "modelwright-owned:";
        public const int MaxAlternatives = 32;

        internal enum Kind { Clip, Controller, Material }

        /// <summary>Unrecorded: no record in the .meta. Changed: edited since. Foreign: another asset's.</summary>
        internal enum Claim { Absent, Ours, Unrecorded, Changed, Foreign }

        struct Pending { public string path; public Kind kind; public string slot; }

        static readonly List<Pending> s_Written = new List<Pending>();
        static readonly List<AckNote> s_Notes = new List<AckNote>();
        static string s_AssetId = string.Empty;

        public const string LegacyMaterialKept = "legacy_material_kept";
        public const string LegacyControllerKept = "legacy_controller_kept";

        public static void Begin(string assetId)
        {
            s_Written.Clear();
            s_Notes.Clear();
            s_AssetId = assetId ?? string.Empty;
        }

        public static void Wrote(string path, Kind kind, string slot = null)
        {
            for (int i = 0; i < s_Written.Count; i++) if (string.Equals(s_Written[i].path, path, StringComparison.OrdinalIgnoreCase)) return;
            s_Written.Add(new Pending { path = path, kind = kind, slot = slot });
        }

        public static void KeptLegacy(Kind kind, string path, List<string> warnings)
        {
            bool controller = kind == Kind.Controller;
            string text = controller
                ? L.T("动画控制器「" + path + "」可能在 Unity 中修改过，本次的动作片段未加入。如需使用新控制器，请删除该文件后重新发送，或在模匠中选择「作为新副本发送」。",
                    "The animator controller \"" + path + "\" may have been changed in Unity, so the new clips were not added to it. To use the new controller, delete the file and send again, or choose \"Send as a new copy\" in Modelwright.", "アニメーターコントローラー「" + path + "」は Unity で変更されている可能性があるため、今回のアニメーションクリップを追加していません。新しいコントローラーを使うには、このファイルを削除して再送信するか、Modelwright で「新しいコピーとして送信」を選んでください。")
                : L.T("材质「" + path + "」可能在 Unity 中修改过，本次未更新。如需使用新材质，请删除该文件后重新发送，或在模匠中选择「作为新副本发送」。",
                    "The material \"" + path + "\" may have been changed in Unity, so it was not updated. To use the new material, delete the file and send again, or choose \"Send as a new copy\" in Modelwright.", "マテリアル「" + path + "」は Unity で変更されている可能性があるため、今回は更新していません。新しいマテリアルを使うには、このファイルを削除して再送信するか、Modelwright で「新しいコピーとして送信」を選んでください。");
            if (!warnings.Contains(text)) warnings.Add(text);
            string code = controller ? LegacyControllerKept : LegacyMaterialKept;
            for (int i = 0; i < s_Notes.Count; i++) if (s_Notes[i].code == code && s_Notes[i].paths.Length == 1 && string.Equals(s_Notes[i].paths[0], path, StringComparison.OrdinalIgnoreCase)) return;
            s_Notes.Add(new AckNote { code = code, paths = new[] { path }, text = text });
        }

        public static AckNote[] TakeNotes()
        {
            AckNote[] notes = s_Notes.ToArray();
            s_Notes.Clear();
            return notes;
        }

        public static bool WritesThisRun(string path)
        {
            for (int i = 0; i < s_Written.Count; i++) if (string.Equals(s_Written[i].path, path, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        public static void RecordAll()
        {
            foreach (Pending p in s_Written)
            {
                try { Record(p.path, s_AssetId, p.kind, p.slot); }
                catch (Exception e) { Debug.LogException(e); }
            }
            s_Written.Clear();
        }

        public static Claim Inspect(string path, string assetId, Kind kind)
        {
            string slot;
            return Inspect(path, assetId, kind, out slot);
        }

        public static Claim Inspect(string path, string assetId, Kind kind, out string slot)
        {
            slot = null;
            if (string.IsNullOrEmpty(path)) return Claim.Foreign;
            Object main = AssetDatabase.LoadMainAssetAtPath(path);
            if (main == null) return File.Exists(path) || Directory.Exists(path) ? Claim.Foreign : Claim.Absent;
            AssetImporter importer = AssetImporter.GetAtPath(path);
            string data = importer != null ? importer.userData : null;
            string owner, fingerprint, recordedSlot, textures;
            if (!TryParse(data, out owner, out fingerprint, out recordedSlot, out textures)) return Claim.Unrecorded;
            if (!string.Equals(owner, assetId, StringComparison.Ordinal)) return Claim.Foreign;
            slot = recordedSlot;
            if (AnyDirty(path)) return Claim.Changed;
            return string.Equals(fingerprint, Fingerprint(path, kind, textures), StringComparison.Ordinal) ? Claim.Ours : Claim.Changed;
        }

        public static bool RecordedFor(string path, string assetId)
        {
            if (string.IsNullOrEmpty(path)) return false;
            if (WritesThisRun(path)) return true;
            AssetImporter importer = AssetImporter.GetAtPath(path);
            string owner;
            return importer != null && TryParse(importer.userData, out owner, out _, out _, out _) && string.Equals(owner, assetId, StringComparison.Ordinal);
        }

        static bool TryParse(string data, out string assetId, out string fingerprint, out string slot, out string textures)
        {
            assetId = fingerprint = slot = textures = null;
            if (string.IsNullOrEmpty(data) || !data.StartsWith(Marker, StringComparison.Ordinal)) return false;
            string rest = data.Substring(Marker.Length);
            int semi = rest.IndexOf(';');
            if (semi >= 0)
            {
                foreach (string field in rest.Substring(semi + 1).Split(';'))
                {
                    if (field.StartsWith("slot=", StringComparison.Ordinal)) slot = Uri.UnescapeDataString(field.Substring(5));
                    else if (field.StartsWith("tex=", StringComparison.Ordinal)) textures = field.Substring(4);
                }
                rest = rest.Substring(0, semi);
            }
            int colon = rest.LastIndexOf(':');
            assetId = colon > 0 ? rest.Substring(0, colon) : string.Empty;
            fingerprint = colon > 0 ? rest.Substring(colon + 1) : string.Empty;
            return true;
        }

        static void Record(string path, string assetId, Kind kind, string slot)
        {
            if (string.IsNullOrEmpty(assetId) || AssetDatabase.LoadMainAssetAtPath(path) == null) return;
            AssetImporter importer = AssetImporter.GetAtPath(path);
            if (importer == null) return;
            string marker = Marker + assetId + ":" + Fingerprint(path, kind) + (string.IsNullOrEmpty(slot) ? "" : ";slot=" + Uri.EscapeDataString(slot));
            string textures = kind == Kind.Material ? TexturesOf(AssetDatabase.LoadAssetAtPath<Material>(path)) : "";
            if (textures.Length > 0) marker += ";tex=" + textures;
            if (importer.userData == marker) return;
            importer.userData = marker;
            importer.SaveAndReimport();
        }

        static bool AnyDirty(string path)
        {
            Object[] all = AssetDatabase.LoadAllAssetsAtPath(path);
            if (all == null) return false;
            for (int i = 0; i < all.Length; i++) if (all[i] != null && EditorUtility.IsDirty(all[i])) return true;
            return false;
        }

        /// <summary>Clips: file bytes. Controllers: the file without node positions. Materials: shader, render queue and
        /// properties, Unity rewrites material files without any edit. An empty slot counts as the recorded texture when
        /// that one was deleted.</summary>
        static string Fingerprint(string path, Kind kind, string recordedTextures = null)
        {
            try
            {
                if (kind == Kind.Material) return Fingerprint(AssetDatabase.LoadAssetAtPath<Material>(path), Deleted(recordedTextures));
                if (!File.Exists(path)) return string.Empty;
                byte[] bytes = File.ReadAllBytes(path);
                if (kind == Kind.Controller && IsText(bytes))
                {
                    var kept = new StringBuilder(bytes.Length);
                    foreach (string line in Encoding.UTF8.GetString(bytes).Split('\n'))
                    {
                        string t = line.TrimStart();
                        if (t.StartsWith("m_Position:", StringComparison.Ordinal) || t.StartsWith("m_AnyStatePosition:", StringComparison.Ordinal)
                            || t.StartsWith("m_EntryPosition:", StringComparison.Ordinal) || t.StartsWith("m_ExitPosition:", StringComparison.Ordinal)
                            || t.StartsWith("m_ParentStateMachinePosition:", StringComparison.Ordinal)) continue;
                        kept.Append(line.TrimEnd('\r')).Append('\n');
                    }
                    return Hash(Encoding.UTF8.GetBytes(kept.ToString()));
                }
                return Hash(bytes);
            }
            catch (Exception e)
            {
                Debug.LogWarning(BridgeConstants.LogPrefix + L.T("无法读取「" + path + "」：", "Could not read \"" + path + "\": ", "「" + path + "」を読み込めませんでした：") + e.Message);
                return string.Empty;
            }
        }

        public static string Fingerprint(Material material, Dictionary<string, string> deleted = null)
        {
            return material != null ? Hash(Encoding.UTF8.GetBytes(Describe(material, deleted))) : string.Empty;
        }

        static string GuidOf(Texture texture)
        {
            return texture != null ? AssetDatabase.AssetPathToGUID(AssetDatabase.GetAssetPath(texture)) : "";
        }

        static string TexturesOf(Material m)
        {
            var parts = new List<string>();
            int count = m.shader != null ? m.shader.GetPropertyCount() : 0;
            for (int i = 0; i < count; i++)
            {
                if (m.shader.GetPropertyType(i) != ShaderPropertyType.Texture) continue;
                string name = m.shader.GetPropertyName(i);
                string guid = GuidOf(m.GetTexture(name));
                if (!string.IsNullOrEmpty(guid)) parts.Add(name + ":" + guid);
            }
            return string.Join(",", parts.ToArray());
        }

        /// <summary>GUID by shader property, only of recorded textures without a file.</summary>
        static Dictionary<string, string> Deleted(string recordedTextures)
        {
            var deleted = new Dictionary<string, string>(StringComparer.Ordinal);
            if (string.IsNullOrEmpty(recordedTextures)) return deleted;
            foreach (string entry in recordedTextures.Split(','))
            {
                int colon = entry.IndexOf(':');
                if (colon < 0) continue;
                string guid = entry.Substring(colon + 1);
                // the path of a deleted asset can still be returned
                if (!File.Exists(AssetDatabase.GUIDToAssetPath(guid))) deleted[entry.Substring(0, colon)] = guid;
            }
            return deleted;
        }

        static bool IsText(byte[] bytes)
        {
            return bytes.Length >= 5 && bytes[0] == (byte)'%' && bytes[1] == (byte)'Y' && bytes[2] == (byte)'A' && bytes[3] == (byte)'M' && bytes[4] == (byte)'L';
        }

        static string Describe(Material m, Dictionary<string, string> deleted)
        {
            var sb = new StringBuilder();
            Shader shader = m.shader;
            sb.Append(shader != null ? shader.name : "-").Append('|').Append(m.renderQueue).Append('\n');
            if (shader == null) return sb.ToString();
            int count = shader.GetPropertyCount();
            for (int i = 0; i < count; i++)
            {
                string name = shader.GetPropertyName(i);
                sb.Append(name).Append('=');
                switch (shader.GetPropertyType(i))
                {
                    case ShaderPropertyType.Color: { Color c = m.GetColor(name); sb.Append(Floats(c.r, c.g, c.b, c.a)); break; }
                    case ShaderPropertyType.Vector: { Vector4 v = m.GetVector(name); sb.Append(Floats(v.x, v.y, v.z, v.w)); break; }
                    case ShaderPropertyType.Texture:
                    {
                        string guid = GuidOf(m.GetTexture(name));
                        string was;
                        if (guid.Length == 0 && deleted != null && deleted.TryGetValue(name, out was)) guid = was;
                        Vector2 scale = m.GetTextureScale(name), offset = m.GetTextureOffset(name);
                        sb.Append(guid).Append('@').Append(Floats(scale.x, scale.y, offset.x, offset.y));
                        break;
                    }
                    case ShaderPropertyType.Int: sb.Append(m.GetInteger(name)); break;
                    default: sb.Append(Floats(m.GetFloat(name))); break;
                }
                sb.Append('\n');
            }
            return sb.ToString();
        }

        /// <summary>Six significant digits survive writing and reading the file.</summary>
        static string Floats(params float[] values)
        {
            var sb = new StringBuilder();
            for (int i = 0; i < values.Length; i++)
            {
                if (i > 0) sb.Append(',');
                float v = values[i];
                sb.Append(float.IsNaN(v) ? "nan" : (Math.Abs(v) < 1e-6f ? "0" : v.ToString("G6", System.Globalization.CultureInfo.InvariantCulture)));
            }
            return sb.ToString();
        }

        static string Hash(byte[] bytes)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] digest = sha.ComputeHash(bytes);
                var sb = new StringBuilder(digest.Length * 2);
                for (int i = 0; i < digest.Length; i++) sb.Append(digest[i].ToString("x2", System.Globalization.CultureInfo.InvariantCulture));
                return sb.ToString();
            }
        }

        public static string[] FileCandidates(string dir, string name, string extension)
        {
            var list = new string[MaxAlternatives + 1];
            list[0] = dir + "/" + name + extension;
            for (int n = 2; n <= MaxAlternatives + 1; n++) list[n - 1] = dir + "/" + name + "_" + n.ToString(System.Globalization.CultureInfo.InvariantCulture) + extension;
            return list;
        }

        /// <summary>First candidate that is ours, else the first free one, null when all are taken.</summary>
        public static string Place(string[] candidates, string assetId, Kind kind, out string kept)
        {
            kept = null;
            var claims = new Claim[candidates.Length];
            for (int i = 0; i < candidates.Length; i++)
            {
                claims[i] = Inspect(candidates[i], assetId, kind);
                if (claims[i] == Claim.Ours) return candidates[i];
            }
            for (int i = 0; i < candidates.Length; i++)
            {
                if (claims[i] != Claim.Absent) continue;
                if (i > 0) kept = candidates[0];
                return candidates[i];
            }
            return null;
        }

        public static string KeptWarning(string kept, string written)
        {
            return L.T("「" + kept + "」已被修改或不是模匠生成的文件，新文件已写入「" + written + "」。",
                "\"" + kept + "\" was changed or was not written by Modelwright. The new file is \"" + written + "\".", "「" + kept + "」は変更されているか、Modelwright が作成したファイルではないため、新しいファイルを「" + written + "」に書き込みました。");
        }

        public static string NoRoomWarning(string first)
        {
            return L.T("「" + first + "」及其备用名称均已被其他文件占用，未生成该文件。请清理该文件夹后重新发送。", "Other files already use the name \"" + first + "\" and its alternatives, so it was not generated. Clean up the folder and send again.", "「" + first + "」とその代わりの名前がすべて別のファイルに使われているため、作成していません。フォルダーを整理してから再送信してください。");
        }
    }
}
