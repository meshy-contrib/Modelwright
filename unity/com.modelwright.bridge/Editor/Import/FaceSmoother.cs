// Face smoothing. Port of the app's shared/mesh/faceSmooth.ts, keep steps and constants the same.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Modelwright.Bridge
{
    /// <summary>
    /// Finds the carved eyes, brows and mouth of an anime face by colour, fits a quadric to the skin around each group
    /// and moves the group onto it. Groups that stand far off the surface (bows, frills) are skipped.
    /// </summary>
    internal static class FaceSmoother
    {
        const string k_AssetSuffix = "_Face";
        const int k_MaxAssets = 16;

        // options, faceSmooth.ts FACE_SMOOTH_DEFAULTS
        const int k_RimRings = 8;
        const int k_SupportFrom = 10;
        const int k_SupportRings = 18;
        const int k_GroupGap = 4;
        const int k_CoreRings = 1;
        const float k_MaxRise = 0.08f;
        const float k_MaxDepth = 0.12f;
        const float k_MinMove = 0.0008f;
        const float k_MaxMove = 0.08f;
        const float k_FeatureMaxShare = 0.3f;
        const int k_FeatureMinVertices = 12;
        // constants, faceSmooth.ts SKIN
        const float k_SaturationMin = 0.025f, k_SaturationMax = 0.5f, k_ValueMin = 0.42f, k_HueMax = 55f, k_HueMinWrap = 335f;
        const float k_HairDistance = 70f, k_HueStep = 20f, k_SvStep = 0.2f, k_HairMassShare = 0.03f, k_HairTopShare = 0.3f;
        const float k_FrontMin = -0.1f, k_HeadWeightMin = 0.5f;
        const float k_NeckMaxShare = 0.78f, k_ShoulderMinGrow = 1.15f, k_HeadMinShare = 0.08f, k_HeadMaxShare = 0.6f, k_HeadFallbackShare = 0.25f;
        const int k_Slices = 64;
        const float k_HoleMaxShare = 0.6f;
        const int k_SupportMin = 24;
        const int k_FairMaxIterations = 2000;
        const float k_FairTolerance = 1e-7f;

        /// <summary>Vertices moved by the current import.</summary>
        public static int LastApplied;

        public static void Apply(ModelwrightManifest m, ManifestImport imp, GameObject root, GameObject model, string prefabPath, string modelPath, List<string> warnings)
        {
            string mode = imp != null && !string.IsNullOrEmpty(imp.face) ? imp.face : "off";
            string dir = ManifestIO.DirOf(prefabPath);
            if (mode != "auto") { Remove(root, model, dir, m.slug, modelPath, prefabPath, warnings); return; }

            var textures = new Dictionary<string, Texture2D>(StringComparer.OrdinalIgnoreCase);
            int total = 0, written = 0;
            try
            {
                Animator animator = model.GetComponentInChildren<Animator>(true);
                SkinnedMeshRenderer[] renderers = model.GetComponentsInChildren<SkinnedMeshRenderer>(true);
                for (int i = 0; i < renderers.Length; i++)
                {
                    SkinnedMeshRenderer smr = renderers[i];
                    if (PrefabBuilder.IsCollisionNode(smr.transform, model.transform)) continue;
                    Mesh current = smr.sharedMesh;
                    if (current == null) continue;
                    string currentPath = AssetDatabase.GetAssetPath(current);
                    Mesh source = null;
                    if (string.Equals(currentPath, modelPath, StringComparison.OrdinalIgnoreCase)) source = current;
                    else if (IsOurFaceAsset(currentPath, dir, m.slug))
                    {
                        SkinnedMeshRenderer original = PrefabUtility.GetCorrespondingObjectFromSource(smr);
                        if (original != null && original.sharedMesh != null && string.Equals(AssetDatabase.GetAssetPath(original.sharedMesh), modelPath, StringComparison.OrdinalIgnoreCase))
                            source = original.sharedMesh;
                    }
                    if (source == null) continue;
                    // an existing `_Face` mesh may come from another version of the model
                    smr.sharedMesh = source;

                    Vector3[] vertices = source.vertices;
                    Vector3[] normals = source.normals;
                    Vector2[] uv = source.uv;
                    if (vertices == null || vertices.Length == 0 || uv == null || uv.Length != vertices.Length) continue;
                    Color[] colours = SampleColours(m, dir, source, smr, uv, textures);
                    if (colours == null) continue;
                    float[] headWeight = HeadWeights(source, smr, animator);
                    int[] triangles = source.triangles;
                    var work = (Vector3[])vertices.Clone();
                    var workNormals = normals != null && normals.Length == vertices.Length ? (Vector3[])normals.Clone() : null;
                    int moved = Smooth(work, workNormals, triangles, colours, headWeight);
                    if (moved == 0) continue;
                    if (written >= k_MaxAssets) { warnings.Add(L.T("面部平滑：蒙皮网格过多，处理数量上限为 ", "Face smoothing: too many skinned meshes. The limit is ", "顔のスムージング：スキンメッシュが多すぎます。処理できる数の上限：") + k_MaxAssets); break; }
                    Mesh copy = Object.Instantiate(source);
                    string assetPath = AssetPath(dir, m.slug, written);
                    copy.name = Path.GetFileNameWithoutExtension(assetPath);
                    copy.vertices = work;
                    if (workNormals != null) copy.normals = workNormals;
                    copy.RecalculateBounds();
                    Mesh asset = WriteMesh(copy, assetPath);
                    smr.sharedMesh = asset;
                    written++;
                    total += moved;
                }
            }
            finally
            {
                foreach (Texture2D t in textures.Values) if (t != null) Object.DestroyImmediate(t);
            }
            LastApplied = total;
        }

        /// <summary>Restores the model's own mesh and deletes unused `_Face` files.</summary>
        static void Remove(GameObject root, GameObject model, string dir, string slug, string modelPath, string prefabPath, List<string> warnings)
        {
            SkinnedMeshRenderer[] renderers = model.GetComponentsInChildren<SkinnedMeshRenderer>(true);
            for (int i = 0; i < renderers.Length; i++)
            {
                Mesh current = renderers[i].sharedMesh;
                if (current == null || !IsOurFaceAsset(AssetDatabase.GetAssetPath(current), dir, slug)) continue;
                SkinnedMeshRenderer source = PrefabUtility.GetCorrespondingObjectFromSource(renderers[i]);
                Mesh original = source != null ? source.sharedMesh : null;
                if (original == null || !string.Equals(AssetDatabase.GetAssetPath(original), modelPath, StringComparison.OrdinalIgnoreCase))
                {
                    warnings.Add(L.T("面部平滑：" + renderers[i].name + " 在模型文件中没有对应的原网格，已保留平滑后的网格。", "Face smoothing: the model file has no original mesh for " + renderers[i].name + ". The smoothed mesh was kept.", "顔のスムージング：" + renderers[i].name + " に対応する元のメッシュがモデルファイルにないため、スムージング済みのメッシュを残しました。"));
                    continue;
                }
                renderers[i].sharedMesh = original;
            }
            for (int k = 0; k < k_MaxAssets; k++)
            {
                string path = AssetPath(dir, slug, k);
                if (AssetDatabase.LoadAssetAtPath<Mesh>(path) == null) continue;
                string user;
                if (SkirtStabiliser.UsedInPrefab(root, path, out user))
                    warnings.Add(L.T("面部平滑：" + path + " 仍被此预制体的 " + user + " 使用，已保留。", "Face smoothing: " + path + " is still used by " + user + " in this prefab, so it was kept.", "顔のスムージング：" + path + " はこのプレハブの " + user + " で使用中のため、残しました。"));
                else if (SkirtStabiliser.UsedElsewhere(path, prefabPath, out user))
                    warnings.Add(user == null
                        ? L.T("面部平滑：无法检查 " + path + " 是否仍被引用，已保留。确认无引用后可手动删除。", "Face smoothing: references to " + path + " could not be checked, so it was kept. Delete it once nothing references it.", "顔のスムージング：" + path + " への参照を確認できないため、残しました。参照がないことを確認してから、手動で削除してください。")
                        : L.T("面部平滑：" + path + " 可能仍被 " + user + " 引用，已保留。", "Face smoothing: " + path + " may still be referenced by " + user + ", so it was kept.", "顔のスムージング：" + path + " は " + user + " から参照されている可能性があるため、残しました。"));
                else AssetDatabase.DeleteAsset(path);
            }
        }

        static string AssetPath(string dir, string slug, int index)
        {
            return dir + "/" + slug + k_AssetSuffix + (index == 0 ? "" : "_" + (index + 1)) + ".mesh";
        }

        static bool IsOurFaceAsset(string assetPath, string dir, string slug)
        {
            if (string.IsNullOrEmpty(assetPath)) return false;
            return assetPath.StartsWith(dir + "/" + slug + k_AssetSuffix, StringComparison.OrdinalIgnoreCase) && assetPath.EndsWith(".mesh", StringComparison.OrdinalIgnoreCase);
        }

        static Mesh WriteMesh(Mesh copy, string path)
        {
            Mesh existing = AssetDatabase.LoadAssetAtPath<Mesh>(path);
            if (existing != null)
            {
                EditorUtility.CopySerialized(copy, existing);
                Object.DestroyImmediate(copy);
                EditorUtility.SetDirty(existing);
                AssetDatabase.SaveAssetIfDirty(existing);
                return existing;
            }
            AssetDatabase.CreateAsset(copy, path);
            return copy;
        }

        /// <summary>Read from the texture files, imported textures may not be readable.</summary>
        static Color[] SampleColours(ModelwrightManifest m, string dir, Mesh mesh, SkinnedMeshRenderer smr, Vector2[] uv, Dictionary<string, Texture2D> textures)
        {
            Material[] materials = smr.sharedMaterials;
            if (materials == null || m.materials == null) return null;
            var colours = new Color[uv.Length];
            bool any = false;
            var painted = new bool[uv.Length];
            for (int sub = 0; sub < mesh.subMeshCount; sub++)
            {
                Material material = materials.Length > 0 ? materials[Mathf.Min(sub, materials.Length - 1)] : null;
                if (material == null) continue;
                ManifestMaterial mm = null;
                for (int k = 0; k < m.materials.Length; k++)
                    if (m.materials[k] != null && (m.materials[k].name == material.name || m.materials[k].sourceName == material.name)) { mm = m.materials[k]; break; }
                if (mm == null || string.IsNullOrEmpty(mm.baseColor)) continue;
                Texture2D texture;
                if (!textures.TryGetValue(mm.baseColor, out texture))
                {
                    texture = null;
                    string file = dir + "/" + mm.baseColor;
                    if (File.Exists(file))
                    {
                        var loaded = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                        if (ImageConversion.LoadImage(loaded, File.ReadAllBytes(file))) texture = loaded;
                        else Object.DestroyImmediate(loaded);
                    }
                    textures[mm.baseColor] = texture;
                }
                if (texture == null) continue;
                float[] factor = mm.baseColorFactor != null && mm.baseColorFactor.Length >= 3 ? mm.baseColorFactor : new[] { 1f, 1f, 1f };
                int[] tris = mesh.GetTriangles(sub);
                for (int t = 0; t < tris.Length; t++)
                {
                    int v = tris[t];
                    if (painted[v]) continue;
                    painted[v] = true;
                    Color c = texture.GetPixelBilinear(uv[v].x, uv[v].y);
                    colours[v] = new Color(c.r * 255f * factor[0], c.g * 255f * factor[1], c.b * 255f * factor[2]);
                    any = true;
                }
            }
            if (!any) return null;
            for (int v = 0; v < colours.Length; v++) if (!painted[v]) colours[v] = new Color(-1f, -1f, -1f);
            return colours;
        }

        static readonly Regex s_Head = new Regex("head", RegexOptions.IgnoreCase);

        static float[] HeadWeights(Mesh mesh, SkinnedMeshRenderer smr, Animator animator)
        {
            Transform[] bones = smr.bones;
            BoneWeight[] weights = mesh.boneWeights;
            if (bones == null || weights == null || weights.Length != mesh.vertexCount) return null;
            Transform head = animator != null && animator.isHuman ? animator.GetBoneTransform(HumanBodyBones.Head) : null;
            if (head == null)
                for (int i = 0; i < bones.Length; i++) if (bones[i] != null && s_Head.IsMatch(bones[i].name)) { head = bones[i]; break; }
            if (head == null) return null;
            var isHead = new bool[bones.Length];
            for (int i = 0; i < bones.Length; i++) isHead[i] = bones[i] != null && (bones[i] == head || bones[i].IsChildOf(head));
            var out_ = new float[weights.Length];
            for (int v = 0; v < weights.Length; v++)
            {
                BoneWeight w = weights[v];
                float sum = 0f;
                if (w.boneIndex0 < isHead.Length && isHead[w.boneIndex0]) sum += w.weight0;
                if (w.boneIndex1 < isHead.Length && isHead[w.boneIndex1]) sum += w.weight1;
                if (w.boneIndex2 < isHead.Length && isHead[w.boneIndex2]) sum += w.weight2;
                if (w.boneIndex3 < isHead.Length && isHead[w.boneIndex3]) sum += w.weight3;
                out_[v] = sum;
            }
            return out_;
        }

        // algorithm (faceSmooth.ts)

        struct Adjacency { public int[] start; public int[] list; }

        /// <summary>Edits `position` and `normal` in place, returns the number of welded vertices moved.</summary>
        public static int Smooth(Vector3[] position, Vector3[] normal, int[] indices, Color[] colour, float[] headWeight)
        {
            int n = position.Length;
            // 1. weld by position
            var remap = new int[n];
            var canonList = new List<int>();
            var seen = new Dictionary<Vector3, int>();
            for (int i = 0; i < n; i++)
            {
                int c;
                if (!seen.TryGetValue(position[i], out c)) { c = canonList.Count; seen.Add(position[i], c); canonList.Add(i); }
                remap[i] = c;
            }
            int[] canon = canonList.ToArray();
            int count = canon.Length;
            Adjacency adj = BuildAdjacency(indices, remap, count);
            // 2. the head
            float top, bottom;
            bool[] headMask = FindHead(position, canon, headWeight, out top, out bottom);
            if (headMask == null) return 0;
            int headCount = 0;
            for (int i = 0; i < count; i++) if (headMask[i]) headCount++;
            float headHeight = top - bottom;
            // 3. colours: skin, hair mass, the face direction
            var skin = new bool[count];
            int skinCount = 0;
            var bins = new Dictionary<int, float[]>(); // key -> [n, r, g, b]
            for (int i = 0; i < count; i++)
            {
                if (!headMask[i]) continue;
                Color c = colour[canon[i]];
                if (c.r < 0f) continue;
                if (IsLightSkin(c.r, c.g, c.b)) { skin[i] = true; skinCount++; continue; }
                float h, s, v;
                Hsv(c.r, c.g, c.b, out h, out s, out v);
                int key = (int)Mathf.Floor(h / k_HueStep) * 100 + (int)Mathf.Floor(s / k_SvStep) * 10 + (int)Mathf.Floor(v / k_SvStep);
                float[] bin;
                if (!bins.TryGetValue(key, out bin)) { bin = new float[4]; bins[key] = bin; }
                bin[0] += 1f; bin[1] += c.r; bin[2] += c.g; bin[3] += c.b;
            }
            if (skinCount < 30) return 0;
            float[] hairBin = null;
            foreach (float[] bin in bins.Values) if (hairBin == null || bin[0] > hairBin[0]) hairBin = bin;
            var hairMass = new bool[count];
            if (hairBin != null && hairBin[0] >= 0.05f * headCount)
            {
                float hr = hairBin[1] / hairBin[0], hg = hairBin[2] / hairBin[0], hb = hairBin[3] / hairBin[0];
                var hairColoured = new bool[count];
                for (int i = 0; i < count; i++)
                {
                    if (!headMask[i] || skin[i]) continue;
                    Color c = colour[canon[i]];
                    if (c.r < 0f) continue;
                    float dr = c.r - hr, dg = c.g - hg, db = c.b - hb;
                    if (Mathf.Sqrt(dr * dr + dg * dg + db * db) <= k_HairDistance) hairColoured[i] = true;
                }
                int[] sizes;
                int[] compId = Components(hairColoured, adj, out sizes);
                float topLine = top - k_HairTopShare * headHeight;
                var reachesTop = new bool[sizes.Length];
                for (int i = 0; i < count; i++) if (hairColoured[i] && position[canon[i]].y >= topLine) reachesTop[compId[i]] = true;
                for (int i = 0; i < count; i++)
                {
                    if (!hairColoured[i]) continue;
                    int c = compId[i];
                    if (reachesTop[c] || sizes[c] >= k_HairMassShare * headCount) hairMass[i] = true;
                }
            }
            Vector3[] normals = CanonicalNormals(position, indices, remap, count);
            Vector3 forward = Vector3.zero;
            for (int i = 0; i < count; i++) if (skin[i]) forward += normals[i];
            forward.y *= 0.25f;
            if (forward.sqrMagnitude < 1e-12f) forward = Vector3.forward; else forward.Normalize();
            var front = new bool[count];
            for (int i = 0; i < count; i++) if (headMask[i] && Vector3.Dot(normals[i], forward) >= k_FrontMin) front[i] = true;
            // 4. features and groups
            var candidate = new bool[count];
            for (int i = 0; i < count; i++) if (front[i] && !skin[i] && !hairMass[i]) candidate[i] = true;
            int[] compSizes;
            int[] comp = Components(candidate, adj, out compSizes);
            var touchesSkin = new bool[compSizes.Length];
            for (int i = 0; i < count; i++)
            {
                if (!candidate[i]) continue;
                for (int k = adj.start[i]; k < adj.start[i + 1]; k++) if (skin[adj.list[k]]) { touchesSkin[comp[i]] = true; break; }
            }
            var isFeature = new bool[compSizes.Length];
            int featureCount = 0;
            for (int c = 1; c < compSizes.Length; c++)
            {
                if (!touchesSkin[c] || compSizes[c] < k_FeatureMinVertices || compSizes[c] > k_FeatureMaxShare * headCount) continue;
                isFeature[c] = true;
                featureCount++;
            }
            if (featureCount == 0) return 0;
            var parent = new int[compSizes.Length];
            for (int c = 0; c < parent.Length; c++) parent[c] = c;
            var dist = new int[count];
            var stamp = new int[count];
            var queue = new int[count];
            for (int c = 1; c < compSizes.Length; c++)
            {
                if (!isFeature[c]) continue;
                int headQ = 0, tailQ = 0;
                for (int i = 0; i < count; i++) if (candidate[i] && comp[i] == c) { dist[i] = 0; stamp[i] = c; queue[tailQ++] = i; }
                while (headQ < tailQ)
                {
                    int v = queue[headQ++];
                    int d = dist[v];
                    if (d >= k_GroupGap) continue;
                    for (int k = adj.start[v]; k < adj.start[v + 1]; k++)
                    {
                        int w = adj.list[k];
                        if (stamp[w] == c || hairMass[w]) continue;
                        stamp[w] = c;
                        dist[w] = d + 1;
                        int other = candidate[w] ? comp[w] : 0;
                        if (other != 0 && other != c && isFeature[other])
                        {
                            int a = Find(parent, c), b = Find(parent, other);
                            if (a != b) parent[b] = a;
                        }
                        queue[tailQ++] = w;
                    }
                }
            }
            var groupOf = new int[count];
            var groupIds = new Dictionary<int, int>();
            for (int i = 0; i < count; i++)
            {
                if (!candidate[i] || !isFeature[comp[i]]) continue;
                int root = Find(parent, comp[i]);
                int g;
                if (!groupIds.TryGetValue(root, out g)) { g = groupIds.Count + 1; groupIds[root] = g; }
                groupOf[i] = g;
            }
            int groupCount = groupIds.Count;
            var groupSizes = new int[groupCount + 1];
            for (int i = 0; i < count; i++) if (groupOf[i] > 0) groupSizes[groupOf[i]]++;
            {
                var rest = new bool[count];
                for (int i = 0; i < count; i++) if (front[i] && groupOf[i] == 0 && !hairMass[i]) rest[i] = true;
                int[] holeSizes;
                int[] hole = Components(rest, adj, out holeSizes);
                var touching = new int[holeSizes.Length];
                for (int i = 0; i < count; i++)
                {
                    if (!rest[i]) continue;
                    int h = hole[i];
                    if (touching[h] == -1) continue;
                    for (int k = adj.start[i]; k < adj.start[i + 1]; k++)
                    {
                        int g = groupOf[adj.list[k]];
                        if (g == 0) continue;
                        if (touching[h] == 0) touching[h] = g;
                        else if (touching[h] != g) { touching[h] = -1; break; }
                    }
                }
                for (int i = 0; i < count; i++)
                {
                    if (!rest[i]) continue;
                    int h = hole[i];
                    int g = touching[h];
                    if (g <= 0 || !(holeSizes[h] < k_HoleMaxShare * groupSizes[g])) continue;
                    groupOf[i] = g;
                }
            }
            // 5. per group
            var ring = new int[count];
            var moved = new bool[count];
            var offset = new float[count];
            var slot = new int[count];
            for (int i = 0; i < count; i++) slot[i] = -1;
            float minMove = k_MinMove * headHeight, maxMove = k_MaxMove * headHeight;
            var memberStart = new int[count + 1];
            for (int i = 0; i < n; i++) memberStart[remap[i] + 1]++;
            for (int c = 0; c < count; c++) memberStart[c + 1] += memberStart[c];
            var members = new int[n];
            var fill = (int[])memberStart.Clone();
            for (int i = 0; i < n; i++) members[fill[remap[i]]++] = i;
            int movedCount = 0;
            var groupVertices = new List<int>[groupCount + 1];
            for (int g = 0; g <= groupCount; g++) groupVertices[g] = new List<int>();
            for (int i = 0; i < count; i++) if (groupOf[i] > 0) groupVertices[groupOf[i]].Add(i);
            var A = new double[36];
            var B = new double[6];
            var row = new double[6];
            for (int g = 1; g <= groupCount; g++)
            {
                List<int> verts = groupVertices[g];
                if (verts.Count == 0) continue;
                for (int i = 0; i < count; i++) ring[i] = -1;
                int headQ = 0, tailQ = 0;
                foreach (int v in verts) { ring[v] = 0; queue[tailQ++] = v; }
                while (headQ < tailQ)
                {
                    int v = queue[headQ++];
                    int r = ring[v];
                    if (r >= k_SupportRings) continue;
                    for (int k = adj.start[v]; k < adj.start[v + 1]; k++)
                    {
                        int w = adj.list[k];
                        if (ring[w] != -1 || groupOf[w] != 0) continue;
                        ring[w] = r + 1;
                        queue[tailQ++] = w;
                    }
                }
                var rim = new List<int>();
                var edge = new List<int>();
                var support = new List<int>();
                for (int q = verts.Count; q < tailQ; q++)
                {
                    int v = queue[q];
                    int r = ring[v];
                    if (r <= k_RimRings) rim.Add(v);
                    else if (r == k_RimRings + 1) edge.Add(v);
                    if (r >= k_SupportFrom && skin[v]) support.Add(v);
                }
                if (support.Count < k_SupportMin) continue;
                Vector3 centre = Vector3.zero;
                foreach (int v in verts) centre += position[canon[v]];
                centre /= verts.Count;
                Vector3 nrm = Vector3.zero;
                foreach (int s in support) nrm += normals[s];
                if (nrm.sqrMagnitude < 1e-12f) continue;
                nrm.Normalize();
                Vector3 tangent = Mathf.Abs(nrm.x) < 0.9f ? new Vector3(0f, -nrm.z, nrm.y) : new Vector3(-nrm.z, 0f, nrm.x);
                tangent.Normalize();
                Vector3 bitangent = Vector3.Cross(nrm, tangent);
                for (int k = 0; k < 36; k++) A[k] = 0;
                for (int k = 0; k < 6; k++) B[k] = 0;
                foreach (int s in support)
                {
                    Vector3 d = position[canon[s]] - centre;
                    // in head heights, independent of the mesh's units
                    double u = Vector3.Dot(d, tangent) / headHeight, v = Vector3.Dot(d, bitangent) / headHeight, z = Vector3.Dot(d, nrm) / headHeight;
                    row[0] = u * u; row[1] = u * v; row[2] = v * v; row[3] = u; row[4] = v; row[5] = 1;
                    for (int r = 0; r < 6; r++)
                    {
                        B[r] += row[r] * z;
                        for (int c = 0; c < 6; c++) A[r * 6 + c] += row[r] * row[c];
                    }
                }
                if (!Solve6(A, B)) continue;
                var region = new List<int>(verts);
                region.AddRange(rim);
                float rise = float.NegativeInfinity, sink = float.PositiveInfinity;
                for (int k = 0; k < region.Count; k++)
                {
                    int v = region[k];
                    Vector3 d = position[canon[v]] - centre;
                    double u = Vector3.Dot(d, tangent) / headHeight, vv = Vector3.Dot(d, bitangent) / headHeight, z = Vector3.Dot(d, nrm);
                    double height = (B[0] * u * u + B[1] * u * vv + B[2] * vv * vv + B[3] * u + B[4] * vv + B[5]) * headHeight;
                    float delta = (float)(height - z);
                    offset[v] = delta;
                    if (k < verts.Count)
                    {
                        if (-delta > rise) rise = -delta;
                        if (-delta < sink) sink = -delta;
                    }
                }
                if (rise > k_MaxRise * headHeight || sink < -k_MaxDepth * headHeight) continue;
                // mask: 1 on the feature and its core rings, 0 on the edge ring, harmonic between
                var core = new bool[count];
                foreach (int v in verts) core[v] = true;
                foreach (int v in rim) if (ring[v] <= k_CoreRings) core[v] = true;
                var isEdge = new bool[count];
                foreach (int v in edge) isEdge[v] = true;
                var ramp = new List<int>();
                foreach (int v in rim) if (!core[v]) ramp.Add(v);
                float[] mask = SolveLaplace(ramp, slot, adj, w => core[w] || isEdge[w], w => core[w] ? 1f : 0f, headHeight);
                for (int i = 0; i < ramp.Count; i++) offset[ramp[i]] *= Mathf.Clamp01(mask[i]);
                // hair over the eye moves with the skin under it
                var hairHere = new List<int>();
                foreach (int v in region) if (hairMass[v]) hairHere.Add(v);
                if (hairHere.Count > 0)
                {
                    var inRegion = new bool[count];
                    foreach (int v in region) inRegion[v] = true;
                    float[] carried = SolveLaplace(hairHere, slot, adj, w => inRegion[w] || isEdge[w], w => inRegion[w] ? offset[w] : 0f, headHeight);
                    for (int i = 0; i < hairHere.Count; i++) offset[hairHere[i]] = carried[i];
                }
                foreach (int v in region)
                {
                    float d = offset[v];
                    if (Mathf.Abs(d) < minMove) continue;
                    if (d > maxMove) d = maxMove; else if (d < -maxMove) d = -maxMove;
                    Vector3 shift = nrm * d;
                    for (int k = memberStart[v]; k < memberStart[v + 1]; k++) position[members[k]] += shift;
                    if (!moved[v]) { moved[v] = true; movedCount++; }
                }
            }
            // 6. normals of moved vertices and their neighbours
            if (normal != null && movedCount > 0)
            {
                Vector3[] fresh = CanonicalNormals(position, indices, remap, count);
                var touched = new bool[count];
                for (int i = 0; i < count; i++)
                {
                    if (!moved[i]) continue;
                    touched[i] = true;
                    for (int k = adj.start[i]; k < adj.start[i + 1]; k++) touched[adj.list[k]] = true;
                }
                for (int i = 0; i < n; i++) if (touched[remap[i]]) normal[i] = fresh[remap[i]];
            }
            return movedCount;
        }

        static int Find(int[] parent, int c)
        {
            while (parent[c] != c) { parent[c] = parent[parent[c]]; c = parent[c]; }
            return c;
        }

        static Adjacency BuildAdjacency(int[] indices, int[] remap, int count)
        {
            var degree = new int[count + 1];
            var pairs = new List<int>();
            var edgeSeen = new HashSet<long>();
            Action<int, int> push = (a, b) =>
            {
                if (a == b) return;
                long key = a < b ? (long)a * count + b : (long)b * count + a;
                if (!edgeSeen.Add(key)) return;
                pairs.Add(a); pairs.Add(b);
                degree[a + 1]++; degree[b + 1]++;
            };
            for (int t = 0; t + 2 < indices.Length; t += 3)
            {
                int a = remap[indices[t]], b = remap[indices[t + 1]], c = remap[indices[t + 2]];
                push(a, b); push(b, c); push(c, a);
            }
            for (int i = 1; i <= count; i++) degree[i] += degree[i - 1];
            var fill = new int[count];
            Array.Copy(degree, fill, count);
            var list = new int[pairs.Count];
            for (int k = 0; k < pairs.Count; k += 2)
            {
                int a = pairs[k], b = pairs[k + 1];
                list[fill[a]++] = b;
                list[fill[b]++] = a;
            }
            return new Adjacency { start = degree, list = list };
        }

        static Vector3[] CanonicalNormals(Vector3[] position, int[] indices, int[] remap, int count)
        {
            // scaled to the mesh's extent first, Normalize() returns zero for vectors shorter than 1e-5
            Vector3 min = new Vector3(float.PositiveInfinity, float.PositiveInfinity, float.PositiveInfinity);
            Vector3 max = new Vector3(float.NegativeInfinity, float.NegativeInfinity, float.NegativeInfinity);
            for (int i = 0; i < position.Length; i++) { min = Vector3.Min(min, position[i]); max = Vector3.Max(max, position[i]); }
            float extent = Mathf.Max(max.x - min.x, Mathf.Max(max.y - min.y, max.z - min.z));
            float inv = extent > 0f ? 1f / extent : 1f;
            var acc = new Vector3[count];
            for (int t = 0; t + 2 < indices.Length; t += 3)
            {
                Vector3 a = position[indices[t]], b = position[indices[t + 1]], c = position[indices[t + 2]];
                Vector3 nn = Vector3.Cross((b - a) * inv, (c - a) * inv);
                acc[remap[indices[t]]] += nn;
                acc[remap[indices[t + 1]]] += nn;
                acc[remap[indices[t + 2]]] += nn;
            }
            for (int i = 0; i < count; i++)
            {
                float len = Mathf.Sqrt(acc[i].sqrMagnitude);
                if (len > 0f) acc[i] /= len;
            }
            return acc;
        }

        static void Hsv(float r, float g, float b, out float h, out float s, out float v)
        {
            float max = Mathf.Max(r, Mathf.Max(g, b)), min = Mathf.Min(r, Mathf.Min(g, b));
            float d = max - min;
            v = max / 255f;
            s = max > 0f ? d / max : 0f;
            h = 0f;
            if (d > 0f)
            {
                if (max == r) h = ((g - b) / d) % 6f;
                else if (max == g) h = (b - r) / d + 2f;
                else h = (r - g) / d + 4f;
                h *= 60f;
                if (h < 0f) h += 360f;
            }
        }

        static bool IsLightSkin(float r, float g, float b)
        {
            float h, s, v;
            Hsv(r, g, b, out h, out s, out v);
            if (v < k_ValueMin || s < k_SaturationMin || s > k_SaturationMax) return false;
            return h <= k_HueMax || h >= k_HueMinWrap;
        }

        static bool[] FindHead(Vector3[] position, int[] canon, float[] headWeight, out float top, out float bottom)
        {
            int count = canon.Length;
            top = float.NegativeInfinity; bottom = float.PositiveInfinity;
            float minY = float.PositiveInfinity, maxY = float.NegativeInfinity;
            for (int i = 0; i < count; i++) { float y = position[canon[i]].y; if (y < minY) minY = y; if (y > maxY) maxY = y; }
            float height = maxY - minY;
            if (!(height > 0f)) return null;
            var mask = new bool[count];
            int n = 0;
            if (headWeight != null)
            {
                for (int i = 0; i < count; i++)
                {
                    if (headWeight[canon[i]] < k_HeadWeightMin) continue;
                    mask[i] = true; n++;
                    float y = position[canon[i]].y;
                    if (y > top) top = y; if (y < bottom) bottom = y;
                }
            }
            else
            {
                int S = k_Slices;
                var minX = new float[S]; var maxX = new float[S]; var minZ = new float[S]; var maxZ = new float[S];
                for (int s = 0; s < S; s++) { minX[s] = float.PositiveInfinity; maxX[s] = float.NegativeInfinity; minZ[s] = float.PositiveInfinity; maxZ[s] = float.NegativeInfinity; }
                for (int i = 0; i < count; i++)
                {
                    Vector3 p = position[canon[i]];
                    int s = Mathf.Min(S - 1, (int)Mathf.Floor((maxY - p.y) / height * S));
                    if (p.x < minX[s]) minX[s] = p.x; if (p.x > maxX[s]) maxX[s] = p.x;
                    if (p.z < minZ[s]) minZ[s] = p.z; if (p.z > maxZ[s]) maxZ[s] = p.z;
                }
                var width = new float[S];
                for (int s = 0; s < S; s++) width[s] = maxX[s] > minX[s] ? Mathf.Max(maxX[s] - minX[s], maxZ[s] - minZ[s]) : 0f;
                int sMin = (int)Math.Ceiling(k_HeadMinShare * S), sMax = (int)Math.Floor(k_HeadMaxShare * S);
                int widest = 0, neck = -1;
                for (int s = 1; s < sMax; s++)
                {
                    if (width[s] > width[widest]) widest = s;
                    if (s < sMin || s <= widest) continue;
                    if (width[s] > k_NeckMaxShare * width[widest]) continue;
                    float below = 0f;
                    for (int k = s + 1; k < Mathf.Min(S, s + (int)Math.Ceiling(0.12 * S)); k++) below = Mathf.Max(below, width[k]);
                    if (below >= k_ShoulderMinGrow * width[s] && width[s] <= width[s - 1] && (s + 1 >= S || width[s] <= width[s + 1])) { neck = s; break; }
                }
                float headShare = neck >= 0 ? (float)neck / S : k_HeadFallbackShare;
                bottom = maxY - headShare * height;
                top = maxY;
                for (int i = 0; i < count; i++) { if (position[canon[i]].y < bottom) continue; mask[i] = true; n++; }
            }
            if (n < 50 || !(top > bottom)) return null;
            return mask;
        }

        static int[] Components(bool[] inSet, Adjacency adj, out int[] sizes)
        {
            int count = inSet.Length;
            var id = new int[count];
            var sizeList = new List<int> { 0 };
            var queue = new int[count];
            for (int seed = 0; seed < count; seed++)
            {
                if (!inSet[seed] || id[seed] != 0) continue;
                int c = sizeList.Count;
                int head = 0, tail = 0;
                queue[tail++] = seed;
                id[seed] = c;
                int size = 0;
                while (head < tail)
                {
                    int v = queue[head++];
                    size++;
                    for (int k = adj.start[v]; k < adj.start[v + 1]; k++)
                    {
                        int w = adj.list[k];
                        if (!inSet[w] || id[w] != 0) continue;
                        id[w] = c;
                        queue[tail++] = w;
                    }
                }
                sizeList.Add(size);
            }
            sizes = sizeList.ToArray();
            return id;
        }

        static bool Solve6(double[] a, double[] b)
        {
            const int n = 6;
            for (int col = 0; col < n; col++)
            {
                int pivot = col;
                for (int r = col + 1; r < n; r++) if (Math.Abs(a[r * n + col]) > Math.Abs(a[pivot * n + col])) pivot = r;
                if (Math.Abs(a[pivot * n + col]) < 1e-18) return false;
                if (pivot != col)
                {
                    for (int c = 0; c < n; c++) { double t = a[col * n + c]; a[col * n + c] = a[pivot * n + c]; a[pivot * n + c] = t; }
                    double tb = b[col]; b[col] = b[pivot]; b[pivot] = tb;
                }
                for (int r = col + 1; r < n; r++)
                {
                    double f = a[r * n + col] / a[col * n + col];
                    if (f == 0) continue;
                    for (int c = col; c < n; c++) a[r * n + c] -= f * a[col * n + c];
                    b[r] -= f * b[col];
                }
            }
            for (int r = n - 1; r >= 0; r--)
            {
                double s = b[r];
                for (int c = r + 1; c < n; c++) s -= a[r * n + c] * b[c];
                b[r] = s / a[r * n + r];
            }
            return true;
        }

        /// <summary>Dirichlet problem on the graph Laplacian, solved by conjugate gradients.</summary>
        static float[] SolveLaplace(List<int> nodes, int[] slot, Adjacency adj, Func<int, bool> counts, Func<int, float> fixedValue, float scale)
        {
            int n = nodes.Count;
            for (int i = 0; i < n; i++) slot[nodes[i]] = i;
            var deg = new float[n];
            var rowStart = new int[n + 1];
            var cols = new List<int>();
            var b = new float[n];
            for (int i = 0; i < n; i++)
            {
                int v = nodes[i];
                int d = 0;
                for (int k = adj.start[v]; k < adj.start[v + 1]; k++)
                {
                    int w = adj.list[k];
                    int s = slot[w];
                    if (s >= 0) { cols.Add(s); d++; }
                    else if (counts(w)) { d++; b[i] += fixedValue(w); }
                }
                deg[i] = d;
                rowStart[i + 1] = cols.Count;
            }
            int[] col = cols.ToArray();
            var x = new float[n];
            var r = (float[])b.Clone(); var p = (float[])b.Clone(); var ap = new float[n];
            Action<float[], float[]> apply = (pv, o) =>
            {
                for (int i = 0; i < n; i++)
                {
                    float acc = deg[i] * pv[i];
                    for (int k = rowStart[i]; k < rowStart[i + 1]; k++) acc -= pv[col[k]];
                    o[i] = acc;
                }
            };
            float rr = 0f;
            for (int i = 0; i < n; i++) rr += r[i] * r[i];
            float tol = (k_FairTolerance * scale) * (k_FairTolerance * scale) * Mathf.Max(1, n);
            int maxIter = Mathf.Min(k_FairMaxIterations, 3 * n + 10);
            for (int it = 0; it < maxIter; it++)
            {
                if (rr <= tol) break;
                apply(p, ap);
                float pap = 0f;
                for (int i = 0; i < n; i++) pap += p[i] * ap[i];
                float alpha = pap > 0f ? rr / pap : 0f;
                float rrNew = 0f;
                for (int i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * ap[i]; rrNew += r[i] * r[i]; }
                float beta = rr > 0f ? rrNew / rr : 0f;
                for (int i = 0; i < n; i++) p[i] = r[i] + beta * p[i];
                rr = rrNew;
            }
            for (int i = 0; i < n; i++) slot[nodes[i]] = -1;
            return x;
        }
    }
}
