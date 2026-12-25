// Loop Time and speed of the clips in a model file. A clip designed in the app states them in the `extras` of its glTF
// animation ({"designed": true, "loop": <bool>}), for other clips the name tells. glTFast imports every clip with Loop
// Time on, Unity's FBX importer with Loop Time off.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Modelwright.Bridge
{
    internal static class ClipIntent
    {
        public const string FileSceneSpeed = "file-scene/1";

        /// <summary>Loop by animation name. Names stated twice with different values are left out.</summary>
        public static Dictionary<string, bool> Stated(string modelPath)
        {
            var stated = new Dictionary<string, bool>(StringComparer.Ordinal);
            var conflicting = new HashSet<string>(StringComparer.Ordinal);
            foreach (object entry in Animations(modelPath))
            {
                if (!(entry is Dictionary<string, object> anim)) continue;
                if (!anim.TryGetValue("name", out object n) || !(n is string name) || name.Length == 0) continue;
                if (!anim.TryGetValue("extras", out object e) || !(e is Dictionary<string, object> extras)) continue;
                if (!extras.TryGetValue("designed", out object d) || !(d is bool designed) || !designed) continue;
                if (!extras.TryGetValue("loop", out object l) || !(l is bool loop)) continue;
                if (stated.TryGetValue(name, out bool before) && before != loop) conflicting.Add(name);
                stated[name] = loop;
            }
            foreach (string name in conflicting) stated.Remove(name);
            return stated;
        }

        /// <summary>Scene units per second by animation name. Names used by two animations are left out.</summary>
        public static Dictionary<string, float> StatedSpeeds(string modelPath)
        {
            var speeds = new Dictionary<string, float>(StringComparer.Ordinal);
            List<object> animations = Animations(modelPath);
            var count = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (object entry in animations)
                if (entry is Dictionary<string, object> a && a.TryGetValue("name", out object n) && n is string name)
                    count[name] = count.TryGetValue(name, out int c) ? c + 1 : 1;
            foreach (object entry in animations)
            {
                if (!(entry is Dictionary<string, object> anim)) continue;
                if (!anim.TryGetValue("name", out object n) || !(n is string name) || name.Length == 0 || count[name] != 1) continue;
                if (!anim.TryGetValue("extras", out object e) || !(e is Dictionary<string, object> extras)) continue;
                if (!extras.TryGetValue("designed", out object d) || !(d is bool designed) || !designed) continue;
                if (!extras.TryGetValue("loop", out object l) || !(l is bool)) continue;
                if (!extras.TryGetValue("speedSpace", out object sp) || !(sp is string space) || space != FileSceneSpeed) continue;
                if (!extras.TryGetValue("speed", out object s) || !(s is double speed)) continue;
                if (double.IsNaN(speed) || double.IsInfinity(speed) || speed <= 0 || speed > 1e6) continue;
                speeds[name] = (float)speed;
            }
            return speeds;
        }

        /// <summary>The `animations` of a GLB or glTF file, empty for other files.</summary>
        static List<object> Animations(string modelPath)
        {
            string ext = Path.GetExtension(modelPath ?? "").ToLowerInvariant();
            if (ext == ".glb" || ext == ".gltf")
            {
                try
                {
                    string json = ext == ".glb" ? GlbJson(File.ReadAllBytes(modelPath)) : File.ReadAllText(modelPath, Encoding.UTF8);
                    if (json != null && new JsonReader(json).Read() is Dictionary<string, object> doc
                        && doc.TryGetValue("animations", out object list) && list is List<object> animations) return animations;
                }
                catch (Exception e)
                {
                    Debug.LogWarning(BridgeConstants.LogPrefix + L.T("无法读取「" + modelPath + "」的动作信息，循环与速度将使用默认值：", "Could not read the clip information of \"" + modelPath + "\". Loop and speed use their defaults: ", "「" + modelPath + "」のモーション情報を読み込めませんでした。ループと速度は既定値になります：") + e.Message);
                }
            }
            return new List<object>();
        }

        /// <summary>One clip per entry of `clips`, all with different names. A clip with another Loop Time than wanted,
        /// or with a taken name, plays a copy in &lt;dir&gt;/Clips/.</summary>
        public static AnimationClip[] Playables(IList<AnimationClip> clips, IList<string> sources, string modelPath, Dictionary<string, bool> stated, string dir, string assetId, List<string> warnings)
        {
            bool fbx = AssetImporter.GetAtPath(modelPath) is ModelImporter;
            var motions = new AnimationClip[clips.Count];
            var loops = new bool[clips.Count];
            var taken = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < clips.Count; i++)
            {
                AnimationClip clip = clips[i];
                bool own = AnimationUtility.GetAnimationClipSettings(clip).loopTime;
                // attached files have the Loop Time of the sidecar, in the model's FBX the user switched it on
                bool wants = sources[i] != modelPath || (fbx && own) ? own
                    : stated.TryGetValue(clip.name, out bool loop) ? loop : ModelwrightMotionBindings.Loops(clip.name, own);
                loops[i] = wants;
                if (wants == own && taken.Add(clip.name)) motions[i] = clip;
            }
            for (int i = 0; i < clips.Count; i++)
                if (motions[i] == null) motions[i] = Copy(clips[i], loops[i], dir, assetId, taken, warnings);
            return motions;
        }

        static AnimationClip Copy(AnimationClip clip, bool loop, string dir, string assetId, HashSet<string> taken, List<string> warnings)
        {
            try
            {
                string file = SafeName(clip.name);
                string unique = file;
                for (int n = 2; taken.Contains(unique); n++) unique = file + " " + n.ToString(CultureInfo.InvariantCulture);
                taken.Add(unique);
                var candidates = new string[GeneratedAssets.MaxAlternatives + 1];
                candidates[0] = dir + "/Clips/" + unique + ".anim";
                for (int n = 2; n <= candidates.Length; n++) candidates[n - 1] = dir + "/Clips_" + n.ToString(CultureInfo.InvariantCulture) + "/" + unique + ".anim";
                string kept;
                string path = GeneratedAssets.Place(candidates, assetId, GeneratedAssets.Kind.Clip, out kept);
                if (path == null)
                {
                    warnings.Add(GeneratedAssets.NoRoomWarning(candidates[0]));
                    return clip;
                }
                string folderName = path.Substring(dir.Length + 1, path.LastIndexOf('/') - dir.Length - 1);
                if (!AssetDatabase.IsValidFolder(dir + "/" + folderName)) AssetDatabase.CreateFolder(dir, folderName);
                if (kept != null) warnings.Add(GeneratedAssets.KeptWarning(kept, path));

                AnimationClip copy = Object.Instantiate(clip);
                // Unity 6000.6 renames a clip after its file on import
                copy.name = unique;
                AnimationClipSettings copied = AnimationUtility.GetAnimationClipSettings(copy);
                copied.loopTime = loop;
                AnimationUtility.SetAnimationClipSettings(copy, copied);
                AnimationClip existing = AssetDatabase.LoadAssetAtPath<AnimationClip>(path);
                if (existing == null)
                {
                    AssetDatabase.CreateAsset(copy, path);
                    GeneratedAssets.Wrote(path, GeneratedAssets.Kind.Clip);
                    return copy;
                }
                EditorUtility.CopySerialized(copy, existing);
                Object.DestroyImmediate(copy);
                existing.name = unique;
                EditorUtility.SetDirty(existing);
                AssetDatabase.SaveAssetIfDirty(existing);
                GeneratedAssets.Wrote(path, GeneratedAssets.Kind.Clip);
                return existing;
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                warnings.Add(L.T("无法创建动作片段「" + clip.name + "」的副本，将播放导入的原片段，循环设置可能未生效：", "Could not create a copy of the clip \"" + clip.name + "\". The imported clip plays instead, and its loop setting may not apply: ", "アニメーションクリップ「" + clip.name + "」のコピーを作成できませんでした。インポートした元のクリップを再生するため、ループ設定が反映されない場合があります：") + e.Message);
                return clip;
            }
        }

        static string SafeName(string name)
        {
            var invalid = new HashSet<char>(Path.GetInvalidFileNameChars()) { ':', '|', '/', '\\', '*', '?', '"', '<', '>' };
            var sb = new StringBuilder(name.Length);
            foreach (char c in name) sb.Append(invalid.Contains(c) || char.IsControl(c) ? '_' : c);
            string safe = sb.ToString().Trim().TrimEnd('.');
            if (safe.Length == 0) safe = "Clip";
            return safe.Length > 80 ? safe.Substring(0, 80) : safe;
        }

        static string GlbJson(byte[] bytes)
        {
            if (bytes == null || bytes.Length < 20) return null;
            if (BitConverter.ToUInt32(bytes, 0) != 0x46546C67u) return null; // "glTF"
            uint length = BitConverter.ToUInt32(bytes, 12);
            uint type = BitConverter.ToUInt32(bytes, 16);
            if (type != 0x4E4F534Au || length > (uint)(bytes.Length - 20)) return null; // "JSON"
            return Encoding.UTF8.GetString(bytes, 20, (int)length);
        }

        /// <summary>Strict JSON reader: Dictionary, List, string, double, bool, null.</summary>
        sealed class JsonReader
        {
            readonly string s;
            int i;

            public JsonReader(string text) { s = text; }

            FormatException Bad() => new FormatException("JSON, " + i);

            public object Read()
            {
                object value = Value();
                Space();
                if (i != s.Length) throw Bad();
                return value;
            }

            void Space()
            {
                while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++;
            }

            object Value()
            {
                Space();
                if (i >= s.Length) throw Bad();
                char c = s[i];
                if (c == '{') return Obj();
                if (c == '[') return Arr();
                if (c == '"') return Str();
                if (c == 't') return Word("true", true);
                if (c == 'f') return Word("false", false);
                if (c == 'n') return Word("null", null);
                return Num();
            }

            object Word(string word, object value)
            {
                if (string.CompareOrdinal(s, i, word, 0, word.Length) != 0) throw Bad();
                i += word.Length;
                return value;
            }

            Dictionary<string, object> Obj()
            {
                var o = new Dictionary<string, object>(StringComparer.Ordinal);
                i++;
                Space();
                if (i < s.Length && s[i] == '}') { i++; return o; }
                while (true)
                {
                    Space();
                    if (i >= s.Length || s[i] != '"') throw Bad();
                    string key = Str();
                    Space();
                    if (i >= s.Length || s[i] != ':') throw Bad();
                    i++;
                    o[key] = Value();
                    Space();
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    if (i < s.Length && s[i] == '}') { i++; return o; }
                    throw Bad();
                }
            }

            List<object> Arr()
            {
                var a = new List<object>();
                i++;
                Space();
                if (i < s.Length && s[i] == ']') { i++; return a; }
                while (true)
                {
                    a.Add(Value());
                    Space();
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    if (i < s.Length && s[i] == ']') { i++; return a; }
                    throw Bad();
                }
            }

            string Str()
            {
                i++;
                var sb = new StringBuilder();
                while (i < s.Length)
                {
                    char c = s[i++];
                    if (c == '"') return sb.ToString();
                    if (c != '\\') { sb.Append(c); continue; }
                    if (i >= s.Length) break;
                    char e = s[i++];
                    switch (e)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (i + 4 > s.Length) throw Bad();
                            sb.Append((char)int.Parse(s.Substring(i, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                            i += 4;
                            break;
                        default: throw Bad();
                    }
                }
                throw Bad();
            }

            object Num()
            {
                int start = i;
                while (i < s.Length && "+-0123456789.eE".IndexOf(s[i]) >= 0) i++;
                if (i == start) throw Bad();
                return double.Parse(s.Substring(start, i - start), NumberStyles.Float, CultureInfo.InvariantCulture);
            }
        }
    }
}
