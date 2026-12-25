using UnityEngine;

namespace Modelwright.Bridge
{
    [DisallowMultipleComponent]
    [AddComponentMenu("Modelwright/Playground Camera")]
    public sealed class PlaygroundCamera : MonoBehaviour
    {
        [Tooltip("The character to follow.")]
        public Transform target;
        [Tooltip("Where the camera sits, relative to the character (meters).")]
        public Vector3 offset = new Vector3(0f, 1.6f, -3.5f);
        [Tooltip("How high above the character's feet the camera looks (meters).")]
        public float lookHeight = 0.9f;
        [Tooltip("How quickly the camera catches up (per second).")]
        public float smoothing = 6f;

        void LateUpdate()
        {
            if (target == null) return;
            Vector3 wanted = target.position + offset;
            float k = 1f - Mathf.Exp(-smoothing * Time.deltaTime);
            transform.position = Vector3.Lerp(transform.position, wanted, k);
            transform.LookAt(target.position + Vector3.up * lookHeight);
        }
    }
}
