// Keeps cross-fades in the playground from pushing the feet into the floor. Port of the app's contactFloor.ts.
using System.Collections.Generic;
using UnityEngine;

namespace Modelwright.Bridge
{
    /// <summary>
    /// `Sample` stores the lowest height of each sole point over a loop. `Lift` gives the offset that keeps every point
    /// above the lower floor of the two states of a cross-fade.
    /// </summary>
    public sealed class ContactFloor
    {
        /// <summary>Largest lift, in heights.</summary>
        public const float MaxLiftShare = 0.03f;
        /// <summary>Lift speed, in heights per second.</summary>
        public const float LiftSpeedShare = 0.3f;
        public const int FloorSamples = 60;
        /// <summary>Cube size of the sole grid, in heights (7 mm at 1.75 m).</summary>
        public const float GridShare = 0.004f;
        /// <summary>Above this the cubes get bigger.</summary>
        public const int MaxPointsPerFoot = 400;
        /// <summary>Limit for lift and pelvis motion together, in heights per second.</summary>
        public const float BodySpeedShare = 0.6f;
        /// <summary>Height of the band that counts as sole, in heights.</summary>
        const float SoleBandShare = 0.012f;

        struct Point
        {
            public int source;
            public Vector3 vertex;
            public BoneWeight weight;
        }

        /// <summary>Bones and bind poses are cached, their getters return a new array on every call.</summary>
        sealed class Source
        {
            public SkinnedMeshRenderer renderer;
            public Mesh mesh;
            public Transform[] bones;
            public Matrix4x4[] bind;
            public int[] used;
            public Matrix4x4[] skin;
        }

        struct Candidate
        {
            public Point point;
            public Vector3 at;
        }

        readonly List<Source> m_Sources = new List<Source>();
        readonly List<Point> m_Points = new List<Point>();
        readonly Transform m_Frame;
        readonly float m_MaxLift;
        readonly Dictionary<int, float[]> m_Floors = new Dictionary<int, float[]>();

        public float MaxSpeed { get; }
        public float BodySpeed { get; }

        public bool Valid
        {
            get
            {
                for (int i = 0; i < m_Sources.Count; i++)
                    if (m_Sources[i].renderer == null || m_Sources[i].renderer.sharedMesh != m_Sources[i].mesh) return false;
                return true;
            }
        }

        ContactFloor(Transform frame, float maxLift, float maxSpeed, float bodySpeed)
        {
            m_Frame = frame;
            m_MaxLift = maxLift;
            MaxSpeed = maxSpeed;
            BodySpeed = bodySpeed;
        }

        /// <summary>Call it in the rest pose. `noSole`: there are foot bones, but not two feet with vertices of their own.</summary>
        public static ContactFloor Build(Transform frame, Animator animator, out bool noSole)
        {
            noSole = false;
            if (frame == null || animator == null) return null;
            bool human;
            List<Transform> feet = FootBones(animator, out human);
            if (feet.Count == 0) return null;
            var candidates = new List<Candidate>[feet.Count];
            for (int f = 0; f < feet.Count; f++) candidates[f] = new List<Candidate>();
            var weighted = new bool[feet.Count];
            var sources = new List<Source>();
            float low = float.MaxValue, high = float.MinValue;
            foreach (SkinnedMeshRenderer smr in animator.GetComponentsInChildren<SkinnedMeshRenderer>(true))
            {
                Mesh mesh = smr.sharedMesh;
                Transform[] bones = smr.bones;
                if (mesh == null || bones == null || bones.Length == 0) continue;
                Vector3[] vertices = mesh.vertices;
                BoneWeight[] weights = mesh.boneWeights;
                if (weights == null || weights.Length != vertices.Length) continue;
                var group = new int[bones.Length];
                bool any = false;
                for (int b = 0; b < bones.Length; b++) { group[b] = FootOf(bones[b], feet, animator.transform); any |= group[b] >= 0; }
                Matrix4x4[] bind = mesh.bindposes;
                var skin = new Matrix4x4[bones.Length];
                Matrix4x4 toFrame = frame.worldToLocalMatrix;
                for (int b = 0; b < skin.Length; b++) skin[b] = bones[b] != null && b < bind.Length ? toFrame * bones[b].localToWorldMatrix * bind[b] : Matrix4x4.zero;
                int source = -1;
                for (int i = 0; i < vertices.Length; i++)
                {
                    BoneWeight w = weights[i];
                    Vector3 at = Cached(skin, w, vertices[i]);
                    low = Mathf.Min(low, at.y);
                    high = Mathf.Max(high, at.y);
                    if (!any) continue;
                    float share;
                    int foot = FootShare(group, w, weighted, out share);
                    if (foot < 0 || share < 0.5f) continue;
                    if (source < 0)
                    {
                        source = sources.Count;
                        sources.Add(new Source { renderer = smr, mesh = mesh, bones = bones, bind = bind });
                    }
                    candidates[foot].Add(new Candidate { point = new Point { source = source, vertex = vertices[i], weight = w }, at = at });
                }
            }
            if (!(high > low)) return null;
            float height = high - low;
            int withSole = 0;
            for (int f = 0; f < feet.Count; f++)
            {
                if (candidates[f].Count > 0) withSole++;
                else if (human || weighted[f]) noSole = true;
            }
            if (withSole < 2) noSole = true;
            if (noSole) return null;
            var floor = new ContactFloor(frame, MaxLiftShare * height, LiftSpeedShare * height, BodySpeedShare * height);
            floor.m_Sources.AddRange(sources);
            for (int f = 0; f < feet.Count; f++) if (candidates[f].Count > 0) Pick(candidates[f], height, floor.m_Points);
            for (int s = 0; s < floor.m_Sources.Count; s++)
            {
                Source src = floor.m_Sources[s];
                var used = new HashSet<int>();
                foreach (Point p in floor.m_Points)
                {
                    if (p.source != s) continue;
                    if (p.weight.weight0 > 0f) used.Add(p.weight.boneIndex0);
                    if (p.weight.weight1 > 0f) used.Add(p.weight.boneIndex1);
                    if (p.weight.weight2 > 0f) used.Add(p.weight.boneIndex2);
                    if (p.weight.weight3 > 0f) used.Add(p.weight.boneIndex3);
                }
                src.used = new int[used.Count];
                used.CopyTo(src.used);
                src.skin = new Matrix4x4[src.bones.Length];
            }
            return floor;
        }

        /// <summary>Lowest vertex of each grid cube in the bottom band of a foot.</summary>
        static void Pick(List<Candidate> all, float height, List<Point> into)
        {
            float bottom = float.MaxValue;
            for (int i = 0; i < all.Count; i++) bottom = Mathf.Min(bottom, all[i].at.y);
            var band = all.FindAll(c => c.at.y <= bottom + SoleBandShare * height);
            float cell = GridShare * height;
            var cubes = new Dictionary<Vector3Int, Candidate>();
            for (int pass = 0; pass < 12; pass++)
            {
                cubes.Clear();
                for (int i = 0; i < band.Count; i++)
                {
                    Candidate c = band[i];
                    var key = new Vector3Int(Mathf.FloorToInt(c.at.x / cell), Mathf.FloorToInt(c.at.y / cell), Mathf.FloorToInt(c.at.z / cell));
                    if (!cubes.TryGetValue(key, out Candidate had) || c.at.y < had.at.y) cubes[key] = c;
                }
                if (cubes.Count <= MaxPointsPerFoot) break;
                cell *= Mathf.Sqrt((float)cubes.Count / MaxPointsPerFoot) * 1.05f;
            }
            foreach (Candidate c in cubes.Values) into.Add(c.point);
        }

        public static List<Transform> FootBones(Animator animator, out bool human)
        {
            var roots = new List<Transform>();
            human = false;
            if (animator.isHuman && animator.avatar != null && animator.avatar.isValid)
            {
                Transform l = animator.GetBoneTransform(HumanBodyBones.LeftFoot), r = animator.GetBoneTransform(HumanBodyBones.RightFoot);
                if (l != null && r != null && l != r)
                {
                    roots.Add(l);
                    roots.Add(r);
                    human = true;
                    return roots;
                }
            }
            Transform top = animator.transform;
            foreach (Transform t in animator.GetComponentsInChildren<Transform>(true))
            {
                if (t == top || !IsFootName(t.name)) continue;
                bool under = false;
                for (Transform p = t.parent; p != null && p != top; p = p.parent) if (IsFootName(p.name)) { under = true; break; }
                if (!under) roots.Add(t);
            }
            return roots;
        }

        static int FootOf(Transform bone, List<Transform> feet, Transform top)
        {
            for (Transform t = bone; t != null; t = t.parent)
            {
                int f = feet.IndexOf(t);
                if (f >= 0) return f;
                if (t == top) break;
            }
            return -1;
        }

        static int FootShare(int[] group, BoneWeight w, bool[] weighted, out float share)
        {
            int g0 = Group(group, w.boneIndex0, w.weight0, weighted), g1 = Group(group, w.boneIndex1, w.weight1, weighted);
            int g2 = Group(group, w.boneIndex2, w.weight2, weighted), g3 = Group(group, w.boneIndex3, w.weight3, weighted);
            int best = -1;
            share = 0f;
            for (int k = 0; k < 4; k++)
            {
                int g = k == 0 ? g0 : k == 1 ? g1 : k == 2 ? g2 : g3;
                if (g < 0) continue;
                float s = (g0 == g ? w.weight0 : 0f) + (g1 == g ? w.weight1 : 0f) + (g2 == g ? w.weight2 : 0f) + (g3 == g ? w.weight3 : 0f);
                if (s > share) { share = s; best = g; }
            }
            return best;
        }

        static int Group(int[] group, int index, float weight, bool[] weighted)
        {
            if (!(weight > 0f) || index < 0 || index >= group.Length || group[index] < 0) return -1;
            weighted[group[index]] = true;
            return group[index];
        }

        /// <summary>foot, feet, ankle, toe or toes as a whole word (LeftFoot, foot_l, Bip001 L Foot).</summary>
        public static bool IsFootName(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            int start = -1;
            for (int i = 0; i <= name.Length; i++)
            {
                bool letter = i < name.Length && char.IsLetter(name[i]);
                if (!letter)
                {
                    if (start >= 0 && FootWord(name, start, i)) return true;
                    start = -1;
                    continue;
                }
                if (start < 0) { start = i; continue; }
                char prev = name[i - 1], c = name[i];
                bool split = (char.IsLower(prev) && char.IsUpper(c)) || (char.IsUpper(prev) && char.IsUpper(c) && i + 1 < name.Length && char.IsLower(name[i + 1]));
                if (split)
                {
                    if (FootWord(name, start, i)) return true;
                    start = i;
                }
            }
            return false;
        }

        static bool FootWord(string name, int start, int end)
        {
            string w = name.Substring(start, end - start).ToLowerInvariant();
            return w == "foot" || w == "feet" || w == "ankle" || w == "toe" || w == "toes";
        }

        static Vector3 Cached(Matrix4x4[] skin, BoneWeight w, Vector3 v)
        {
            Vector3 at = Vector3.zero;
            if (w.weight0 > 0f && w.boneIndex0 < skin.Length) at += skin[w.boneIndex0].MultiplyPoint3x4(v) * w.weight0;
            if (w.weight1 > 0f && w.boneIndex1 < skin.Length) at += skin[w.boneIndex1].MultiplyPoint3x4(v) * w.weight1;
            if (w.weight2 > 0f && w.boneIndex2 < skin.Length) at += skin[w.boneIndex2].MultiplyPoint3x4(v) * w.weight2;
            if (w.weight3 > 0f && w.boneIndex3 < skin.Length) at += skin[w.boneIndex3].MultiplyPoint3x4(v) * w.weight3;
            return at;
        }

        void Refresh()
        {
            Matrix4x4 toFrame = m_Frame.worldToLocalMatrix;
            for (int s = 0; s < m_Sources.Count; s++)
            {
                Source src = m_Sources[s];
                for (int u = 0; u < src.used.Length; u++)
                {
                    int b = src.used[u];
                    src.skin[b] = b >= 0 && b < src.bones.Length && b < src.bind.Length && src.bones[b] != null ? toFrame * src.bones[b].localToWorldMatrix * src.bind[b] : Matrix4x4.zero;
                }
            }
        }

        Vector3 Local(Point p) => Cached(m_Sources[p.source].skin, p.weight, p.vertex);

        /// <summary>Leaves the bones in the last sampled pose, so call it before the Animator runs.</summary>
        public void Sample(AnimationClip clip, GameObject target, int key)
        {
            if (clip == null || target == null || m_Points.Count == 0 || !(clip.length > 0f)) return;
            Transform t = target.transform;
            Vector3 tp = t.localPosition, fp = m_Frame.localPosition;
            Quaternion tr = t.localRotation, fr = m_Frame.localRotation;
            var floor = new float[m_Points.Count];
            for (int i = 0; i < floor.Length; i++) floor[i] = float.MaxValue;
            for (int s = 0; s < FloorSamples; s++)
            {
                clip.SampleAnimation(target, clip.length * s / FloorSamples);
                Refresh();
                for (int i = 0; i < m_Points.Count; i++) floor[i] = Mathf.Min(floor[i], Local(m_Points[i]).y);
            }
            t.localPosition = tp;
            t.localRotation = tr;
            m_Frame.localPosition = fp;
            m_Frame.localRotation = fr;
            m_Floors[key] = floor;
        }

        public float Lift(int a, int b)
        {
            if (!m_Floors.TryGetValue(a, out float[] fa) || !m_Floors.TryGetValue(b, out float[] fb) || !Valid) return 0f;
            Refresh();
            float lift = 0f;
            for (int i = 0; i < m_Points.Count; i++) lift = Mathf.Max(lift, Mathf.Min(fa[i], fb[i]) - Local(m_Points[i]).y);
            return Mathf.Clamp(lift, 0f, m_MaxLift);
        }
    }
}
