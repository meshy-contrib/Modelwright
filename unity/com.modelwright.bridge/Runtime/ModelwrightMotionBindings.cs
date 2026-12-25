// Data the plugin stores about the states of a generated controller. PlaygroundController reads it.
using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using UnityEngine;

namespace Modelwright.Bridge
{
    [DisallowMultipleComponent]
    [AddComponentMenu("")]
    public sealed class ModelwrightMotionBindings : MonoBehaviour
    {
        [Serializable]
        public struct Entry
        {
            [Tooltip("Name of the animation in its source file.")]
            public string source;
            [Tooltip("The asset the animation came from.")]
            public string sourceFile;
            [Tooltip("The state's name in the base layer of the generated controller.")]
            public string state;
            [Tooltip("Clip the state plays.")]
            public AnimationClip clip;
            [Tooltip("Speed of the clip at rate 1, in the file's scene units per second. 0 = not stated.")]
            public float speed;
            [Tooltip("The controller's float that multiplies this state's speed; empty = none.")]
            public string speedParameter;
        }

        [Tooltip("Controller the entries belong to.")]
        public RuntimeAnimatorController controller;
        [Tooltip("Model instance the speeds are measured in.")]
        public Transform reference;
        [Tooltip("The model's scale inside the prefab when the entries were written (its own and the file's included).")]
        public Vector3 referenceScale = Vector3.one;
        public List<Entry> entries = new List<Entry>();

        /// <summary>1 = speeds are in units of the file's scene per second.</summary>
        public const int CurrentSpeedContract = 1;

        [Tooltip("Unit of the speeds: 1 = scene units of the file per second, 0 = unknown (plugin 0.1.24).")]
        public int speedContract;

        /// <summary>Records without the field read 0, the unit of their speeds is unknown.</summary>
        public bool SpeedsProven => speedContract == CurrentSpeedContract;

        public bool Describes(Animator animator)
        {
            return animator != null && controller != null && animator.runtimeAnimatorController == controller;
        }

        // the words of src/shared/motion/clipWords.ts in the app
        const string k_Idle = "idle|待机|待機|アイドル";
        const string k_Walk = "walk|move|step|走(?![りる行])|(?<!跑)步(?!枪)|歩|ウォー[クキ]";
        const string k_Run = "run(?!k|ch)|sprint|jog|dash|跑|冲刺|走[りる行]|ランニング|ダッシュ";
        const string k_Repeats = "swim|fly|crawl|climb|泳|飞|飛|爬";
        const string k_Loop = "loop|(?<!bi|motor|uni|tri)cycle|循环|ループ";
        const string k_OneShot = @"jump|(?<!hip[\s_-]?|s)hop|leap|跳(?!舞)|ジャンプ"
            + @"|death|dying|(?<![a-z])(die|dead)(?![a-z])|死"
            + @"|(?<![a-z])hit(?![a-z])|hurt|damage|react|flinch|受击|受伤|被击|被弾|ダメージ"
            + @"|(?<![a-z])fir(e|ing)(?![a-z])|(?<![a-z])shoot|(?<![a-z])shot(?![a-z])|recoil|开火|开枪|射(?!手)|発砲"
            + @"|reload|装填|换弹|リロード"
            + @"|slash|stab|attack|punch|kick|swing|melee|strike|combo|攻击|攻撃|砍|劈|斩|斬|(?<!冲)刺(?!客)|拳|踢|パンチ|キック";

        /// <summary>By the clip's name. Such a clip is not used as the standing pose.</summary>
        public static bool IsOneShot(string clipName) => !IsIdle(clipName) && Named(clipName, k_OneShot);

        public static bool IsIdle(string clipName) => Named(clipName, k_Idle);

        public static bool IsWalk(string clipName) => Named(clipName, k_Walk);

        public static bool IsRun(string clipName) => Named(clipName, k_Run);

        /// <summary>By the clip's name, `unknown` for a name that does not tell.</summary>
        public static bool Loops(string clipName, bool unknown)
        {
            return IsIdle(clipName) || Named(clipName, k_Loop)
                || (!IsOneShot(clipName) && (unknown || IsWalk(clipName) || IsRun(clipName) || Named(clipName, k_Repeats)));
        }

        static bool Named(string clipName, string words) => Regex.IsMatch(clipName, words, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        /// <summary>Uniform scale added to the model since the entries were written. lossyScale misses the shear of a
        /// rotated child under a non-uniform parent.</summary>
        public bool TryExtraScale(out float scale)
        {
            scale = 1f;
            if (reference == null) return false;
            if (!UniformScale(reference.localToWorldMatrix, out float now)) return false;
            Vector3 was = referenceScale;
            float wasMean = (was.x + was.y + was.z) / 3f;
            if (!(wasMean > 1e-8f)) return false;
            if (Mathf.Abs(was.x - wasMean) > 1e-3f * wasMean || Mathf.Abs(was.y - wasMean) > 1e-3f * wasMean || Mathf.Abs(was.z - wasMean) > 1e-3f * wasMean) return false;
            float extra = now / wasMean;
            if (!(extra > 1e-6f) || float.IsInfinity(extra)) return false;
            scale = extra;
            return true;
        }

        public static bool UniformScale(Matrix4x4 m, out float scale)
        {
            scale = 0f;
            for (int i = 0; i < 16; i++) if (float.IsNaN(m[i]) || float.IsInfinity(m[i])) return false;
            Vector3 x = m.GetColumn(0), y = m.GetColumn(1), z = m.GetColumn(2);
            float lx = x.magnitude, ly = y.magnitude, lz = z.magnitude;
            if (!(lx > 1e-8f) || !(ly > 1e-8f) || !(lz > 1e-8f)) return false;
            float mean = (lx + ly + lz) / 3f;
            if (Mathf.Abs(lx - mean) > 1e-3f * mean || Mathf.Abs(ly - mean) > 1e-3f * mean || Mathf.Abs(lz - mean) > 1e-3f * mean) return false;
            if (Mathf.Abs(Vector3.Dot(x, y)) > 1e-3f * lx * ly || Mathf.Abs(Vector3.Dot(y, z)) > 1e-3f * ly * lz || Mathf.Abs(Vector3.Dot(z, x)) > 1e-3f * lz * lx) return false;
            if (!(Vector3.Dot(Vector3.Cross(x, y), z) > 0f)) return false;
            scale = mean;
            return true;
        }
    }
}
