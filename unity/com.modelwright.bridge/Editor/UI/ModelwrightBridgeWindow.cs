// The plugin window (IMGUI), for Unity 2022.3, Tuanjie 1.x and Unity 6.
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace Modelwright.Bridge
{
    internal sealed class ModelwrightBridgeWindow : EditorWindow
    {
        const float k_Cell = 104f;
        const float k_Thumb = 96f;
        const int k_PageSize = 200;
        const int k_MaxThumbRequests = 4;

        readonly Dictionary<string, Texture2D> m_Thumbs = new Dictionary<string, Texture2D>();
        readonly HashSet<string> m_ThumbDone = new HashSet<string>();
        readonly List<LibraryItem> m_ThumbQueue = new List<LibraryItem>();
        // NonSerialized: Unity restores private fields after a domain reload, the requests are gone by then
        [System.NonSerialized] int m_ThumbInFlight;
        [System.NonSerialized] int m_ThumbEpoch;
        [System.NonSerialized] bool m_LibraryRequested;
        [System.NonSerialized] bool m_LibraryLoading;
        [System.NonSerialized] double m_RefreshLibraryAt; // editor time of the next library reload, 0 = none
        LibraryItem[] m_Items = new LibraryItem[0];
        int m_Total;
        string m_Query = string.Empty;
        string m_SelectedId;
        Vector2 m_LibraryScroll;
        Vector2 m_LogScroll;
        Vector2 m_SettingsScroll;
        int m_Tab;
        int m_LibrarySerial;
        bool m_LibraryFailed;

        [MenuItem("Tools/Modelwright/Bridge", false, 2000)]
        public static void Open()
        {
            var w = GetWindow<ModelwrightBridgeWindow>(false, "Modelwright", true);
            w.minSize = new Vector2(340f, 320f);
        }

        void OnEnable()
        {
            m_ThumbInFlight = 0;
            m_LibraryRequested = false;
            m_LibraryLoading = false;
            m_RefreshLibraryAt = 0;
            BridgeClient.Changed += OnBridgeChanged;
            ImportPipeline.Completed += OnImportDone;
        }

        void OnDisable()
        {
            BridgeClient.Changed -= OnBridgeChanged;
            ImportPipeline.Completed -= OnImportDone;
            m_ThumbEpoch++;
            m_ThumbInFlight = 0;
            foreach (KeyValuePair<string, Texture2D> kv in m_Thumbs)
                if (kv.Value != null) DestroyImmediate(kv.Value);
            m_Thumbs.Clear();
            m_ThumbDone.Clear();
            m_ThumbQueue.Clear();
            m_LibrarySerial++;
        }

        void OnBridgeChanged()
        {
            if (BridgeClient.State != BridgeState.Connected)
            {
                m_LibraryRequested = false;
                m_LibraryLoading = false;
            }
            Repaint();
        }

        void OnImportDone(ImportResult r)
        {
            if (r != null && r.ok) m_RefreshLibraryAt = EditorApplication.timeSinceStartup + 1.0;
        }

        void OnInspectorUpdate()
        {
            if (m_RefreshLibraryAt <= 0 || EditorApplication.timeSinceStartup < m_RefreshLibraryAt) return;
            m_RefreshLibraryAt = 0;
            if (BridgeClient.State == BridgeState.Connected && m_LibraryRequested) RequestLibrary();
        }

        void OnGUI()
        {
            DrawHeader();
            m_Tab = GUILayout.Toolbar(m_Tab, new[] { L.T("资产库", "Library", "ライブラリ"), L.T("日志", "Log", "ログ"), L.T("设置", "Settings", "設定") });
            EditorGUILayout.Space();
            switch (m_Tab)
            {
                case 0: DrawLibrary(); break;
                case 1: DrawLog(); break;
                default:
                    m_SettingsScroll = EditorGUILayout.BeginScrollView(m_SettingsScroll);
                    BridgeSettings.DrawSettingsGUI();
                    EditorGUILayout.EndScrollView();
                    break;
            }
        }

        // header

        void DrawHeader()
        {
            if (BridgeProcess.IsSecondaryEditor)
            {
                EditorGUILayout.HelpBox(L.T("此编辑器实例不连接模匠。", "This editor instance does not connect to Modelwright.", "このエディターインスタンスは Modelwright に接続しません。"), MessageType.Info);
                return;
            }

            bool connected = BridgeClient.State == BridgeState.Connected;
            using (new EditorGUILayout.HorizontalScope(EditorStyles.helpBox))
            {
                Color old = GUI.color;
                GUI.color = connected ? new Color(0.35f, 0.85f, 0.45f) : new Color(0.95f, 0.6f, 0.2f);
                GUILayout.Label("●", GUILayout.Width(14f));
                GUI.color = old;
                string status;
                switch (BridgeClient.State)
                {
                    case BridgeState.Connected: status = L.T("已连接模匠 ", "Connected to Modelwright ", "接続済み：Modelwright ") + BridgeClient.AppVersion; break;
                    case BridgeState.Connecting: status = L.T("正在连接…", "Connecting...", "接続中…"); break;
                    case BridgeState.Disabled: status = L.T("已关闭自动连接", "Automatic connection is off", "自動接続はオフです"); break;
                    default: status = L.T("正在查找模匠…", "Looking for Modelwright...", "Modelwright を探しています…"); break;
                }
                GUILayout.Label(status);
                GUILayout.FlexibleSpace();
                GUILayout.Label(RenderPipelineDetector.CurrentId.ToUpperInvariant() + "  v" + BridgeConstants.PluginVersion, EditorStyles.miniLabel);
                if (!connected && BridgeClient.State != BridgeState.Disabled
                    && GUILayout.Button(L.T("重试", "Retry", "再試行"), EditorStyles.miniButton, GUILayout.Width(44f)))
                    BridgeClient.Reconnect();
            }

            if (!connected && !string.IsNullOrEmpty(BridgeClient.LastError))
                EditorGUILayout.HelpBox(BridgeClient.LastError, MessageType.Info);

            DrawGltfStatus();

            if (connected)
            {
                if (IsOlder(BridgeConstants.PluginVersion, BridgeClient.MinPluginVersion))
                    EditorGUILayout.HelpBox(L.T("插件版本过旧，请在模匠的「引擎」页升级。最低版本：",
                        "This plugin is too old. Upgrade it on Modelwright's Engine page. Minimum version: ", "プラグインのバージョンが古くなっています。Modelwright の「エンジン」ページで更新してください。最低バージョン：") + BridgeClient.MinPluginVersion, MessageType.Warning);
                else if (IsOlder(BridgeConstants.PluginVersion, BridgeClient.LatestPluginVersion))
                    EditorGUILayout.HelpBox(L.T("插件有新版本，可在模匠的「引擎」页升级：",
                        "A newer plugin is available. Upgrade it on Modelwright's Engine page: ", "プラグインの新しいバージョンがあります。Modelwright の「エンジン」ページで更新できます：") + BridgeClient.LatestPluginVersion, MessageType.Info);
            }
        }

        void DrawGltfStatus()
        {
            string id, ver;
            if (GltfSupport.TryGetImporter(out id, out ver))
            {
                GUILayout.Label(L.T("glTF 导入器：", "glTF importer: ", "glTF インポーター：") + (id == "gltfast" ? "glTFast " : "UnityGLTF ") + ver, EditorStyles.miniLabel);
                return;
            }
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.HelpBox(L.T("未安装 glTF 导入器，无法导入 GLB 模型。",
                    "No glTF importer is installed, so GLB models cannot be imported.", "glTF インポーターがインストールされていないため、GLB モデルをインポートできません。"), MessageType.Warning);
                using (new EditorGUI.DisabledScope(GltfSupport.InstallInProgress))
                {
                    string version = GltfSupport.RecommendedGltfastVersion(Application.unityVersion);
                    string label = GltfSupport.InstallInProgress ? L.T("正在安装…", "Installing...", "インストール中…") : L.T("安装 glTFast ", "Install glTFast ", "glTFast をインストール ") + version;
                    if (GUILayout.Button(label, GUILayout.MinWidth(150f), GUILayout.ExpandWidth(false), GUILayout.Height(38f)))
                    {
                        BridgeClient.AddLog(L.T("正在安装 glTFast ", "Installing glTFast ", "glTFast をインストール中 ") + version);
                        GltfSupport.Install(null, (ok, msg) =>
                        {
                            BridgeClient.AddLog(ok ? L.T("glTFast 已安装：", "glTFast installed: ", "glTFast をインストールしました：") + msg : L.T("glTFast 安装失败：", "Could not install glTFast: ", "glTFast をインストールできませんでした：") + msg);
                            if (!ok) EditorUtility.DisplayDialog("Modelwright", L.T("glTFast 安装失败：", "Could not install glTFast: ", "glTFast をインストールできませんでした：") + msg, L.T("确定", "OK", "OK"));
                        });
                    }
                }
            }
        }

        static bool IsOlder(string current, string other)
        {
            if (string.IsNullOrEmpty(current) || string.IsNullOrEmpty(other)) return false;
            string[] a = current.Split('.', '-');
            string[] b = other.Split('.', '-');
            for (int i = 0; i < 3; i++)
            {
                int x = 0, y = 0;
                if (i < a.Length) int.TryParse(a[i], out x);
                if (i < b.Length) int.TryParse(b[i], out y);
                if (x != y) return x < y;
            }
            return false;
        }

        // library

        void DrawLibrary()
        {
            if (BridgeClient.State != BridgeState.Connected)
            {
                EditorGUILayout.HelpBox(L.T("启动模匠后，此处将显示资产库。", "Start Modelwright to see the library here.", "Modelwright を起動すると、ここにライブラリが表示されます。"), MessageType.None);
                return;
            }
            if (!m_LibraryRequested) RequestLibrary();

            using (new EditorGUILayout.HorizontalScope(EditorStyles.toolbar))
            {
                EditorGUI.BeginChangeCheck();
                m_Query = EditorGUILayout.TextField(m_Query, EditorStyles.toolbarSearchField);
                if (EditorGUI.EndChangeCheck()) RequestLibrary();
                if (GUILayout.Button(L.T("刷新", "Refresh", "更新"), EditorStyles.toolbarButton, GUILayout.Width(52f))) RequestLibrary();
            }

            if (m_LibraryFailed)
                EditorGUILayout.HelpBox(L.T("读取资产库失败，请点击「刷新」重试。", "Could not read the library. Click Refresh to try again.", "ライブラリを読み込めませんでした。「更新」を押してもう一度お試しください。"), MessageType.Warning);
            else if (m_Items.Length == 0)
                EditorGUILayout.HelpBox(m_LibraryLoading ? L.T("正在读取资产库…", "Loading the library...", "ライブラリを読み込んでいます…")
                    : !string.IsNullOrWhiteSpace(m_Query) ? L.T("没有匹配的资产。", "No matching assets.", "一致するアセットがありません。")
                    : L.T("资产库为空。在模匠中生成的模型将显示在此处。", "The library is empty. Models generated in Modelwright appear here.", "ライブラリは空です。Modelwright で生成したモデルがここに表示されます。"), MessageType.None);

            int columns = Mathf.Max(1, Mathf.FloorToInt((position.width - 16f) / k_Cell));
            m_LibraryScroll = EditorGUILayout.BeginScrollView(m_LibraryScroll);
            for (int i = 0; i < m_Items.Length; i += columns)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    for (int c = 0; c < columns && i + c < m_Items.Length; c++) DrawCell(m_Items[i + c]);
                    GUILayout.FlexibleSpace();
                }
            }
            EditorGUILayout.EndScrollView();

            if (m_Total > m_Items.Length)
                GUILayout.Label(L.T("仅显示前 ", "Showing the first ", "先頭の ") + m_Items.Length + " / " + m_Total + L.T(" 个，可用搜索缩小范围", "; use the search field to narrow down", " 件を表示しています。検索で絞り込めます"), EditorStyles.miniLabel);

            using (new EditorGUI.DisabledScope(string.IsNullOrEmpty(m_SelectedId)))
            {
                if (GUILayout.Button(L.T("导入到当前项目", "Import into this project", "このプロジェクトにインポート"), GUILayout.Height(28f)))
                    Deliver(m_SelectedId);
            }
        }

        void Deliver(string assetId)
        {
            bool ok = BridgeClient.RequestDelivery(assetId, BridgeSettings.instance.placeInScene);
            ShowNotification(new GUIContent(ok
                ? L.T("已请求模匠发送…", "Asked Modelwright to send...", "Modelwright に送信を依頼しました…")
                : L.T("尚未连接模匠", "Not connected to Modelwright", "Modelwright に接続していません")));
        }

        void DrawCell(LibraryItem item)
        {
            Rect r = GUILayoutUtility.GetRect(k_Cell, k_Cell + 18f, GUILayout.Width(k_Cell), GUILayout.Height(k_Cell + 18f));
            bool selected = item.id == m_SelectedId;
            if (selected) EditorGUI.DrawRect(r, new Color(0.49f, 0.36f, 1f, 0.35f));

            var thumbRect = new Rect(r.x + 4f, r.y + 4f, k_Thumb, k_Thumb);
            Texture2D tex;
            if (m_Thumbs.TryGetValue(item.id, out tex) && tex != null) GUI.DrawTexture(thumbRect, tex, ScaleMode.ScaleToFit);
            else { EditorGUI.DrawRect(thumbRect, new Color(0f, 0f, 0f, 0.2f)); QueueThumb(item); }

            if (item.delivered)
                GUI.Label(new Rect(thumbRect.x + 2f, thumbRect.y + 2f, k_Thumb - 4f, 16f), L.T("✓ 已导入", "✓ Imported", "✓ インポート済み"), EditorStyles.miniLabel);
            GUI.Label(new Rect(r.x + 2f, r.yMax - 18f, r.width - 4f, 16f), item.name ?? string.Empty, EditorStyles.miniLabel);

            Event e = Event.current;
            if (e.type == EventType.MouseDown && r.Contains(e.mousePosition))
            {
                m_SelectedId = item.id;
                if (e.clickCount == 2) Deliver(item.id);
                e.Use();
                Repaint();
            }
        }

        void RequestLibrary()
        {
            m_LibraryRequested = true;
            m_LibraryLoading = true;
            m_LibraryFailed = false;
            int serial = ++m_LibrarySerial;
            BridgeClient.RequestLibrary(m_Query, 0, k_PageSize, page =>
            {
                if (this == null || serial != m_LibrarySerial) return;
                m_LibraryLoading = false;
                m_LibraryFailed = page == null;
                if (page != null)
                {
                    if (m_ThumbInFlight == 0 && m_ThumbQueue.Count == 0)
                        m_ThumbDone.RemoveWhere(id => !m_Thumbs.ContainsKey(id));
                    m_Items = page.items ?? new LibraryItem[0];
                    if (!System.Array.Exists(m_Items, item => item.id == m_SelectedId)) m_SelectedId = null;
                    m_Total = page.total;
                }
                Repaint();
            });
        }

        void QueueThumb(LibraryItem item)
        {
            if (string.IsNullOrEmpty(item.thumbnailPath) || string.IsNullOrEmpty(item.id) || !m_ThumbDone.Add(item.id)) return;
            m_ThumbQueue.Add(item);
            PumpThumbs();
        }

        void PumpThumbs()
        {
            while (m_ThumbInFlight < k_MaxThumbRequests && m_ThumbQueue.Count > 0)
            {
                LibraryItem item = m_ThumbQueue[0];
                m_ThumbQueue.RemoveAt(0);
                string id = item.id;
                int epoch = m_ThumbEpoch;
                m_ThumbInFlight++;
                BridgeClient.RequestBytes(item.thumbnailPath, bytes =>
                {
                    if (this == null || epoch != m_ThumbEpoch) return;
                    if (m_ThumbInFlight > 0) m_ThumbInFlight--;
                    if (bytes != null && bytes.Length > 0)
                    {
                        var t = new Texture2D(2, 2, TextureFormat.RGBA32, false) { hideFlags = HideFlags.HideAndDontSave };
                        if (t.LoadImage(bytes))
                        {
                            Texture2D old;
                            if (m_Thumbs.TryGetValue(id, out old) && old != null) DestroyImmediate(old);
                            m_Thumbs[id] = t;
                        }
                        else DestroyImmediate(t);
                    }
                    PumpThumbs();
                    Repaint();
                });
            }
        }

        // log

        void DrawLog()
        {
            List<string> log = BridgeClient.Log;
            using (new EditorGUILayout.HorizontalScope(EditorStyles.toolbar))
            {
                GUILayout.FlexibleSpace();
                if (GUILayout.Button(L.T("复制", "Copy", "コピー"), EditorStyles.toolbarButton, GUILayout.Width(52f)))
                    EditorGUIUtility.systemCopyBuffer = string.Join("\n", log.ToArray());
                if (GUILayout.Button(L.T("清空", "Clear", "クリア"), EditorStyles.toolbarButton, GUILayout.Width(52f)))
                    BridgeClient.ClearLog();
            }
            m_LogScroll = EditorGUILayout.BeginScrollView(m_LogScroll);
            for (int i = log.Count - 1; i >= 0; i--) EditorGUILayout.LabelField(log[i], EditorStyles.wordWrappedMiniLabel);
            EditorGUILayout.EndScrollView();
        }
    }
}
