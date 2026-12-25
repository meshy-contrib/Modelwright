// Stride phase of walk and run loops, used to switch between them in step. Port of the app's gaitPhase.ts.
using System.Collections.Generic;
using UnityEngine;

namespace Modelwright.Bridge
{
    /// <summary>The anchor is mid-stance of foot A: the moment A's lead over B along the facing falls through its mean.
    /// Loops are comparable when they are read with the same two feet.</summary>
    public struct GaitPhase
    {
        public const int Samples = 60;

        /// <summary>Seconds into the clip.</summary>
        public float anchor;
        public int strides;
        public float duration;

        /// <summary>False when the feet swing apart by less than `minSwing`. Restores all transforms.</summary>
        public static bool Read(AnimationClip clip, GameObject target, Transform frame, Transform a, Transform b, float minSwing, Vector3 axis, out GaitPhase phase)
        {
            phase = default;
            if (clip == null || target == null || frame == null || a == null || b == null || !(clip.length > 0f)) return false;
            Transform[] all = target.GetComponentsInChildren<Transform>(true);
            var pos = new Vector3[all.Length];
            var rot = new Quaternion[all.Length];
            var scl = new Vector3[all.Length];
            for (int i = 0; i < all.Length; i++) { pos[i] = all[i].localPosition; rot[i] = all[i].localRotation; scl[i] = all[i].localScale; }
            Vector3 fp = frame.localPosition;
            Quaternion fr = frame.localRotation;
            var ahead = new float[Samples];
            for (int s = 0; s < Samples; s++)
            {
                clip.SampleAnimation(target, clip.length * s / Samples);
                ahead[s] = Vector3.Dot(frame.InverseTransformPoint(a.position) - frame.InverseTransformPoint(b.position), axis);
            }
            for (int i = 0; i < all.Length; i++) { all[i].localPosition = pos[i]; all[i].localRotation = rot[i]; all[i].localScale = scl[i]; }
            frame.localPosition = fp;
            frame.localRotation = fr;
            return Of(ahead, clip.length, minSwing, out phase);
        }

        /// <summary>`ahead` holds A's lead over B, evenly sampled over one loop.</summary>
        public static bool Of(IList<float> ahead, float duration, float minSwing, out GaitPhase phase)
        {
            phase = default;
            int n = ahead.Count;
            if (n < 4) return false;
            float lo = float.MaxValue, hi = float.MinValue, sum = 0f;
            for (int i = 0; i < n; i++) { sum += ahead[i]; lo = Mathf.Min(lo, ahead[i]); hi = Mathf.Max(hi, ahead[i]); }
            if (!(hi - lo >= minSwing)) return false;
            float mean = sum / n;
            int strides = 0;
            float anchor = -1f;
            for (int i = 0; i < n; i++)
            {
                float x = ahead[i] - mean, y = ahead[(i + 1) % n] - mean;
                if (!(x > 0f && y <= 0f)) continue;
                strides++;
                if (anchor < 0f) anchor = (i + x / (x - y)) / n * duration;
            }
            if (strides == 0) return false;
            phase = new GaitPhase { anchor = anchor % duration, strides = strides, duration = duration };
            return true;
        }

        /// <summary>Start time of `to` that is in step half way through the fade. Rate 1 = as authored.</summary>
        public static float Matched(GaitPhase from, float fromTime, GaitPhase to, float fromRate, float toRate, float fade)
        {
            float fromStride = from.duration / from.strides, toStride = to.duration / to.strides;
            float fraction = (fromTime - from.anchor) / fromStride;
            if (fade > 0f && fromRate > 0f && toRate > 0f) fraction -= fade / 2f * (toRate / toStride - fromRate / fromStride);
            return Wrap(to.anchor + Wrap(fraction, 1f) * toStride, to.duration);
        }

        static float Wrap(float x, float period)
        {
            float r = x % period;
            return r < 0f ? r + period : r;
        }
    }
}
