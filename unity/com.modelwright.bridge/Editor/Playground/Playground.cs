// The 试机场 scene: ground, follow camera and one delivered character with the PlaygroundController.
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Modelwright.Bridge
{
    internal static class Playground
    {
        public const string ScenePath = "Assets/Modelwright/Playground.unity";
        public const string CharacterName = "Modelwright Character";
        const string k_GroundName = "Ground";

        [MenuItem("Tools/Modelwright/试机场 Playground", false, 2001)]
        static void MenuOpen()
        {
            GameObject prefab = SelectedPrefab();
            if (prefab == null)
            {
                EditorUtility.DisplayDialog("Modelwright", L.T("请先在 Project 或 Hierarchy 窗口中选中模匠的预制体。", "Select a Modelwright prefab in the Project or Hierarchy window first.", "先に Project または Hierarchy ウィンドウで Modelwright のプレハブを選択してください。"), L.T("确定", "OK", "OK"));
                return;
            }
            if (Open(prefab, true) == null)
                EditorUtility.DisplayDialog("Modelwright", L.T("无法打开试机场。请停止播放并保存当前场景后重试。", "Could not open the playground. Stop playing, save the open scene and try again.", "プレイグラウンドを開けませんでした。再生を停止し、現在のシーンを保存してからもう一度お試しください。"), L.T("确定", "OK", "OK"));
        }

        public static bool OpenScenesDirty()
        {
            for (int i = 0; i < SceneManager.sceneCount; i++)
            {
                Scene scene = SceneManager.GetSceneAt(i);
                if (scene.IsValid() && scene.isLoaded && scene.isDirty) return true;
            }
            return false;
        }

        /// <summary>Path of the prefab open in Prefab Mode with unsaved changes, else null.</summary>
        public static string DirtyPrefabStage()
        {
            PrefabStage stage = PrefabStageUtility.GetCurrentPrefabStage();
            return stage != null && stage.scene.IsValid() && stage.scene.isDirty ? stage.assetPath : null;
        }

        static GameObject SelectedPrefab()
        {
            GameObject go = Selection.activeGameObject;
            if (go == null) return null;
            if (PrefabUtility.IsPartOfPrefabAsset(go)) return go.transform.root.gameObject;
            GameObject source = PrefabUtility.GetCorrespondingObjectFromSource(go);
            return source != null ? source.transform.root.gameObject : null;
        }

        public static GameObject Open(GameObject prefab, bool askToSave)
        {
            if (prefab == null) return null;
            if (EditorApplication.isPlayingOrWillChangePlaymode) return null;
            if (askToSave && !Application.isBatchMode && !EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return null;
            Scene scene = File.Exists(ScenePath) ? EditorSceneManager.OpenScene(ScenePath, OpenSceneMode.Single) : Create();
            if (!scene.IsValid()) return null;

            GameObject previous = GameObject.Find(CharacterName);
            if (previous != null) Object.DestroyImmediate(previous);
            var instance = PrefabUtility.InstantiatePrefab(prefab) as GameObject;
            if (instance == null) return null;
            instance.transform.position = Vector3.zero;
            instance.transform.rotation = Quaternion.identity;

            // stand the drawn model on the ground at the centre, its pivot can be anywhere
            Bounds bounds;
            bool measured = PrefabBuilder.TryMeasure(instance, out bounds);
            Vector3 shift = measured ? new Vector3(-bounds.center.x, -bounds.min.y, -bounds.center.z) : Vector3.zero;
            GameObject character;
            if (instance.GetComponent<PlaygroundController>() != null)
            {
                character = instance;
                character.name = CharacterName;
                character.transform.position = shift;
            }
            else
            {
                character = new GameObject(CharacterName);
                instance.transform.SetParent(character.transform, false);
                instance.transform.localPosition = shift;
                character.AddComponent<PlaygroundController>();
            }

            float height = measured ? Mathf.Max(0.5f, bounds.size.y) : 1.7f;
            Camera camera = Camera.main;
            if (camera != null)
            {
                PlaygroundCamera follow = camera.GetComponent<PlaygroundCamera>();
                if (follow == null) follow = camera.gameObject.AddComponent<PlaygroundCamera>();
                follow.target = character.transform;
                follow.offset = new Vector3(0f, height * 1.1f, -height * 2.6f);
                follow.lookHeight = height * 0.5f;
                camera.transform.position = character.transform.position + follow.offset;
                camera.transform.LookAt(character.transform.position + Vector3.up * follow.lookHeight);
            }
            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            Selection.activeGameObject = character;
            return character;
        }

        static Scene Create()
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.DefaultGameObjects, NewSceneMode.Single);
            GameObject ground = GameObject.CreatePrimitive(PrimitiveType.Plane);
            ground.name = k_GroundName;
            ground.transform.position = Vector3.zero;
            ground.transform.localScale = new Vector3(4f, 1f, 4f);
            if (!AssetDatabase.IsValidFolder("Assets/Modelwright")) AssetDatabase.CreateFolder("Assets", "Modelwright");
            EditorSceneManager.SaveScene(scene, ScenePath);
            return scene;
        }
    }
}
