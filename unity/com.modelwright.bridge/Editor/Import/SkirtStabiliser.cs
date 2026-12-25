using System;
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Modelwright.Bridge
{
    /// <summary>Undoes the skirt re-skinning (裙摆保形) of plugins before 0.1.29.</summary>
    internal static class SkirtStabiliser
    {
        const string k_HelperName = "SkirtRoot";
        static readonly string[] k_SectorSuffixes = { "_FL", "_FR", "_BL", "_BR" };
        const string k_AssetSuffix = "_Cloth";
        const int k_MaxAssets = 16;

        /// <summary>Removes the `_Cloth` mesh, the helper bones and the component.</summary>
        public static void Remove(GameObject root, GameObject model, string dir, string slug, string prefabPath, List<string> warnings)
        {
            bool removed = false;

            ClothUpright cloth = root.GetComponent<ClothUpright>();
            if (cloth != null && cloth.vertices > 0 && (cloth.reference == null || cloth.reference == root.transform))
            {
                Object.DestroyImmediate(cloth);
                removed = true;
            }

            SkinnedMeshRenderer[] renderers = model.GetComponentsInChildren<SkinnedMeshRenderer>(true);
            for (int i = 0; i < renderers.Length; i++)
            {
                Mesh current = renderers[i].sharedMesh;
                string currentPath = current != null ? AssetDatabase.GetAssetPath(current) : null;
                if (current == null || !IsOurAsset(currentPath, dir, slug)) continue;
                SkinnedMeshRenderer source = PrefabUtility.GetCorrespondingObjectFromSource(renderers[i]);
                if (source == null || source.sharedMesh == null)
                {
                    warnings.Add(L.T("裙摆保形：" + renderers[i].name + " 在模型文件中没有对应的原网格，未处理。", "Skirt stabilizer: the model file has no original mesh for " + renderers[i].name + ", so it was not changed.", "スカートの形状維持：" + renderers[i].name + " に対応する元のメッシュがモデルファイルにないため、処理していません。"));
                    continue;
                }
                renderers[i].sharedMesh = source.sharedMesh;
                Transform[] bones = renderers[i].bones;
                Matrix4x4[] bind = source.sharedMesh.bindposes;
                if (bones != null && bind != null && bind.Length > 0 && bones.Length > bind.Length)
                {
                    var trimmed = new Transform[bind.Length];
                    Array.Copy(bones, trimmed, bind.Length);
                    renderers[i].bones = trimmed;
                }
                DropMeshOverrides(model, renderers[i], source);
                removed = true;
            }

            Transform[] all = model.GetComponentsInChildren<Transform>(true);
            for (int i = 0; i < all.Length; i++)
            {
                Transform t = all[i];
                if (t == null || !IsHelperName(t.name)) continue;
                if (PrefabUtility.GetCorrespondingObjectFromSource(t) != null) continue;
                if (t.childCount != 0 || t.GetComponents(typeof(Component)).Length != 1 || SkinnedTo(root, t))
                {
                    warnings.Add(L.T("裙摆保形：辅助骨 " + t.name + " 仍在使用，已保留。", "Skirt stabilizer: the helper bone " + t.name + " is still in use, so it was kept.", "スカートの形状維持：補助ボーン " + t.name + " は使用中のため、残しました。"));
                    continue;
                }
                try { Object.DestroyImmediate(t.gameObject); removed = true; }
                catch (Exception) { /* part of the model file */ }
            }

            for (int k = 0; k < k_MaxAssets; k++)
            {
                string path = AssetPath(dir, slug, k);
                if (AssetDatabase.LoadAssetAtPath<Mesh>(path) == null) continue;
                string user;
                if (UsedInPrefab(root, path, out user))
                    warnings.Add(L.T("裙摆保形：" + path + " 仍被此预制体的 " + user + " 使用，已保留。", "Skirt stabilizer: " + path + " is still used by " + user + " in this prefab, so it was kept.", "スカートの形状維持：" + path + " はこのプレハブの " + user + " で使用中のため、残しました。"));
                else if (UsedElsewhere(path, prefabPath, out user))
                    warnings.Add(user == null
                        ? L.T("裙摆保形：无法检查 " + path + " 是否仍被引用，已保留。确认无引用后可手动删除。", "Skirt stabilizer: references to " + path + " could not be checked, so it was kept. Delete it once nothing references it.", "スカートの形状維持：" + path + " への参照を確認できないため、残しました。参照がないことを確認してから、手動で削除してください。")
                        : L.T("裙摆保形：" + path + " 可能仍被 " + user + " 引用，已保留。", "Skirt stabilizer: " + path + " may still be referenced by " + user + ", so it was kept.", "スカートの形状維持：" + path + " は " + user + " から参照されている可能性があるため、残しました。"));
                else if (AssetDatabase.DeleteAsset(path)) removed = true;
            }
            if (removed) warnings.Add(L.T("裙摆保形：预制体已恢复为模型文件自带的蒙皮。", "Skirt stabilizer: the prefab uses the skinning of the model file again.", "スカートの形状維持：プレハブをモデルファイルのスキンに戻しました。"));
        }

        static bool IsHelperName(string name)
        {
            if (name == k_HelperName) return true;
            for (int s = 0; s < k_SectorSuffixes.Length; s++) if (name == k_HelperName + k_SectorSuffixes[s]) return true;
            return false;
        }

        static bool SkinnedTo(GameObject root, Transform bone)
        {
            SkinnedMeshRenderer[] renderers = root.GetComponentsInChildren<SkinnedMeshRenderer>(true);
            for (int i = 0; i < renderers.Length; i++)
            {
                Transform[] bones = renderers[i].bones;
                if (bones == null) continue;
                for (int b = 0; b < bones.Length; b++) if (bones[b] == bone) return true;
            }
            return false;
        }

        internal static bool UsedInPrefab(GameObject root, string meshPath, out string holder)
        {
            holder = null;
            Component[] components = root.GetComponentsInChildren<Component>(true);
            for (int i = 0; i < components.Length; i++)
            {
                Component c = components[i];
                if (c == null)
                {
                    holder = L.T("脚本丢失的组件", "a component with a missing script", "スクリプトが見つからないコンポーネント");
                    return true;
                }
                SerializedProperty it = new SerializedObject(c).GetIterator();
                while (it.Next(true))
                {
                    if (it.propertyType != SerializedPropertyType.ObjectReference) continue;
                    Object value = it.objectReferenceValue;
                    if (value == null || !string.Equals(AssetDatabase.GetAssetPath(value), meshPath, StringComparison.OrdinalIgnoreCase)) continue;
                    holder = c.gameObject.name + " / " + c.GetType().Name;
                    return true;
                }
            }
            return false;
        }

        static void DropMeshOverrides(GameObject model, SkinnedMeshRenderer renderer, SkinnedMeshRenderer source)
        {
            Transform[] bones = renderer.bones;
            Transform[] sourceBones = source.bones;
            if (bones == null || sourceBones == null || bones.Length != sourceBones.Length) return;
            for (int b = 0; b < bones.Length; b++)
                if (bones[b] == null || PrefabUtility.GetCorrespondingObjectFromSource(bones[b]) != sourceBones[b]) return;
            PropertyModification[] mods = PrefabUtility.GetPropertyModifications(model);
            if (mods == null || mods.Length == 0) return;
            var kept = new List<PropertyModification>(mods.Length);
            for (int i = 0; i < mods.Length; i++)
            {
                PropertyModification mod = mods[i];
                if (mod != null && mod.target == source && mod.propertyPath != null
                    && (mod.propertyPath == "m_Mesh" || mod.propertyPath.StartsWith("m_Bones.", StringComparison.Ordinal))) continue;
                kept.Add(mod);
            }
            if (kept.Count != mods.Length) PrefabUtility.SetPropertyModifications(model, kept.ToArray());
        }

        /// <summary>Searches the project's files for the mesh's GUID. Needs text serialisation.</summary>
        internal static bool UsedElsewhere(string meshPath, string prefabPath, out string user)
        {
            user = null;
            string guid = AssetDatabase.AssetPathToGUID(meshPath);
            if (string.IsNullOrEmpty(guid)) return false;
            if (EditorSettings.serializationMode != SerializationMode.ForceText) return true;
            string assets = Application.dataPath.Replace('\\', '/');
            string[] patterns = { "*.unity", "*.prefab", "*.asset" };
            for (int p = 0; p < patterns.Length; p++)
            {
                foreach (string file in System.IO.Directory.EnumerateFiles(assets, patterns[p], System.IO.SearchOption.AllDirectories))
                {
                    string rel = "Assets" + file.Replace('\\', '/').Substring(assets.Length);
                    if (string.Equals(rel, prefabPath, StringComparison.OrdinalIgnoreCase)) continue;
                    try
                    {
                        if (new System.IO.FileInfo(file).Length > 64L * 1024 * 1024) { user = rel; return true; }
                        if (System.IO.File.ReadAllText(file).IndexOf(guid, StringComparison.Ordinal) >= 0) { user = rel; return true; }
                    }
                    catch (Exception) { user = rel; return true; }
                }
            }
            return false;
        }

        static string AssetPath(string dir, string slug, int index)
        {
            return dir + "/" + slug + k_AssetSuffix + (index == 0 ? "" : "_" + (index + 1)) + ".mesh";
        }

        static bool IsOurAsset(string assetPath, string dir, string slug)
        {
            if (string.IsNullOrEmpty(assetPath)) return false;
            return assetPath.StartsWith(dir + "/" + slug + k_AssetSuffix, StringComparison.OrdinalIgnoreCase)
                && assetPath.EndsWith(".mesh", StringComparison.OrdinalIgnoreCase);
        }
    }
}
