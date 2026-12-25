using UnityEngine;

namespace Modelwright.Bridge
{
    /// <summary>The skirt helpers take position and yaw from the hips, plus a small tilt with the thighs.</summary>
    [DisallowMultipleComponent]
    [AddComponentMenu("Modelwright/Cloth Upright")]
    public sealed class ClothUpright : MonoBehaviour
    {
        [Tooltip("The character root the rest pose was measured against (the prefab root).")]
        public Transform reference;
        [Tooltip("The hips bone of the rig.")]
        public Transform hips;
        [Tooltip("The helper bone the skirt is skinned to; a child of the hips.")]
        public Transform helper;
        [Tooltip("The thigh bones (left, right); their lift tilts the skirt a little when follow > 0.")]
        public Transform[] thighs;
        [Tooltip("Rotation of the hips in reference space at rest (the pose the skirt was authored in).")]
        public Quaternion hipsRest = Quaternion.identity;
        [Tooltip("Per thigh: the direction towards the knee, in that thigh's local space, at rest.")]
        public Vector3[] thighDown;
        [Tooltip("Per thigh: how far the thigh already points forward at rest, in degrees.")]
        public float[] thighRestLift;
        [Range(0f, 1f)]
        [Tooltip("With one helper: how much of the most lifted thigh's forward swing the skirt follows (0 = hangs straight down).")]
        public float follow = 0.3f;
        [Tooltip("The four quarter helpers of the skirt (front-left, front-right, back-left, back-right); children of the hips.")]
        public Transform[] helpers;
        [Tooltip("Per quarter helper: a front quarter (follows its thigh's forward swing) or a back one (its backward swing).")]
        public bool[] helperFront;
        [Tooltip("Per quarter helper: hangs on the left thigh's side (else the right).")]
        public bool[] helperLeft;
        [Range(0f, 1f)]
        [Tooltip("How much of its thigh's forward swing a front quarter follows.")]
        public float followFront = 0.6f;
        [Range(0f, 1f)]
        [Tooltip("How much of its thigh's backward swing a back quarter follows.")]
        public float followBack = 0.3f;
        [Tooltip("Number of vertices skinned to the helper bones.")]
        public int vertices;

        void LateUpdate()
        {
            if (hips == null) return;
            bool quarters = helpers != null && helpers.Length == 4 && helperFront != null && helperFront.Length == 4 && helperLeft != null && helperLeft.Length == 4;
            if (!quarters && helper == null) return;
            Quaternion refRotation = reference != null ? reference.rotation : Quaternion.identity;
            Quaternion refInverse = Quaternion.Inverse(refRotation);
            Quaternion delta = refInverse * hips.rotation * Quaternion.Inverse(hipsRest);
            Vector3 fwd = delta * Vector3.forward;
            Vector3 right = delta * Vector3.right;
            float fwdFlat = fwd.x * fwd.x + fwd.z * fwd.z;
            float rightFlat = right.x * right.x + right.z * right.z;
            float yaw;
            if (fwdFlat >= rightFlat) yaw = fwdFlat > 1e-6f ? Mathf.Atan2(fwd.x, fwd.z) : 0f;
            else yaw = Mathf.Atan2(right.x, right.z) - Mathf.PI * 0.5f;
            Quaternion keep = Quaternion.AngleAxis(yaw * Mathf.Rad2Deg, Vector3.up);

            // forward swing of each thigh since rest, negative = backward
            var lift = new float[2];
            int n = thighs != null && thighDown != null ? Mathf.Min(2, Mathf.Min(thighs.Length, thighDown.Length)) : 0;
            var forward = new Vector3(Mathf.Sin(yaw), 0f, Mathf.Cos(yaw));
            for (int i = 0; i < n; i++)
            {
                Transform thigh = thighs[i];
                if (thigh == null) continue;
                Vector3 down = refInverse * (thigh.rotation * thighDown[i]);
                float l = Mathf.Asin(Mathf.Clamp(Vector3.Dot(down, forward), -1f, 1f)) * Mathf.Rad2Deg;
                if (thighRestLift != null && i < thighRestLift.Length) l -= thighRestLift[i];
                lift[i] = l;
            }

            if (quarters)
            {
                for (int s = 0; s < 4; s++)
                {
                    if (helpers[s] == null) continue;
                    float own = helperLeft[s] ? lift[0] : lift[1];
                    float tilt = helperFront[s] ? followFront * Mathf.Max(0f, own) : -followBack * Mathf.Max(0f, -own);
                    helpers[s].rotation = refRotation * (keep * Quaternion.AngleAxis(-tilt, Vector3.right) * hipsRest);
                }
                return;
            }
            float maxLift = Mathf.Max(0f, Mathf.Max(lift[0], lift[1]));
            if (follow > 0f) keep = keep * Quaternion.AngleAxis(-maxLift * follow, Vector3.right);
            helper.rotation = refRotation * (keep * hipsRest);
        }
    }
}
