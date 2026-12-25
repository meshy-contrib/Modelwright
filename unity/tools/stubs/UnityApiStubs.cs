// Signatures of the Unity API that com.modelwright.bridge uses, for compiling it without Unity (check-compile.ps1).
// Written by hand from the public declarations in Unity's reference source and docs. Bodies throw.
#pragma warning disable 0067, 0649, 0626, 0169, 0414
using System;
using System.Collections.Generic;

namespace UnityEngine
{
    public enum HideFlags { None = 0, HideAndDontSave = 61 }
    public enum SystemLanguage { Chinese, ChineseSimplified, ChineseTraditional, English, Japanese, Unknown }
    public enum TextureFormat { RGBA32 = 4 }
    public enum TextureWrapMode { Repeat = 0, Clamp = 1 }
    public enum ScaleMode { StretchToFill, ScaleAndCrop, ScaleToFit }
    public enum EventType { MouseDown, MouseUp, Repaint, Layout }
    public enum ColorSpace { Uninitialized = -1, Gamma = 0, Linear = 1 }
    public enum MeshTopology { Triangles = 0, Quads = 2, Lines = 3, LineStrip = 4, Points = 5 }
    [Flags] public enum MaterialGlobalIlluminationFlags { None = 0, RealtimeEmissive = 1, BakedEmissive = 2, EmissiveIsBlack = 4, AnyEmissive = 3 }

    public struct Vector2
    {
        public float x, y;
        public Vector2(float x, float y) { this.x = x; this.y = y; }
        public static Vector2 zero { get { return default(Vector2); } }
        public float sqrMagnitude { get { throw null; } }
        public float magnitude { get { throw null; } }
        public Vector2 normalized { get { throw null; } }
    }
    public struct Vector3
    {
        public float x, y, z;
        public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public static Vector3 zero { get { return default(Vector3); } }
        public static Vector3 one { get { return new Vector3(1, 1, 1); } }
        public static Vector3 up { get { return new Vector3(0, 1, 0); } }
        public static Vector3 down { get { throw null; } }
        public static Vector3 forward { get { return new Vector3(0, 0, 1); } }
        public static Vector3 right { get { return new Vector3(1, 0, 0); } }
        public static Vector3 Lerp(Vector3 a, Vector3 b, float t) { throw null; }
        public float magnitude { get { throw null; } }
        public float sqrMagnitude { get { throw null; } }
        public Vector3 normalized { get { throw null; } }
        public void Normalize() { }
        public static float Dot(Vector3 a, Vector3 b) { throw null; }
        public static Vector3 Cross(Vector3 a, Vector3 b) { throw null; }
        public static Vector3 Min(Vector3 a, Vector3 b) { throw null; }
        public static Vector3 Max(Vector3 a, Vector3 b) { throw null; }
        public static Vector3 operator +(Vector3 a, Vector3 b) { throw null; }
        public static Vector3 operator -(Vector3 a, Vector3 b) { throw null; }
        public static Vector3 operator -(Vector3 a) { throw null; }
        public static Vector3 operator *(Vector3 a, float d) { throw null; }
        public static Vector3 operator *(float d, Vector3 a) { throw null; }
        public static Vector3 operator /(Vector3 a, float d) { throw null; }
    }
    public struct Quaternion
    {
        public float x, y, z, w;
        public Quaternion(float x, float y, float z, float w) { this.x = x; this.y = y; this.z = z; this.w = w; }
        public static Quaternion identity { get { throw null; } }
        public static Quaternion Inverse(Quaternion rotation) { throw null; }
        public static float Angle(Quaternion a, Quaternion b) { throw null; }
        public static Quaternion LookRotation(Vector3 forward, Vector3 upwards) { throw null; }
        public static Quaternion RotateTowards(Quaternion from, Quaternion to, float maxDegreesDelta) { throw null; }
        public static Quaternion AngleAxis(float angle, Vector3 axis) { throw null; }
        public static float Dot(Quaternion a, Quaternion b) { throw null; }
        public static Quaternion operator *(Quaternion lhs, Quaternion rhs) { throw null; }
        public static Vector3 operator *(Quaternion rotation, Vector3 point) { throw null; }
    }
    public struct Vector4
    {
        public float x, y, z, w;
        public static implicit operator Vector3(Vector4 v) { throw null; }
    }
    public struct Matrix4x4
    {
        public float m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23, m30, m31, m32, m33;
        public Quaternion rotation { get { throw null; } }
        public static Matrix4x4 identity { get { throw null; } }
        public static Matrix4x4 zero { get { throw null; } }
        public float this[int index] { get { throw null; } set { } }
        public Vector4 GetColumn(int index) { throw null; }
        public Vector3 MultiplyPoint3x4(Vector3 point) { throw null; }
        public static Matrix4x4 operator *(Matrix4x4 lhs, Matrix4x4 rhs) { throw null; }
    }
    public struct BoneWeight
    {
        public int boneIndex0 { get; set; } public int boneIndex1 { get; set; } public int boneIndex2 { get; set; } public int boneIndex3 { get; set; }
        public float weight0 { get; set; } public float weight1 { get; set; } public float weight2 { get; set; } public float weight3 { get; set; }
    }
    public struct Color
    {
        public float r, g, b, a;
        public Color(float r, float g, float b) { this.r = r; this.g = g; this.b = b; a = 1f; }
        public Color(float r, float g, float b, float a) { this.r = r; this.g = g; this.b = b; this.a = a; }
        public static Color white { get { return new Color(1, 1, 1, 1); } }
        public static Color black { get { return new Color(0, 0, 0, 1); } }
        public float maxColorComponent { get { return Math.Max(r, Math.Max(g, b)); } }
        public Color linear { get { throw null; } }
        public Color gamma { get { throw null; } }
        public static Color operator *(Color c, float f) { return new Color(c.r * f, c.g * f, c.b * f, c.a * f); }
    }
    public struct Rect
    {
        // properties in Unity, `ref r.x` does not compile
        public Rect(float x, float y, float width, float height) { throw null; }
        public float x { get { throw null; } set { } }
        public float y { get { throw null; } set { } }
        public float width { get { throw null; } set { } }
        public float height { get { throw null; } set { } }
        public float yMax { get { throw null; } set { } }
        public bool Contains(Vector2 point) { throw null; }
    }
    public struct Bounds
    {
        public Bounds(Vector3 center, Vector3 size) { throw null; }
        public Vector3 center { get { throw null; } set { } }
        public Vector3 size { get { throw null; } set { } }
        public Vector3 extents { get { throw null; } set { } }
        public Vector3 min { get { throw null; } set { } }
        public Vector3 max { get { throw null; } set { } }
        public bool Contains(Vector3 point) { throw null; }
        public void Encapsulate(Bounds bounds) { }
    }
    public static class Mathf
    {
        public const float PI = 3.14159274f;
        public const float Rad2Deg = 57.29578f;
        public const float Deg2Rad = 0.0174532924f;
        public static float Max(float a, float b) { throw null; }
        public static float Max(params float[] values) { throw null; }
        public static int Max(int a, int b) { throw null; }
        public static float Min(float a, float b) { throw null; }
        public static int Min(int a, int b) { throw null; }
        public static float Abs(float f) { throw null; }
        public static float Sqrt(float f) { throw null; }
        public static float Floor(float f) { throw null; }
        public static float Sin(float f) { throw null; }
        public static float Cos(float f) { throw null; }
        public static float Asin(float f) { throw null; }
        public static float Atan2(float y, float x) { throw null; }
        public static float Clamp01(float v) { throw null; }
        public static float Exp(float power) { throw null; }
        public static float Clamp(float value, float min, float max) { throw null; }
        public static int Clamp(int value, int min, int max) { throw null; }
        public static float Pow(float f, float p) { throw null; }
        public static int FloorToInt(float f) { throw null; }
        public static bool Approximately(float a, float b) { throw null; }
        public static float Sign(float f) { throw null; }
    }
    public struct Vector3Int : IEquatable<Vector3Int>
    {
        public Vector3Int(int x, int y, int z) { throw null; }
        public int x { get { throw null; } set { } }
        public int y { get { throw null; } set { } }
        public int z { get { throw null; } set { } }
        public bool Equals(Vector3Int other) { throw null; }
    }
    public static class Screen
    {
        public static int width { get { throw null; } }
        public static int height { get { throw null; } }
    }
    [AttributeUsage(AttributeTargets.Field)] public sealed class SerializeField : Attribute { }
    [AttributeUsage(AttributeTargets.Field)] public sealed class HideInInspector : Attribute { }
    [AttributeUsage(AttributeTargets.Field)] public sealed class TooltipAttribute : Attribute { public TooltipAttribute(string tooltip) { } }
    [AttributeUsage(AttributeTargets.Field)] public sealed class RangeAttribute : Attribute { public RangeAttribute(float min, float max) { } }
    [AttributeUsage(AttributeTargets.Class)] public sealed class DisallowMultipleComponent : Attribute { }
    [AttributeUsage(AttributeTargets.Class)] public sealed class AddComponentMenu : Attribute { public AddComponentMenu(string menuName) { } }
    [AttributeUsage(AttributeTargets.Class)] public sealed class HelpURLAttribute : Attribute { public HelpURLAttribute(string url) { } }
    public static class Debug
    {
        public static void Log(object message) { }
        public static void LogWarning(object message) { }
        public static void LogException(Exception e) { }
    }
    public static class Application
    {
        public static string unityVersion { get { throw null; } }
        public static string dataPath { get { throw null; } }
        public static bool isBatchMode { get { throw null; } }
        public static bool isPlaying { get { throw null; } }
        public static SystemLanguage systemLanguage { get { throw null; } }
    }
    public static class JsonUtility
    {
        public static T FromJson<T>(string json) { throw null; }
        public static string ToJson(object obj) { throw null; }
    }

    public class Object
    {
        public string name { get; set; }
        public HideFlags hideFlags { get; set; }
        public static void DestroyImmediate(Object obj) { }
        public static T Instantiate<T>(T original) where T : Object { throw null; }
        public static implicit operator bool(Object exists) { throw null; }
        public static bool operator ==(Object a, Object b) { throw null; }
        public static bool operator !=(Object a, Object b) { throw null; }
        public override bool Equals(object other) { throw null; }
        public override int GetHashCode() { throw null; }
    }
    public class ScriptableObject : Object { }
    public class Component : Object
    {
        public GameObject gameObject { get { throw null; } }
        public Transform transform { get { throw null; } }
        public T GetComponent<T>() { throw null; }
        public T GetComponentInChildren<T>(bool includeInactive) { throw null; }
        public T[] GetComponentsInChildren<T>(bool includeInactive) { throw null; }
        public T GetComponentInParent<T>() { throw null; }
        public Component[] GetComponents(System.Type type) { throw null; }
    }
    public class Behaviour : Component { public bool enabled { get; set; } }
    public class MonoBehaviour : Behaviour { }
    public class Transform : Component
    {
        public Transform parent { get { throw null; } }
        public int childCount { get { throw null; } }
        public Vector3 position { get; set; }
        public Vector3 localPosition { get; set; }
        public Vector3 localEulerAngles { get; set; }
        public Vector3 localScale { get; set; }
        public Vector3 lossyScale { get { throw null; } }
        public Quaternion rotation { get; set; }
        public Quaternion localRotation { get; set; }
        public Transform root { get { throw null; } }
        public void LookAt(Vector3 worldPosition) { }
        public Matrix4x4 localToWorldMatrix { get { throw null; } }
        public Matrix4x4 worldToLocalMatrix { get { throw null; } }
        public void SetParent(Transform parent, bool worldPositionStays) { }
        public Transform Find(string n) { throw null; }
        public Transform GetChild(int index) { throw null; }
        public bool IsChildOf(Transform parent) { throw null; }
        public Vector3 TransformPoint(Vector3 position) { throw null; }
        public Vector3 InverseTransformPoint(Vector3 position) { throw null; }
        public Vector3 TransformVector(Vector3 vector) { throw null; }
        public Vector3 InverseTransformVector(Vector3 vector) { throw null; }
    }
    public class GameObject : Object
    {
        public GameObject(string name) { }
        public bool activeInHierarchy { get { throw null; } }
        public Transform transform { get { throw null; } }
        public SceneManagement.Scene scene { get { throw null; } }
        public T GetComponent<T>() { throw null; }
        public T AddComponent<T>() where T : Component { throw null; }
        public T GetComponentInChildren<T>(bool includeInactive) { throw null; }
        public T[] GetComponentsInChildren<T>(bool includeInactive) { throw null; }
        public static GameObject Find(string name) { throw null; }
        public static GameObject CreatePrimitive(PrimitiveType type) { throw null; }
    }
    public enum PrimitiveType { Sphere = 0, Capsule = 1, Cylinder = 2, Cube = 3, Plane = 4, Quad = 5 }
    public static class Time { public static float deltaTime { get { throw null; } } public static float unscaledDeltaTime { get { throw null; } } public static float fixedDeltaTime { get { throw null; } } public static float time { get { throw null; } } }
    public enum KeyCode { None = 0, LeftShift = 304, RightShift = 303 }
    public static class Input
    {
        public static float GetAxisRaw(string axisName) { throw null; }
        public static float GetAxis(string axisName) { throw null; }
        public static bool GetKey(KeyCode key) { throw null; }
    }
    public class Camera : Behaviour { public static Camera main { get { throw null; } } }
    public class Mesh : Object
    {
        public int vertexCount { get { throw null; } }
        public int subMeshCount { get { throw null; } }
        public bool isReadable { get { throw null; } }
        public uint GetIndexCount(int submesh) { throw null; }
        public MeshTopology GetTopology(int submesh) { throw null; }
        public Vector3[] vertices { get; set; }
        public Vector3[] normals { get; set; }
        public Vector2[] uv { get; set; }
        public int[] triangles { get; set; }
        public int[] GetTriangles(int submesh) { throw null; }
        public BoneWeight[] boneWeights { get; set; }
        public Matrix4x4[] bindposes { get; set; }
        public Bounds bounds { get; set; }
        public void RecalculateBounds() { }
    }
    public class MeshFilter : Component { public Mesh sharedMesh { get; set; } }
    public class Renderer : Component { public bool enabled { get; set; } public Material[] sharedMaterials { get; set; } public Bounds bounds { get { throw null; } } }
    public class MeshRenderer : Renderer { }
    public class SkinnedMeshRenderer : Renderer { public Mesh sharedMesh { get; set; } public Transform[] bones { get; set; } }
    public struct LOD
    {
        public float screenRelativeTransitionHeight; public float fadeTransitionWidth; public Renderer[] renderers;
        public LOD(float screenRelativeTransitionHeight, Renderer[] renderers) { this.screenRelativeTransitionHeight = screenRelativeTransitionHeight; this.renderers = renderers; fadeTransitionWidth = 0; }
    }
    public class LODGroup : Component { public bool enabled { get; set; } public LOD[] GetLODs() { throw null; } public void SetLODs(LOD[] lods) { } public void RecalculateBounds() { } }
    public class Collider : Component { }

    public struct RaycastHit
    {
        public Collider collider { get { throw null; } }
        public Vector3 point { get { throw null; } set { } }
    }
    public enum QueryTriggerInteraction { UseGlobal = 0, Ignore = 1, Collide = 2 }
    public class Physics
    {
        public const int DefaultRaycastLayers = ~(1 << 2);
        public static void SyncTransforms() { }
    }
    public struct PhysicsScene
    {
        public int Raycast(Vector3 origin, Vector3 direction, RaycastHit[] raycastHits, float maxDistance = float.PositiveInfinity,
            int layerMask = Physics.DefaultRaycastLayers, QueryTriggerInteraction queryTriggerInteraction = QueryTriggerInteraction.UseGlobal) { throw null; }
    }
    public static class PhysicsSceneExtensions
    {
        public static PhysicsScene GetPhysicsScene(this SceneManagement.Scene scene) { throw null; }
    }
    public class BoxCollider : Collider { public Vector3 center { get; set; } public Vector3 size { get; set; } }
    public class CapsuleCollider : Collider { public Vector3 center { get; set; } public float radius { get; set; } public float height { get; set; } public int direction { get; set; } }
    public class SphereCollider : Collider { public Vector3 center { get; set; } public float radius { get; set; } }
    public class MeshCollider : Collider { public Mesh sharedMesh { get; set; } public bool convex { get; set; } }
    public struct HumanLimit { public Vector3 min; public Vector3 max; public Vector3 center; public float axisLength; public bool useDefaultValues; }
    public struct HumanBone { public string boneName; public string humanName; public HumanLimit limit; }
    public struct SkeletonBone { public string name; public Vector3 position; public Quaternion rotation; public Vector3 scale; }
    public struct HumanDescription
    {
        public HumanBone[] human;
        public SkeletonBone[] skeleton;
        public float upperArmTwist; public float lowerArmTwist; public float upperLegTwist; public float lowerLegTwist;
        public float armStretch; public float legStretch; public float feetSpacing; public bool hasTranslationDoF;
    }
    public class Avatar : Object { public bool isValid { get { throw null; } } public bool isHuman { get { throw null; } } public HumanDescription humanDescription { get { throw null; } } }
    public class RuntimeAnimatorController : Object { public AnimationClip[] animationClips { get { throw null; } } }
    public class Motion : Object { }
    public class AnimationClip : Motion { public bool isLooping { get { throw null; } } public float length { get { throw null; } } public void SampleAnimation(GameObject go, float time) { } }
    public enum AnimatorControllerParameterType { Float = 1, Int = 3, Bool = 4, Trigger = 9 }
    public class AnimatorControllerParameter { public string name { get; set; } public AnimatorControllerParameterType type { get; set; } public float defaultFloat { get; set; } public int nameHash { get { throw null; } } }
    public struct AnimatorTransitionInfo { public float normalizedTime { get { throw null; } } }
    public struct AnimatorStateInfo { public int fullPathHash { get { throw null; } } public int shortNameHash { get { throw null; } } public float normalizedTime { get { throw null; } } public float speed { get { throw null; } } public float speedMultiplier { get { throw null; } } }
    public enum HumanBodyBones { Hips = 0, LeftUpperLeg = 1, RightUpperLeg = 2, LeftLowerLeg = 3, RightLowerLeg = 4, LeftFoot = 5, RightFoot = 6, Spine = 7, Chest = 8, Neck = 9, Head = 10, LastBone = 55 }
    public enum AnimatorUpdateMode { Normal = 0, UnscaledTime = 2 }
    public class Animator : Behaviour
    {
        public AnimatorUpdateMode updateMode { get; set; }
        public Avatar avatar { get; set; }
        public RuntimeAnimatorController runtimeAnimatorController { get; set; }
        public bool applyRootMotion { get; set; }
        public void CrossFade(string stateName, float normalizedTransitionDuration) { }
        public bool isHuman { get { throw null; } }
        public Transform GetBoneTransform(HumanBodyBones humanBoneId) { throw null; }
        public static int StringToHash(string name) { throw null; }
        public void CrossFadeInFixedTime(int stateHashName, float fixedTransitionDuration, int layer) { }
        public void CrossFadeInFixedTime(string stateName, float fixedTransitionDuration, int layer) { }
        public void CrossFadeInFixedTime(int stateHashName, float fixedTransitionDuration, int layer, float fixedTimeOffset) { }
        public void CrossFadeInFixedTime(string stateName, float fixedTransitionDuration, int layer, float fixedTimeOffset) { }
        public void SetFloat(string name, float value) { }
        public void SetFloat(int id, float value) { }
        public bool HasState(int layerIndex, int stateID) { throw null; }
        public bool IsInTransition(int layerIndex) { throw null; }
        public AnimatorStateInfo GetCurrentAnimatorStateInfo(int layerIndex) { throw null; }
        public AnimatorStateInfo GetNextAnimatorStateInfo(int layerIndex) { throw null; }
        public AnimatorTransitionInfo GetAnimatorTransitionInfo(int layerIndex) { throw null; }
    }
    public class Shader : Object
    {
        public static Shader Find(string name) { throw null; }
        public bool isSupported { get { throw null; } }
        public int GetPropertyCount() { throw null; }
        public string GetPropertyName(int propertyIndex) { throw null; }
        public UnityEngine.Rendering.ShaderPropertyType GetPropertyType(int propertyIndex) { throw null; }
    }
    public class Texture : Object { }
    public class Texture2D : Texture { public Texture2D(int width, int height, TextureFormat format, bool mipChain) { } public int width { get { throw null; } } public int height { get { throw null; } } public Color GetPixelBilinear(float u, float v) { throw null; } }
    public static class ImageConversion { public static bool LoadImage(this Texture2D tex, byte[] data) { throw null; } }
    public class Material : Object
    {
        public Material(Shader shader) { }
        public Shader shader { get; set; }
        public int renderQueue { get; set; }
        public MaterialGlobalIlluminationFlags globalIlluminationFlags { get; set; }
        public void SetColor(string name, Color value) { }
        public void SetTexture(string name, Texture value) { }
        public void SetFloat(string name, float value) { }
        public void EnableKeyword(string keyword) { }
        public void DisableKeyword(string keyword) { }
        public void SetOverrideTag(string tag, string val) { }
        public Color GetColor(string name) { throw null; }
        public Vector4 GetVector(string name) { throw null; }
        public float GetFloat(string name) { throw null; }
        public int GetInteger(string name) { throw null; }
        public Texture GetTexture(string name) { throw null; }
        public Vector2 GetTextureScale(string name) { throw null; }
        public Vector2 GetTextureOffset(string name) { throw null; }
    }

    public class GUIStyle { }
    public class GUIContent { public GUIContent(string text) { } public static GUIContent none { get { throw null; } } }
    public class GUILayoutOption { }
    public class Event
    {
        public static Event current { get { throw null; } }
        public EventType type { get { throw null; } }
        public Vector2 mousePosition { get { throw null; } }
        public int clickCount { get { throw null; } }
        public void Use() { }
    }
    public static class GUI
    {
        public static Color color { get; set; }
        public static void DrawTexture(Rect position, Texture image, ScaleMode scaleMode) { }
        public static void Label(Rect position, string text, GUIStyle style) { }
        public static void Label(Rect position, string text) { }
        public static void Box(Rect position, GUIContent content) { }
    }
    public static class GUILayout
    {
        public static void Label(string text, params GUILayoutOption[] options) { }
        public static void Label(string text, GUIStyle style, params GUILayoutOption[] options) { }
        public static bool Button(string text, params GUILayoutOption[] options) { throw null; }
        public static bool Button(string text, GUIStyle style, params GUILayoutOption[] options) { throw null; }
        public static int Toolbar(int selected, string[] texts, params GUILayoutOption[] options) { throw null; }
        public static GUILayoutOption Width(float width) { throw null; }
        public static GUILayoutOption MinWidth(float minWidth) { throw null; }
        public static GUILayoutOption ExpandWidth(bool expand) { throw null; }
        public static GUILayoutOption Height(float height) { throw null; }
        public static void FlexibleSpace() { }
    }
    public static class GUILayoutUtility
    {
        public static Rect GetRect(float width, float height, params GUILayoutOption[] options) { throw null; }
    }
}

namespace UnityEngine.Rendering
{
    public enum BlendMode { Zero = 0, One = 1, SrcAlpha = 5, OneMinusSrcAlpha = 10 }
    public enum RenderQueue { Background = 1000, Geometry = 2000, AlphaTest = 2450, Transparent = 3000 }
    public enum ShaderPropertyType { Color = 0, Vector = 1, Float = 2, Range = 3, Texture = 4, Int = 5 }
    public class RenderPipelineAsset : ScriptableObject { }
    public static class GraphicsSettings { public static RenderPipelineAsset currentRenderPipeline { get { throw null; } } }
}

namespace UnityEngine.SceneManagement
{
    public struct Scene
    {
        public string name { get { throw null; } }
        public string path { get { throw null; } }
        public bool isLoaded { get { throw null; } }
        public bool isDirty { get { throw null; } }
        public bool IsValid() { throw null; }
        public GameObject[] GetRootGameObjects() { throw null; }
    }
    // not a static class in Unity
    public class SceneManager
    {
        public static int sceneCount { get { throw null; } }
        public static Scene GetSceneAt(int index) { throw null; }
        public static void MoveGameObjectToScene(GameObject go, Scene scene) { }
    }
}

namespace UnityEditor
{
    using UnityEngine;

    public enum PlayModeStateChange { EnteredEditMode, ExitingEditMode, EnteredPlayMode, ExitingPlayMode }
    public sealed class ActiveEditorTracker
    {
        public static ActiveEditorTracker sharedTracker { get { throw null; } }
        public void ForceRebuild() { }
    }
    public enum MessageType { None, Info, Warning, Error }
    public enum SerializationMode { Mixed = 0, ForceBinary = 1, ForceText = 2 }
    public static class EditorSettings
    {
        public static SerializationMode serializationMode { get { throw null; } set { } }
    }
    public enum SettingsScope { User, Project }
    public enum BuildTarget { StandaloneWindows64 = 19, Android = 13, iOS = 9 }
    [Flags] public enum ImportAssetOptions { Default = 0, ForceUpdate = 1, ForceSynchronousImport = 8, ImportRecursive = 256 }
    [Flags] public enum StaticEditorFlags { ContributeGI = 1, OccluderStatic = 2, BatchingStatic = 4, OccludeeStatic = 16, ReflectionProbeStatic = 64 }

    [AttributeUsage(AttributeTargets.Class)] public class InitializeOnLoadAttribute : Attribute { }
    [AttributeUsage(AttributeTargets.Method)] public class InitializeOnLoadMethodAttribute : Attribute { }
    [AttributeUsage(AttributeTargets.Method, AllowMultiple = true)]
    public sealed class MenuItem : Attribute
    {
        public MenuItem(string itemName) { }
        public MenuItem(string itemName, bool isValidateFunction) { }
        public MenuItem(string itemName, bool isValidateFunction, int priority) { }
    }
    [AttributeUsage(AttributeTargets.Method)] public class SettingsProviderAttribute : Attribute { }
    [AttributeUsage(AttributeTargets.Class)]
    public class FilePathAttribute : Attribute
    {
        public enum Location { PreferencesFolder, ProjectFolder }
        public FilePathAttribute(string relativePath, Location location) { }
    }
    public class ScriptableSingleton<T> : ScriptableObject where T : ScriptableObject
    {
        public static T instance { get { throw null; } }
        protected virtual void Save(bool saveAsText) { }
    }
    public class SettingsProvider
    {
        public SettingsProvider(string path, SettingsScope scopes, IEnumerable<string> keywords = null) { }
        public string label { get; set; }
        public Action<string> guiHandler { get; set; }
    }

    public static class EditorPrefs
    {
        public static string GetString(string key, string defaultValue) { throw null; }
        public static void SetString(string key, string value) { }
        public static int GetInt(string key, int defaultValue) { throw null; }
        public static void SetInt(string key, int value) { }
        public static bool GetBool(string key, bool defaultValue) { throw null; }
        public static void SetBool(string key, bool value) { }
    }
    public static class SessionState
    {
        public static string GetString(string key, string defaultValue) { throw null; }
        public static void SetString(string key, string value) { }
        public static void EraseString(string key) { }
        public static bool GetBool(string key, bool defaultValue) { throw null; }
        public static void SetBool(string key, bool value) { }
    }
    public static class AssemblyReloadEvents
    {
        public delegate void AssemblyReloadCallback();
        public static event AssemblyReloadCallback beforeAssemblyReload;
        public static event AssemblyReloadCallback afterAssemblyReload;
    }
    public static class EditorApplication
    {
        public delegate void CallbackFunction();
        public static CallbackFunction update;
        public static CallbackFunction delayCall;
        public static event Action quitting;
        public static event Action<PlayModeStateChange> playModeStateChanged;
        public static bool isCompiling { get { throw null; } }
        public static bool isUpdating { get { throw null; } }
        public static bool isPlayingOrWillChangePlaymode { get { throw null; } }
        public static double timeSinceStartup { get { throw null; } }
    }
    public static class PlayerSettings { public static ColorSpace colorSpace { get; set; } }
    public static class EditorUserBuildSettings { public static BuildTarget activeBuildTarget { get { throw null; } } }

    public static class EditorStyles
    {
        public static GUIStyle helpBox { get { throw null; } }
        public static GUIStyle miniLabel { get { throw null; } }
        public static GUIStyle miniButton { get { throw null; } }
        public static GUIStyle wordWrappedMiniLabel { get { throw null; } }
        public static GUIStyle toolbar { get { throw null; } }
        public static GUIStyle toolbarButton { get { throw null; } }
        public static GUIStyle toolbarSearchField { get { throw null; } }
    }
    public static class EditorGUI
    {
        public static void BeginChangeCheck() { }
        public static bool EndChangeCheck() { throw null; }
        public static void DrawRect(Rect rect, Color color) { }
        public struct DisabledScope : IDisposable { public DisabledScope(bool disabled) { } public void Dispose() { } }
    }
    public static class EditorGUILayout
    {
        public static string TextField(string label, string text, params GUILayoutOption[] options) { throw null; }
        public static string DelayedTextField(string label, string text, params GUILayoutOption[] options) { throw null; }
        public static string TextField(string text, GUIStyle style, params GUILayoutOption[] options) { throw null; }
        public static bool Toggle(string label, bool value, params GUILayoutOption[] options) { throw null; }
        public static Enum EnumPopup(string label, Enum selected, params GUILayoutOption[] options) { throw null; }
        public static int IntPopup(string label, int selectedValue, string[] displayedOptions, int[] optionValues, params GUILayoutOption[] options) { throw null; }
        public static int Popup(string label, int selectedIndex, string[] displayedOptions, params GUILayoutOption[] options) { throw null; }
        public static float FloatField(string label, float value, params GUILayoutOption[] options) { throw null; }
        public static int IntField(string label, int value, params GUILayoutOption[] options) { throw null; }
        public static void Space() { }
        public static void HelpBox(string message, MessageType type) { }
        public static void LabelField(string label, GUIStyle style, params GUILayoutOption[] options) { }
        public static Vector2 BeginScrollView(Vector2 scrollPosition, params GUILayoutOption[] options) { throw null; }
        public static void EndScrollView() { }
        public class HorizontalScope : IDisposable
        {
            public HorizontalScope(params GUILayoutOption[] options) { }
            public HorizontalScope(GUIStyle style, params GUILayoutOption[] options) { }
            public void Dispose() { }
        }
    }
    public static class EditorGUIUtility { public static void PingObject(Object obj) { } public static string systemCopyBuffer { get; set; } }
    public class AnimationClipSettings { public bool loopTime; }
    public static class AnimationUtility
    {
        public static AnimationClipSettings GetAnimationClipSettings(AnimationClip clip) { throw null; }
        public static void SetAnimationClipSettings(AnimationClip clip, AnimationClipSettings srcClipInfo) { }
    }
    public static class EditorUtility
    {
        public static void SetDirty(Object target) { }
        public static void CopySerialized(Object source, Object dest) { }
        public static bool IsDirty(Object target) { throw null; }
        public static bool DisplayDialog(string title, string message, string ok) { throw null; }
    }
    public class EditorWindow : ScriptableObject
    {
        public static T GetWindow<T>(bool utility, string title, bool focus) where T : EditorWindow { throw null; }
        public Vector2 minSize { get; set; }
        public Rect position { get; set; }
        public void Repaint() { }
        public void ShowNotification(GUIContent notification) { }
    }

    public static class AssetDatabase
    {
        public static void Refresh() { }
        public static void ImportAsset(string path, ImportAssetOptions options) { }
        public static string AssetPathToGUID(string path) { throw null; }
        public static string GUIDToAssetPath(string guid) { throw null; }
        public static string GetAssetPath(Object assetObject) { throw null; }
        public static bool IsAssetImportWorkerProcess() { throw null; }
        public static T LoadAssetAtPath<T>(string assetPath) where T : Object { throw null; }
        public static Object[] LoadAllAssetsAtPath(string assetPath) { throw null; }
        public static Object LoadMainAssetAtPath(string assetPath) { throw null; }
        public static bool IsValidFolder(string path) { throw null; }
        public static string CreateFolder(string parentFolder, string newFolderName) { throw null; }
        public static void CreateAsset(Object asset, string path) { }
        public static bool DeleteAsset(string path) { throw null; }
        public static void SaveAssets() { }
        public static void SaveAssetIfDirty(Object obj) { }
    }

    public class AssetImporter : Object
    {
        public string assetPath { get { throw null; } }
        public string userData { get; set; }
        public static AssetImporter GetAtPath(string path) { throw null; }
        public void SaveAndReimport() { }
    }

    public enum TextureImporterType { Default = 0, NormalMap = 1 }
    public enum TextureImporterAlphaSource { None = 0, FromInput = 1, FromGrayScale = 2 }
    public enum TextureImporterCompression { Uncompressed = 0, Compressed = 1, CompressedHQ = 2, CompressedLQ = 3 }
    public enum TextureImporterShape { Texture2D = 1, TextureCube = 2, Texture2DArray = 4, Texture3D = 8 }
    public class TextureImporter : AssetImporter
    {
        public TextureImporterShape textureShape { get; set; }
        public TextureImporterType textureType { get; set; }
        public bool sRGBTexture { get; set; }
        public bool flipGreenChannel { get; set; }
        public TextureImporterAlphaSource alphaSource { get; set; }
        public bool alphaIsTransparency { get; set; }
        public bool mipmapEnabled { get; set; }
        public TextureWrapMode wrapMode { get; set; }
        public int anisoLevel { get; set; }
        public bool isReadable { get; set; }
        public int maxTextureSize { get; set; }
        public TextureImporterCompression textureCompression { get; set; }
    }

    public enum ModelImporterIndexFormat { Auto = 0, UInt16 = 1, UInt32 = 2 }
    public enum ModelImporterMeshCompression { Off = 0, Low = 1, Medium = 2, High = 3 }
    public enum ModelImporterNormals { Import = 0, Calculate = 1, None = 2 }
    public enum ModelImporterTangents { Import = 0, CalculateLegacy = 1, None = 2, CalculateLegacyWithSplitTangents = 4, CalculateMikk = 3 }
    public enum ModelImporterMaterialImportMode { None = 0, ImportStandard = 1, ImportViaMaterialDescription = 2 }
    public enum ModelImporterMaterialLocation { External = 0, InPrefab = 1 }
    public enum ModelImporterMaterialName { BasedOnTextureName = 0, BasedOnMaterialName = 1, BasedOnModelNameAndMaterialName = 2 }
    public enum ModelImporterAnimationType { None = 0, Legacy = 1, Generic = 2, Human = 3 }
    public enum ModelImporterAvatarSetup { NoAvatar = 0, CreateFromThisModel = 1, CopyFromOther = 2 }
    public sealed class ModelImporterClipAnimation { public string name { get; set; } public bool loopTime { get; set; } }
    public class ModelImporter : AssetImporter
    {
        public float globalScale { get; set; }
        public bool useFileScale { get; set; }
        public bool bakeAxisConversion { get; set; }
        public bool importBlendShapes { get; set; }
        public bool importVisibility { get; set; }
        public bool importCameras { get; set; }
        public bool importLights { get; set; }
        public bool isReadable { get; set; }
        public bool keepQuads { get; set; }
        public bool weldVertices { get; set; }
        public ModelImporterIndexFormat indexFormat { get; set; }
        public bool generateSecondaryUV { get; set; }
        public bool addCollider { get; set; }
        public ModelImporterMeshCompression meshCompression { get; set; }
        public ModelImporterNormals importNormals { get; set; }
        public ModelImporterTangents importTangents { get; set; }
#if UNITY_6000_2_OR_NEWER
        public bool generateMeshLods { get; set; } // exists from 6000.2 only: the stubs are compiled once per define set
#endif
        public ModelImporterMaterialImportMode materialImportMode { get; set; }
        public ModelImporterMaterialLocation materialLocation { get; set; }
        public ModelImporterMaterialName materialName { get; set; }
        public ModelImporterAnimationType animationType { get; set; }
        public ModelImporterAvatarSetup avatarSetup { get; set; }
        public bool autoGenerateAvatarMappingIfUnspecified { get; set; }
        public HumanDescription humanDescription { get; set; }
        public bool importAnimation { get; set; }
        public Avatar sourceAvatar { get; set; }
        public ModelImporterClipAnimation[] defaultClipAnimations { get { throw null; } }
        public ModelImporterClipAnimation[] clipAnimations { get; set; }
    }

    public class AssetPostprocessor
    {
        public string assetPath { get; set; }
        public AssetImporter assetImporter { get { throw null; } }
        public AssetImporters.AssetImportContext context { get { throw null; } }
    }

    public static class PrefabUtility
    {
        public static Object InstantiatePrefab(Object assetComponentOrGameObject) { throw null; }
        public static Object InstantiatePrefab(Object assetComponentOrGameObject, Transform parent) { throw null; }
        public static GameObject SaveAsPrefabAsset(GameObject instanceRoot, string assetPath, out bool success) { throw null; }
        public static TObject GetCorrespondingObjectFromSource<TObject>(TObject componentOrGameObject) where TObject : Object { throw null; }
        public static bool IsAnyPrefabInstanceRoot(GameObject gameObject) { throw null; }
        public static GameObject GetOutermostPrefabInstanceRoot(Object componentOrGameObject) { throw null; }
        public static bool IsPartOfPrefabAsset(Object componentOrGameObject) { throw null; }
        public static bool IsPrefabAssetMissing(Object instanceComponentOrGameObject) { throw null; }
        public static PropertyModification[] GetPropertyModifications(Object targetPrefab) { throw null; }
        public static void SetPropertyModifications(Object targetPrefab, PropertyModification[] modifications) { }
        public struct EditPrefabContentsScope : IDisposable
        {
            public readonly string assetPath;
            public readonly GameObject prefabContentsRoot;
            public EditPrefabContentsScope(string assetPath) { this.assetPath = assetPath; prefabContentsRoot = null; }
            public void Dispose() { }
        }
    }
    public enum SerializedPropertyType { Generic = -1, Integer = 0, Boolean = 1, Float = 2, String = 3, Color = 4, ObjectReference = 5 }
    public class SerializedProperty
    {
        public Object objectReferenceValue { get; set; }
        public bool boolValue { get; set; }
        public SerializedPropertyType propertyType { get { throw null; } }
        public bool Next(bool enterChildren) { throw null; }
    }
    public class SerializedObject
    {
        public SerializedObject(Object obj) { }
        public SerializedProperty FindProperty(string propertyPath) { throw null; }
        public SerializedProperty GetIterator() { throw null; }
        public bool ApplyModifiedPropertiesWithoutUndo() { throw null; }
    }
    public class PropertyModification
    {
        public Object target;
        public string propertyPath;
        public string value;
        public Object objectReference;
    }
    public static class GameObjectUtility
    {
        public static void SetStaticEditorFlags(GameObject go, StaticEditorFlags flags) { }
        public static StaticEditorFlags GetStaticEditorFlags(GameObject go) { throw null; }
        public static void EnsureUniqueNameForSibling(GameObject self) { }
    }
    public static class Undo { public static void RegisterCreatedObjectUndo(Object objectToUndo, string name) { } }
    public static class Selection
    {
        public static Transform activeTransform { get; set; }
        public static GameObject activeGameObject { get; set; }
        public static Object activeObject { get; set; }
    }
    public class SceneView : EditorWindow
    {
        public static SceneView lastActiveSceneView { get { throw null; } }
        public Quaternion rotation { get; set; }
        public Vector3 pivot { get; set; }
        public bool FrameSelected() { throw null; }
    }
}

namespace UnityEditor
{
    // makes an unqualified `PackageInfo` ambiguous with UnityEditor.PackageManager.PackageInfo (CS0104), as in Unity
    [Obsolete("Use UnityEditor.PackageManager.PackageInfo")] public class PackageInfo { }
}

namespace UnityEditorInternal
{
    public partial class InternalEditorUtility
    {
        public static void RepaintAllViews() { }
    }
}

namespace UnityEditor.AssetImporters
{
    public class AssetImportContext { public void DependsOnSourceAsset(string path) { } }
}

namespace UnityEditor.SceneManagement
{
    using UnityEngine;
    using UnityEngine.SceneManagement;
    public enum NewSceneSetup { EmptyScene = 0, DefaultGameObjects = 1 }
    public enum NewSceneMode { Single = 0, Additive = 1 }
    public enum OpenSceneMode { Single = 0, Additive = 1, AdditiveWithoutLoading = 2 }
    public static class EditorSceneManager
    {
        public static Scene GetActiveScene() { throw null; }
        public static bool MarkSceneDirty(Scene scene) { throw null; }
        public static Scene NewScene(NewSceneSetup setup, NewSceneMode mode) { throw null; }
        public static Scene OpenScene(string scenePath, OpenSceneMode mode) { throw null; }
        public static bool SaveScene(Scene scene) { throw null; }
        public static bool SaveScene(Scene scene, string dstScenePath) { throw null; }
        public static bool SaveCurrentModifiedScenesIfUserWantsTo() { throw null; }
        public static Scene NewPreviewScene() { throw null; }
        public static bool ClosePreviewScene(Scene scene) { throw null; }
    }
    public struct StageHandle
    {
        public T[] FindComponentsOfType<T>() where T : Component { throw null; }
    }
    public static class StageUtility
    {
        public static void PlaceGameObjectInCurrentStage(GameObject gameObject) { }
        public static StageHandle GetStageHandle(GameObject gameObject) { throw null; }
    }
    public class PrefabStage : ScriptableObject { public string assetPath { get { throw null; } } public GameObject prefabContentsRoot { get { throw null; } } public UnityEngine.SceneManagement.Scene scene { get { throw null; } } }
    public static class PrefabStageUtility { public static PrefabStage GetCurrentPrefabStage() { throw null; } }
}

namespace UnityEditor.PackageManager
{
    public enum StatusCode { InProgress, Success, Failure }
    public class Error { public string message { get { throw null; } } }
    public class PackageInfo
    {
        public string name { get { throw null; } }
        public string version { get { throw null; } }
        public string packageId { get { throw null; } }
        public static PackageInfo[] GetAllRegisteredPackages() { throw null; }
    }
    public static class Client { public static Requests.AddRequest Add(string identifier) { throw null; } }
}

namespace UnityEditor.PackageManager.Requests
{
    public abstract class Request
    {
        public StatusCode Status { get { throw null; } }
        public bool IsCompleted { get { throw null; } }
        public Error Error { get { throw null; } }
    }
    public abstract class Request<T> : Request { public T Result { get { throw null; } } }
    public sealed class AddRequest : Request<PackageInfo> { }
}

namespace UnityEditor.Animations
{
    using UnityEngine;
    public class AnimatorState : Object { public Motion motion { get; set; } public string speedParameter { get; set; } public bool speedParameterActive { get; set; } }
    public struct ChildAnimatorState { public AnimatorState state; }
    public class AnimatorStateMachine : Object
    {
        public ChildAnimatorState[] states { get { throw null; } }
        public AnimatorState defaultState { get; set; }
        public AnimatorState AddState(string name) { throw null; }
        public void RemoveState(AnimatorState state) { }
    }
    public class AnimatorControllerLayer { public AnimatorStateMachine stateMachine { get; set; } }
    public class AnimatorController : RuntimeAnimatorController
    {
        public static AnimatorController CreateAnimatorControllerAtPath(string path) { throw null; }
        public AnimatorControllerLayer[] layers { get; set; }
        public void AddLayer(string name) { }
        public UnityEngine.AnimatorControllerParameter[] parameters { get; set; }
        public void AddParameter(UnityEngine.AnimatorControllerParameter parameter) { }
        public void AddParameter(string name, UnityEngine.AnimatorControllerParameterType type) { }
        public void RemoveParameter(UnityEngine.AnimatorControllerParameter parameter) { }
        public void RemoveParameter(int index) { }
    }
}

#if MODELWRIGHT_INPUT_SYSTEM
// The Input System package (com.unity.inputsystem 1.x): only what the playground demo reads.
namespace UnityEngine.InputSystem
{
    public enum Key { None = 0, Space = 1, A = 15, D = 18, S = 33, W = 37, LeftShift = 51, RightShift = 52, LeftArrow = 61, RightArrow = 62, UpArrow = 63, DownArrow = 64 }
    public class ButtonControl { public bool isPressed { get { throw null; } } }
    public class KeyControl : ButtonControl { }
    public class Keyboard
    {
        public static Keyboard current { get { throw null; } }
        public KeyControl this[Key key] { get { throw null; } }
        public KeyControl leftShiftKey { get { throw null; } }
        public KeyControl rightShiftKey { get { throw null; } }
    }
}
#endif
