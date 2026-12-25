// HTTP client of the desktop app's loopback server: register, long-poll, ack.
// Network I/O runs on the thread pool, Unity API calls run in Tick(). SessionState carries the state over a domain
// reload.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace Modelwright.Bridge
{
    internal enum BridgeState { Disabled, Searching, Connecting, Connected }

    internal sealed class BridgeHttpException : Exception
    {
        public readonly int Status;
        public BridgeHttpException(int status, string message) : base(message) { Status = status; }
    }

    [InitializeOnLoad]
    internal static class BridgeClient
    {
        const string k_SessionKey = "Modelwright.Bridge.SessionId";
        const string k_DoneKey = "Modelwright.Bridge.DoneCommands";      // last 64 command ids with a terminal ack
        const string k_AckKey = "Modelwright.Bridge.Ack.";               // + command id: JSON of its terminal ack
        const string k_UnsentKey = "Modelwright.Bridge.UnsentAcks";      // ids of unconfirmed acks
        const string k_AwaitingKey = "Modelwright.Bridge.AwaitingImport"; // PollResponse JSON of running imports
        const string k_LocalKey = "Modelwright.Bridge.LocalRequests";    // asset ids requested in the plugin window
        const string k_PlacedKey = "Modelwright.Bridge.PlacedDeliveries"; // delivery ids already placed in a scene
        const string k_LogKey = "Modelwright.Bridge.Log";
        const int k_MaxDone = 64;
        const int k_MaxLog = 200;
        const double k_RetryMin = 2.0;
        const double k_RetryMax = 30.0;
        const double k_ProbeSeconds = 2.0;
        const double k_StateSeconds = 5.0;
        const double k_AckRetryMin = 5.0;
        const double k_AckRetryMax = 60.0;
        const int k_MaxPollWaitSec = 55;
        const int k_ByeTimeoutMs = 1000;

        static readonly ConcurrentQueue<Action> s_MainThread = new ConcurrentQueue<Action>();
        static readonly List<BridgeCommand> s_Deferred = new List<BridgeCommand>();
        static readonly List<BridgeCommand> s_Awaiting = new List<BridgeCommand>();
        static readonly HashSet<string> s_Installing = new HashSet<string>();
        static readonly HashSet<string> s_LocalRequests = new HashSet<string>();

        static HttpClient s_Http;
        static CancellationTokenSource s_Cts;
        static MethodInfo s_SignalTick;
        static string s_BaseUrl;
        static string s_Token;
        static string s_EditorId;
        static string s_LastStateSent;
        static int s_Generation;        // bumped by Shutdown(), older callbacks are ignored
        static bool s_WasConnected;
        static double s_Backoff = k_RetryMin;
        static double s_NextRetry;
        static double s_NextProbe;
        static double s_NextState;
        static double s_NextAckRetry;   // 0 = nothing to repost
        static double s_AckRetryDelay = k_AckRetryMin;
        static long s_DiscoveryStamp = -1;

        public static BridgeState State { get; private set; }
        public static string AppVersion { get; private set; }
        public static string LatestPluginVersion { get; private set; }
        public static string MinPluginVersion { get; private set; }
        public static string LastError { get; private set; }
        public static event Action Changed;
        public static readonly List<string> Log = new List<string>();

        public static string SessionId
        {
            get
            {
                string id = SessionState.GetString(k_SessionKey, string.Empty);
                if (string.IsNullOrEmpty(id))
                {
                    id = Guid.NewGuid().ToString("N");
                    SessionState.SetString(k_SessionKey, id);
                }
                return id;
            }
        }

        static BridgeClient()
        {
            // import workers, -batchmode editors and Multiplayer Play Mode clones stay offline
            if (BridgeProcess.IsSecondaryEditor) { State = BridgeState.Disabled; return; }

            State = BridgeState.Searching;
            // internal in Unity 2022.3 to 6000.7 and thread-safe: wakes an unfocused editor
            try { s_SignalTick = typeof(EditorApplication).GetMethod("SignalTick", BindingFlags.Static | BindingFlags.NonPublic); }
            catch (Exception) { s_SignalTick = null; }
            RestoreSession();
            EditorApplication.update += Tick;
            EditorApplication.quitting += OnQuitting;
            AssemblyReloadEvents.beforeAssemblyReload += Shutdown;
            EditorApplication.playModeStateChanged += OnPlayModeChanged;
            ImportPipeline.Completed += OnImportCompleted;
        }

        static void RestoreSession()
        {
            string log = SessionState.GetString(k_LogKey, string.Empty);
            if (log.Length > 0) Log.AddRange(log.Split('\n'));

            string awaiting = SessionState.GetString(k_AwaitingKey, string.Empty);
            if (awaiting.Length > 0)
            {
                try
                {
                    PollResponse saved = JsonUtility.FromJson<PollResponse>(awaiting);
                    if (saved != null && saved.commands != null)
                        for (int i = 0; i < saved.commands.Length; i++)
                            if (saved.commands[i] != null && !string.IsNullOrEmpty(saved.commands[i].id)) s_Awaiting.Add(saved.commands[i]);
                }
                catch (Exception) { }
            }

            string[] local = SessionState.GetString(k_LocalKey, string.Empty).Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < local.Length; i++) s_LocalRequests.Add(local[i]);
        }

        static void Tick()
        {
            Action a;
            while (s_MainThread.TryDequeue(out a))
            {
                try { a(); }
                catch (Exception e) { Debug.LogException(e); }
            }

            if (!BridgeSettings.instance.autoConnect)
            {
                if (State != BridgeState.Disabled) { Shutdown(); SetState(BridgeState.Disabled, null); }
                return;
            }
            double now = EditorApplication.timeSinceStartup;
            if (State == BridgeState.Disabled)
            {
                s_Backoff = k_RetryMin;
                s_NextRetry = 0;
                SetState(BridgeState.Searching, null);
            }

            if (State == BridgeState.Searching)
            {
                // the app rewrites the discovery file on every start: skip the back-off
                if (now >= s_NextProbe)
                {
                    s_NextProbe = now + k_ProbeSeconds;
                    long stamp = BridgeDiscovery.Stamp();
                    if (stamp != s_DiscoveryStamp)
                    {
                        s_DiscoveryStamp = stamp;
                        s_Backoff = k_RetryMin;
                        s_NextRetry = 0;
                    }
                }
                if (now >= s_NextRetry) TryConnect(now);
            }
            else if (State == BridgeState.Connected)
            {
                if (s_Deferred.Count > 0) FlushDeferred();
                if (now >= s_NextState)
                {
                    s_NextState = now + k_StateSeconds;
                    SendStateIfChanged();
                }
                if (s_NextAckRetry > 0 && now >= s_NextAckRetry)
                {
                    s_NextAckRetry = 0;
                    ResendUnsentAcks();
                }
            }
        }

        /// <summary>Reason for a "deferred" ack, null when commands can run.</summary>
        static string BusyReason()
        {
            if (EditorApplication.isCompiling) return "compiling";
            if (EditorApplication.isUpdating) return "importing";
            if (EditorApplication.isPlayingOrWillChangePlaymode && !BridgeSettings.instance.importDuringPlayMode) return "playing";
            return null;
        }

        static string CurrentStateName()
        {
            if (EditorApplication.isCompiling) return "compiling";
            if (EditorApplication.isUpdating || ImportPipeline.Busy) return "importing";
            if (EditorApplication.isPlayingOrWillChangePlaymode) return "playing";
            return "ready";
        }

        static void TryConnect(double now)
        {
            s_NextRetry = now + s_Backoff;
            DiscoveryFile d;
            int port;
            if (!BridgeDiscovery.TryRead(out d, out port))
            {
                SetError(L.T("未找到模匠，请先启动模匠。", "Modelwright was not found. Start the app first.", "Modelwright が見つかりません。先に Modelwright を起動してください。"));
                return;
            }
            if (BridgeSettings.PortOverride > 0) port = BridgeSettings.PortOverride;
            // "localhost" looks up IPv6 first on Windows, which is slow
            s_BaseUrl = "http://127.0.0.1:" + port;
            s_Token = d.token;

            string gltfId, gltfVersion;
            GltfSupport.TryGetImporter(out gltfId, out gltfVersion);
            string projectPath = System.IO.Path.GetDirectoryName(Application.dataPath) ?? string.Empty;
            var req = new RegisterRequest
            {
                sessionId = SessionId,
                projectPath = projectPath.Replace('\\', '/'),
                projectName = System.IO.Path.GetFileName(projectPath),
                unityVersion = Application.unityVersion,
                isTuanjie = GltfSupport.IsTuanjie,
                renderPipeline = RenderPipelineDetector.CurrentId,
                colorSpace = PlayerSettings.colorSpace.ToString(),
                buildTarget = EditorUserBuildSettings.activeBuildTarget.ToString(), // Tuanjie has targets Unity lacks
                pluginVersion = BridgeConstants.PluginVersion,
                protocol = BridgeConstants.ProtocolVersion,
                pid = System.Diagnostics.Process.GetCurrentProcess().Id,
                gltfImporter = gltfId,
                gltfImporterVersion = gltfVersion,
                importRoot = BridgeSettings.instance.importRoot,
                state = CurrentStateName(),
                maxTextureSize = BridgeSettings.instance.maxTextureSize
            };
            string body = JsonUtility.ToJson(req);

            EnsureHttp();
            SetState(BridgeState.Connecting, null);
            HttpClient http = s_Http; string baseUrl = s_BaseUrl; string token = s_Token;
            int generation = s_Generation;
            CancellationToken ct = s_Cts.Token;
            Task.Run(() => NetworkLoop(http, baseUrl, token, body, generation, ct));
        }

        static void EnsureHttp()
        {
            if (s_Http == null)
            {
                var handler = new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false };
                s_Http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(k_MaxPollWaitSec + 20) };
            }
            if (s_Cts == null) s_Cts = new CancellationTokenSource();
            try
            {
                // Mono allows 2 connections per host by default and the long-poll holds one
                ServicePointManager.FindServicePoint(new Uri(s_BaseUrl)).ConnectionLimit = 8;
            }
            catch (Exception) { }
        }

        static void Shutdown()
        {
            s_Generation++;
            try { if (s_Cts != null) s_Cts.Cancel(); } catch (Exception) { }
            try { if (s_Http != null) s_Http.Dispose(); } catch (Exception) { }
            s_Cts = null;
            s_Http = null;
            s_EditorId = null;
            s_LastStateSent = null;
            s_NextAckRetry = 0;
            s_AckRetryDelay = k_AckRetryMin;
        }

        static void OnQuitting()
        {
            HttpClient http = s_Http; string baseUrl = s_BaseUrl; string token = s_Token; string editorId = s_EditorId;
            bool connected = State == BridgeState.Connected && http != null && !string.IsNullOrEmpty(editorId);
            s_Generation++;
            try { if (s_Cts != null) s_Cts.Cancel(); } catch (Exception) { }
            if (connected)
            {
                try
                {
                    var cts = new CancellationTokenSource(k_ByeTimeoutMs);
                    CancellationToken ct = cts.Token;
                    string path = "/v1/editors/" + Uri.EscapeDataString(editorId) + "/bye";
                    string body = JsonUtility.ToJson(new ByeRequest { reason = "quit" });
                    // the main thread is blocked below: no Unity API in the task
                    Task bye = Task.Run(() => SendAsync(http, baseUrl, token, HttpMethod.Post, path, body, ct));
                    bye.ContinueWith(t => { Exception ignored = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
                    bye.Wait(k_ByeTimeoutMs);
                }
                catch (Exception) { }
            }
            Shutdown();
        }

        public static void Reregister()
        {
            if (BridgeProcess.IsSecondaryEditor) return;
            if (State != BridgeState.Connected && State != BridgeState.Connecting) return;
            Shutdown();
            s_Backoff = k_RetryMin;
            s_NextRetry = 0;
            SetState(BridgeState.Searching, null);
        }

        public static void Reconnect()
        {
            if (BridgeProcess.IsSecondaryEditor) return;
            Shutdown();
            s_Backoff = k_RetryMin;
            s_NextRetry = 0;
            s_WasConnected = false;
            SetState(BridgeSettings.instance.autoConnect ? BridgeState.Searching : BridgeState.Disabled, null);
        }

        static void SetState(BridgeState state, string error)
        {
            State = state;
            LastError = error;
            RaiseChanged();
        }

        static void SetError(string error)
        {
            if (LastError == error) return;
            LastError = error;
            RaiseChanged();
        }

        static void RaiseChanged()
        {
            Action h = Changed;
            if (h != null) h();
        }

        public static void AddLog(string line)
        {
            Log.Add(DateTime.Now.ToString("HH:mm:ss") + "  " + (line ?? string.Empty).Replace('\n', ' '));
            while (Log.Count > k_MaxLog) Log.RemoveAt(0);
            SessionState.SetString(k_LogKey, string.Join("\n", Log.ToArray()));
            if (BridgeSettings.Verbose) Debug.Log(BridgeConstants.LogPrefix + line);
            RaiseChanged();
        }

        public static void ClearLog()
        {
            Log.Clear();
            SessionState.EraseString(k_LogKey);
            RaiseChanged();
        }

        static void OnPlayModeChanged(PlayModeStateChange change)
        {
            s_NextState = 0;
        }

        static void SendStateIfChanged()
        {
            if (string.IsNullOrEmpty(s_EditorId)) return;
            string gltfId, gltfVersion;
            GltfSupport.TryGetImporter(out gltfId, out gltfVersion);
            var st = new StateRequest
            {
                state = CurrentStateName(),
                activeScene = EditorSceneManager.GetActiveScene().name ?? string.Empty,
                gltfImporter = gltfId,
                gltfImporterVersion = gltfVersion,
                renderPipeline = RenderPipelineDetector.CurrentId
            };
            string json = JsonUtility.ToJson(st);
            if (json == s_LastStateSent) return;
            s_LastStateSent = json;
            Post("/v1/editors/" + s_EditorId + "/state", json, null, _ => s_LastStateSent = null);
        }

        // commands (main thread)

        static void OnCommands(PollResponse resp)
        {
            if (resp == null || resp.commands == null) return;
            for (int i = 0; i < resp.commands.Length; i++)
            {
                BridgeCommand cmd = resp.commands[i];
                if (cmd == null || string.IsNullOrEmpty(cmd.id)) continue;

                // delivered at least once, executed once
                if (AlreadyDone(cmd.id)) { ReplayAck(cmd); continue; }
                if (IsInFlight(cmd.id))
                {
                    if (IndexOfCommand(s_Deferred, cmd.id) >= 0) SendDeferred(cmd, BusyReason() ?? "importing");
                    int waiting = IndexOfCommand(s_Awaiting, cmd.id);
                    if (waiting >= 0) ImportPipeline.Enqueue(s_Awaiting[waiting].manifestPath, true);
                    continue;
                }

                string busy = cmd.type == "ping" ? null : BusyReason();
                if (busy != null)
                {
                    s_Deferred.Add(cmd);
                    SendDeferred(cmd, busy);
                    AddLog(L.T("已排队（编辑器正在编译、导入或处于播放模式）：", "Queued (the editor is compiling, importing or in Play Mode): ", "待機中（エディターがコンパイル中、インポート中、または Play モード）：") + cmd.type);
                    continue;
                }
                Run(cmd);
            }
        }

        static void FlushDeferred()
        {
            if (BusyReason() != null) return;
            var copy = new List<BridgeCommand>(s_Deferred);
            s_Deferred.Clear();
            for (int i = 0; i < copy.Count; i++) Run(copy[i]);
        }

        static int IndexOfCommand(List<BridgeCommand> list, string id)
        {
            for (int i = 0; i < list.Count; i++) if (list[i].id == id) return i;
            return -1;
        }

        static bool IsInFlight(string id)
        {
            return IndexOfCommand(s_Deferred, id) >= 0 || IndexOfCommand(s_Awaiting, id) >= 0 || s_Installing.Contains(id);
        }

        static void SendDeferred(BridgeCommand cmd, string reason)
        {
            Ack(new AckRequest { commandId = cmd.id, deliveryId = cmd.deliveryId, status = "deferred", error = reason });
        }

        static void Run(BridgeCommand cmd)
        {
            try
            {
                switch (cmd.type)
                {
                    case "ping":
                        Ack(new AckRequest { commandId = cmd.id, deliveryId = cmd.deliveryId, status = "ok" });
                        break;
                    case "refresh":
                        AssetDatabase.Refresh();
                        Ack(new AckRequest { commandId = cmd.id, deliveryId = cmd.deliveryId, status = "ok" });
                        break;
                    case "installGltf":
                        RunInstallGltf(cmd);
                        break;
                    case "select":
                        RunSelect(cmd);
                        break;
                    case "import":
                        RunImport(cmd);
                        break;
                    default:
                        Fail(cmd, L.T("插件不支持此命令：", "The plugin does not support this command: ", "プラグインが対応していないコマンドです：") + cmd.type);
                        break;
                }
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                RemoveAwaiting(cmd.id);
                s_Installing.Remove(cmd.id);
                Fail(cmd, e.Message);
            }
        }

        static void Fail(BridgeCommand cmd, string error)
        {
            Ack(new AckRequest { commandId = cmd.id, deliveryId = cmd.deliveryId, status = "failed", error = error });
        }

        static void RunInstallGltf(BridgeCommand cmd)
        {
            string id, version;
            if (GltfSupport.TryGetImporter(out id, out version))
            {
                Ack(new AckRequest { commandId = cmd.id, deliveryId = cmd.deliveryId, status = "ok" });
                return;
            }
            AddLog(L.T("正在安装 glTF 导入器…", "Installing the glTF importer...", "glTF インポーターをインストール中…"));
            s_Installing.Add(cmd.id);
            GltfSupport.Install(cmd.packageId, (ok, msg) =>
            {
                s_Installing.Remove(cmd.id);
                AddLog(ok ? L.T("glTF 导入器已安装：", "glTF importer installed: ", "glTF インポーターをインストールしました：") + msg : L.T("glTF 导入器安装失败：", "Could not install the glTF importer: ", "glTF インポーターをインストールできませんでした：") + msg);
                Ack(new AckRequest { commandId = cmd.id, deliveryId = cmd.deliveryId, status = ok ? "ok" : "failed", error = ok ? null : msg });
            });
        }

        static void RunSelect(BridgeCommand cmd)
        {
            string path = NormalizeAssetPath(cmd.manifestPath);
            if (path == null) { Fail(cmd, cmd.manifestPath); return; }
            string target = path;
            if (path.EndsWith(BridgeConstants.SidecarSuffix, StringComparison.OrdinalIgnoreCase))
            {
                ModelwrightManifest m = ManifestIO.Load(path);
                if (m != null)
                {
                    string dir = ManifestIO.DirOf(path);
                    string prefab = dir + "/" + m.slug + ".prefab";
                    string model = dir + "/" + m.model.file;
                    if (System.IO.File.Exists(prefab)) target = prefab;
                    else if (System.IO.File.Exists(model)) target = model;
                }
            }
            UnityEngine.Object asset = AssetDatabase.LoadMainAssetAtPath(target);
            if (asset == null) { Fail(cmd, target); return; }
            ScenePlacer.ShowAsset(asset, true, true);
            Ack(new AckRequest
            {
                commandId = cmd.id, deliveryId = cmd.deliveryId, status = "ok",
                prefabPath = target
            });
        }

        static void RunImport(BridgeCommand cmd)
        {
            string path = NormalizeAssetPath(cmd.manifestPath);
            if (path == null || !path.EndsWith(BridgeConstants.SidecarSuffix, StringComparison.OrdinalIgnoreCase))
            {
                Fail(cmd, L.T("清单文件路径无效：", "Not a valid manifest path: ", "マニフェストファイルのパスが無効です：") + cmd.manifestPath);
                return;
            }
            cmd.manifestPath = path;
            s_Awaiting.Add(cmd);
            SaveAwaiting();
            AddLog(L.T("开始导入：", "Importing: ", "インポートを開始：") + path);
            // the editor may have imported the sidecar before this command arrived
            AssetDatabase.Refresh();
            ImportPipeline.Enqueue(path, true);
        }

        static string NormalizeAssetPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            path = path.Replace('\\', '/');
            if (!path.StartsWith("Assets/", StringComparison.Ordinal)) return null;
            if (path.Contains("/../") || path.EndsWith("/..", StringComparison.Ordinal) || path.Contains("//") || path.IndexOf(':') >= 0) return null;
            return path;
        }

        static void SaveAwaiting()
        {
            if (s_Awaiting.Count == 0) { SessionState.EraseString(k_AwaitingKey); return; }
            SessionState.SetString(k_AwaitingKey, JsonUtility.ToJson(new PollResponse { commands = s_Awaiting.ToArray() }));
        }

        static void RemoveAwaiting(string commandId)
        {
            int i = IndexOfCommand(s_Awaiting, commandId);
            if (i < 0) return;
            s_Awaiting.RemoveAt(i);
            SaveAwaiting();
        }

        static void OnImportCompleted(ImportResult r)
        {
            var commands = new List<BridgeCommand>();
            for (int i = s_Awaiting.Count - 1; i >= 0; i--)
            {
                if (!string.Equals(s_Awaiting[i].manifestPath, r.manifestPath, StringComparison.OrdinalIgnoreCase)) continue;
                commands.Insert(0, s_Awaiting[i]);
                s_Awaiting.RemoveAt(i);
            }
            if (commands.Count > 0) SaveAwaiting();

            // commands of an earlier delivery into this folder: its files were replaced since
            bool hadStale = false;
            if (!string.IsNullOrEmpty(r.deliveryId))
            {
                for (int i = commands.Count - 1; i >= 0; i--)
                {
                    string id = commands[i].deliveryId;
                    if (string.IsNullOrEmpty(id) || string.Equals(id, r.deliveryId, StringComparison.Ordinal)) continue;
                    hadStale = true;
                    Ack(new AckRequest
                    {
                        commandId = commands[i].id,
                        deliveryId = id,
                        status = "failed",
                        error = BridgeConstants.SupersededAck
                    });
                    AddLog(L.T("已被后续发送取代，已跳过：", "Skipped, replaced by a later send: ", "後から送信されたものに置き換えられたため、スキップしました：") + r.manifestPath);
                    commands.RemoveAt(i);
                }
            }
            bool hasCommand = commands.Count > 0;

            BridgeSettings s = BridgeSettings.instance;
            bool local = hasCommand && !string.IsNullOrEmpty(r.assetId) && s_LocalRequests.Remove(r.assetId);
            if (local) SaveLocalRequests();

            List<string> placedIds = ReadIds(k_PlacedKey);
            bool playground = r.ok && r.prefab != null && r.playground && hasCommand;
            bool place = false, select = local && s.selectAfterImport, ping = false, frame = local && s.frameAfterImport;
            for (int i = 0; i < commands.Count; i++)
            {
                bool again = !string.IsNullOrEmpty(commands[i].deliveryId) && placedIds.Contains(commands[i].deliveryId);
                place |= commands[i].placeInScene && !again && !playground;
                select |= commands[i].select;
                ping |= commands[i].ping;
                frame |= commands[i].frame;
            }

            bool placed = false;
            bool inPlayground = false;
            bool reused = false;
            try
            {
                if (r.ok && r.prefab != null)
                {
                    if (hasCommand)
                    {
                        if (place)
                        {
                            PrefabStage stage = PrefabStageUtility.GetCurrentPrefabStage();
                            GameObject existing = null;
                            if (EditorApplication.isPlayingOrWillChangePlaymode)
                                r.warnings.Add(L.T("处于播放模式，未放入场景", "Not placed in the scene: the editor is in Play Mode", "Play モード中のため、シーンに配置していません"));
                            else if (stage != null && string.Equals(stage.assetPath, r.prefabPath, StringComparison.OrdinalIgnoreCase))
                                r.warnings.Add(L.T("该预制体已在预制体模式中打开，未放入场景", "Not placed in the scene: the prefab is open in Prefab Mode", "プレハブがプレハブモードで開かれているため、シーンに配置していません"));
                            else if (stage != null && (existing = ScenePlacer.FindInstance(r.prefabPath)) == null)
                            {
                                r.warnings.Add(L.T("「" + stage.assetPath + "」正在预制体模式中编辑，未放入场景。退出预制体模式后，可从 Project 窗口拖入场景。",
                                    "Not placed in the scene: \"" + stage.assetPath + "\" is open in Prefab Mode. Leave Prefab Mode, then drag the prefab into the scene from the Project window.", "「" + stage.assetPath + "」をプレハブモードで編集中のため、シーンに配置していません。プレハブモードを終了すると、Project ウィンドウからシーンにドラッグできます。"));
                            }
                            else if (existing != null || (existing = ScenePlacer.FindInstance(r.prefabPath)) != null)
                            {
                                reused = true;
                                ScenePlacer.Reveal(existing, select, frame, ping);
                            }
                            else
                                placed = ScenePlacer.Place(r.prefab, s.placement, select, frame) != null;
                            if (placed || reused)
                            {
                                for (int i = 0; i < commands.Count; i++)
                                {
                                    string deliveryId = commands[i].deliveryId;
                                    if (!string.IsNullOrEmpty(deliveryId) && !placedIds.Contains(deliveryId)) placedIds.Add(deliveryId);
                                }
                                while (placedIds.Count > k_MaxDone) placedIds.RemoveAt(0);
                                WriteIds(k_PlacedKey, placedIds);
                            }
                        }
                        if (!placed && !reused && (select || ping)) ScenePlacer.ShowAsset(r.prefab, select, true);
                        else if ((placed || reused) && ping) ScenePlacer.ShowAsset(r.prefab, false, true);
                    }
                    else if (!hadStale)
                    {
                        ScenePlacer.ShowAsset(r.prefab, false, true);
                    }
                }
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                r.warnings.Add(L.T("放入场景失败：", "Could not place it in the scene: ", "シーンに配置できませんでした：") + e.Message);
            }
            // LODGroup inspectors keep the old triangle counts until they are rebuilt
            if (r.ok) RefreshInspectors();

            // no save prompt, a modal blocks the ack
            try
            {
                if (playground)
                {
                    if (EditorApplication.isPlayingOrWillChangePlaymode)
                        r.warnings.Add(L.T("处于播放模式，未打开试机场。请停止播放并选中预制体，再从菜单 Tools > Modelwright > 试机场 Playground 打开。", "The playground was not opened because the editor is in Play Mode. Stop playing, select the prefab, then open Tools > Modelwright > 试机场 Playground.", "Play モード中のため、プレイグラウンドを開いていません。再生を停止してプレハブを選択し、メニューの Tools > Modelwright > 试机场 Playground で開いてください。"));
                    else if (Playground.OpenScenesDirty())
                        r.warnings.Add(L.T("当前场景有未保存的修改，未打开试机场。请保存场景并选中预制体，再从菜单 Tools > Modelwright > 试机场 Playground 打开。", "The open scene has unsaved changes, so the playground was not opened. Save the scene, select the prefab, then open Tools > Modelwright > 试机场 Playground.", "現在のシーンに未保存の変更があるため、プレイグラウンドを開いていません。シーンを保存してプレハブを選択し、メニューの Tools > Modelwright > 试机场 Playground で開いてください。"));
                    else if (Playground.DirtyPrefabStage() != null)
                        r.warnings.Add(L.T("预制体「" + Playground.DirtyPrefabStage() + "」有未保存的修改，未打开试机场。请保存后选中要试用的预制体，再从菜单 Tools > Modelwright > 试机场 Playground 打开。",
                            "The prefab \"" + Playground.DirtyPrefabStage() + "\" has unsaved changes, so the playground was not opened. Save it, select the prefab to try, then open Tools > Modelwright > 试机场 Playground.", "プレハブ「" + Playground.DirtyPrefabStage() + "」に未保存の変更があるため、プレイグラウンドを開いていません。保存してから試すプレハブを選択し、メニューの Tools > Modelwright > 试机场 Playground で開いてください。"));
                    else
                    {
                        GameObject character = Playground.Open(r.prefab, false);
                        if (character == null) r.warnings.Add(L.T("未打开试机场", "Playground not opened", "プレイグラウンドを開いていません"));
                        else
                        {
                            inPlayground = true;
                            AddLog(L.T("已放入试机场：", "Placed in the playground: ", "プレイグラウンドに配置しました：") + Playground.ScenePath);
                        }
                    }
                }
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                r.warnings.Add(L.T("打开试机场失败：", "Could not open the playground: ", "プレイグラウンドを開けませんでした：") + e.Message);
            }

            try
            {
                if (r.ok) AddLog(L.T("导入完成：", "Imported: ", "インポートしました：") + r.prefabPath);
                else if (r.status == "needs_gltf_importer") AddLog(L.T("需要 glTF 导入器：", "A glTF importer is needed: ", "glTF インポーターが必要です：") + r.manifestPath);
                else AddLog(L.T("导入失败：", "Import failed: ", "インポートに失敗しました：") + r.manifestPath + " - " + r.error);
                for (int i = 0; i < r.warnings.Count; i++) AddLog(L.T("  警告：", "  Warning: ", "  警告：") + r.warnings[i]);
            }
            catch (Exception e)
            {
                Debug.LogException(e);
            }

            for (int i = 0; i < commands.Count; i++)
            {
                Ack(new AckRequest
                {
                    commandId = commands[i].id,
                    deliveryId = commands[i].deliveryId,
                    status = r.status,
                    error = r.error,
                    prefabPath = r.prefabPath,
                    modelPath = r.modelPath,
                    warnings = r.warnings.ToArray(),
                    durationMs = r.durationMs,
                    triangles = r.triangles,
                    vertices = r.vertices,
                    materials = r.materialCount,
                    placed = placed,
                    playground = inPlayground,
                    updatedInScene = reused,
                    boundsSize = r.boundsSize,
                    inspection = r.inspection,
                    notes = r.notes
                });
            }
        }

        static void RefreshInspectors()
        {
            EditorApplication.delayCall += () =>
            {
                ActiveEditorTracker.sharedTracker.ForceRebuild();
                UnityEditorInternal.InternalEditorUtility.RepaintAllViews();
            };
        }

        // acks

        static List<string> ReadIds(string key)
        {
            return new List<string>(SessionState.GetString(key, string.Empty).Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries));
        }

        static void WriteIds(string key, List<string> ids)
        {
            if (ids.Count == 0) SessionState.EraseString(key);
            else SessionState.SetString(key, string.Join(",", ids.ToArray()));
        }

        static bool AlreadyDone(string commandId)
        {
            return ReadIds(k_DoneKey).Contains(commandId);
        }

        static void MarkDone(string commandId, string ackJson)
        {
            List<string> done = ReadIds(k_DoneKey);
            done.Remove(commandId);
            done.Add(commandId);
            while (done.Count > k_MaxDone)
            {
                SessionState.EraseString(k_AckKey + done[0]);
                done.RemoveAt(0);
            }
            WriteIds(k_DoneKey, done);
            SessionState.SetString(k_AckKey + commandId, ackJson);

            List<string> unsent = ReadIds(k_UnsentKey);
            if (!unsent.Contains(commandId)) unsent.Add(commandId);
            while (unsent.Count > k_MaxDone) unsent.RemoveAt(0);
            WriteIds(k_UnsentKey, unsent);
        }

        static void ConfirmSent(string commandId)
        {
            List<string> unsent = ReadIds(k_UnsentKey);
            if (unsent.Remove(commandId)) WriteIds(k_UnsentKey, unsent);
        }

        static void Ack(AckRequest ack)
        {
            string json = JsonUtility.ToJson(ack);
            bool terminal = ack.status != "deferred";
            if (terminal) MarkDone(ack.commandId, json);
            PostAck(ack.commandId, json, terminal);
        }

        static void PostAck(string commandId, string json, bool terminal)
        {
            if (string.IsNullOrEmpty(s_EditorId)) return;
            Action confirmed = null;
            Action<Exception> failed = null;
            if (terminal)
            {
                confirmed = () => { ConfirmSent(commandId); s_AckRetryDelay = k_AckRetryMin; };
                failed = _ =>
                {
                    if (s_NextAckRetry <= 0) s_NextAckRetry = EditorApplication.timeSinceStartup + s_AckRetryDelay;
                    s_AckRetryDelay = Math.Min(s_AckRetryDelay * 2.0, k_AckRetryMax);
                };
            }
            Post("/v1/editors/" + s_EditorId + "/ack", json, confirmed, failed);
        }

        static void ReplayAck(BridgeCommand cmd)
        {
            PostAck(cmd.id, SessionState.GetString(k_AckKey + cmd.id, string.Empty), true);
        }

        static void ResendUnsentAcks()
        {
            List<string> unsent = ReadIds(k_UnsentKey);
            for (int i = 0; i < unsent.Count; i++)
            {
                string json = SessionState.GetString(k_AckKey + unsent[i], string.Empty);
                if (json.Length == 0) { ConfirmSent(unsent[i]); continue; }
                PostAck(unsent[i], json, true);
            }
        }

        public static bool RequestDelivery(string assetId, bool placeInScene)
        {
            if (State != BridgeState.Connected || string.IsNullOrEmpty(s_EditorId) || string.IsNullOrEmpty(assetId)) return false;
            if (s_LocalRequests.Add(assetId)) SaveLocalRequests();
            var req = new DeliveryRequest { editorId = s_EditorId, assetId = assetId, placeInScene = placeInScene };
            AddLog(L.T("已请求模匠发送：", "Asked Modelwright to send: ", "Modelwright に送信を依頼しました：") + assetId);
            Post("/v1/deliveries", JsonUtility.ToJson(req), null, e =>
            {
                if (s_LocalRequests.Remove(assetId)) SaveLocalRequests();
                AddLog(e is BridgeHttpException http && http.Status == 404
                    ? L.T("该资产不存在或已被删除，未发送。请刷新资产库。", "The asset does not exist or was deleted, so it was not sent. Refresh the library.", "アセットが存在しないか削除されているため、送信していません。ライブラリを更新してください。")
                    : L.T("请求失败：", "Request failed: ", "リクエストに失敗しました：") + e.Message);
            });
            return true;
        }

        static void SaveLocalRequests() => SessionState.SetString(k_LocalKey, string.Join(",", s_LocalRequests));

        /// <summary>onResult runs on the main thread, null = failed.</summary>
        public static void RequestLibrary(string query, int offset, int limit, Action<LibraryPage> onResult)
        {
            if (State != BridgeState.Connected || s_Http == null || s_Cts == null || string.IsNullOrEmpty(s_EditorId))
            {
                onResult(null);
                return;
            }
            string path = "/v1/library?offset=" + offset + "&limit=" + limit
                + "&q=" + Uri.EscapeDataString(query ?? string.Empty)
                + "&editorId=" + Uri.EscapeDataString(s_EditorId);
            HttpClient http = s_Http; string baseUrl = s_BaseUrl; string token = s_Token; CancellationToken ct = s_Cts.Token;
            Task.Run(async () =>
            {
                string json = null;
                try { json = await SendAsync(http, baseUrl, token, HttpMethod.Get, path, null, ct).ConfigureAwait(false); }
                catch (Exception) { }
                s_MainThread.Enqueue(() =>
                {
                    LibraryPage page = null;
                    if (!string.IsNullOrEmpty(json))
                    {
                        try { page = JsonUtility.FromJson<LibraryPage>(json); }
                        catch (Exception) { page = null; }
                    }
                    onResult(page);
                });
                Wake();
            });
        }

        public static void RequestBytes(string path, Action<byte[]> onResult)
        {
            if (State != BridgeState.Connected || s_Http == null || s_Cts == null
                || string.IsNullOrEmpty(path) || path[0] != '/' || path.StartsWith("//", StringComparison.Ordinal))
            {
                onResult(null);
                return;
            }
            HttpClient http = s_Http; string baseUrl = s_BaseUrl; string token = s_Token; CancellationToken ct = s_Cts.Token;
            Task.Run(async () =>
            {
                byte[] bytes = null;
                try
                {
                    using (var msg = new HttpRequestMessage(HttpMethod.Get, baseUrl + path))
                    {
                        msg.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
                        msg.Headers.TryAddWithoutValidation("X-Modelwright-Protocol", BridgeConstants.ProtocolVersion.ToString());
                        using (HttpResponseMessage resp = await http.SendAsync(msg, ct).ConfigureAwait(false))
                        {
                            if (resp.IsSuccessStatusCode) bytes = await resp.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                        }
                    }
                }
                catch (Exception) { }
                s_MainThread.Enqueue(() => onResult(bytes));
                Wake();
            });
        }

        // background threads

        /// <summary>Callbacks run on the main thread, and are dropped once the connection was replaced.</summary>
        static void Post(string path, string json, Action onOk, Action<Exception> onFail)
        {
            HttpClient http = s_Http; string baseUrl = s_BaseUrl; string token = s_Token;
            if (http == null || s_Cts == null) return;
            CancellationToken ct = s_Cts.Token;
            int generation = s_Generation;
            Task.Run(async () =>
            {
                try
                {
                    await SendAsync(http, baseUrl, token, HttpMethod.Post, path, json, ct).ConfigureAwait(false);
                    if (onOk != null)
                    {
                        s_MainThread.Enqueue(() => { if (generation == s_Generation) onOk(); });
                        Wake();
                    }
                }
                catch (Exception e)
                {
                    if (onFail != null)
                    {
                        s_MainThread.Enqueue(() => { if (generation == s_Generation) onFail(e); });
                        Wake();
                    }
                }
            });
        }

        static async Task NetworkLoop(HttpClient http, string baseUrl, string token, string registerBody, int generation, CancellationToken ct)
        {
            try
            {
                string json = await SendAsync(http, baseUrl, token, HttpMethod.Post, "/v1/editors/register", registerBody, ct).ConfigureAwait(false);

                var registered = new TaskCompletionSource<RegisterResponse>(TaskCreationOptions.RunContinuationsAsynchronously);
                s_MainThread.Enqueue(() =>
                {
                    try
                    {
                        if (generation != s_Generation) { registered.TrySetCanceled(); return; }
                        RegisterResponse r = JsonUtility.FromJson<RegisterResponse>(json);
                        if (r == null || string.IsNullOrEmpty(r.editorId)) throw new InvalidOperationException("editorId");
                        s_EditorId = r.editorId;
                        AppVersion = r.appVersion;
                        LatestPluginVersion = r.latestPluginVersion;
                        MinPluginVersion = r.minPluginVersion;
                        s_Backoff = k_RetryMin;
                        s_NextState = 0;
                        s_LastStateSent = null;
                        bool first = !s_WasConnected;
                        s_WasConnected = true;
                        SetState(BridgeState.Connected, null);
                        if (first) AddLog(L.T("已连接模匠 ", "Connected to Modelwright ", "接続しました：Modelwright ") + AppVersion);
                        ResendUnsentAcks();
                        registered.TrySetResult(r);
                    }
                    catch (Exception e)
                    {
                        registered.TrySetException(e);
                    }
                });
                Wake();
                RegisterResponse reg;
                using (ct.Register(() => registered.TrySetCanceled()))
                {
                    reg = await registered.Task.ConfigureAwait(false);
                }

                int wait = reg.pollTimeoutSec > 0 ? Math.Min(reg.pollTimeoutSec, k_MaxPollWaitSec) : 25;
                string pollPath = "/v1/editors/" + Uri.EscapeDataString(reg.editorId) + "/poll?wait=" + wait;
                while (!ct.IsCancellationRequested)
                {
                    string body = await SendAsync(http, baseUrl, token, HttpMethod.Get, pollPath, null, ct).ConfigureAwait(false);
                    if (string.IsNullOrEmpty(body)) continue; // 204: long-poll timed out
                    s_MainThread.Enqueue(() =>
                    {
                        if (generation != s_Generation) return;
                        PollResponse resp = null;
                        try { resp = JsonUtility.FromJson<PollResponse>(body); }
                        catch (Exception) { resp = null; }
                        OnCommands(resp);
                    });
                    Wake();
                }
            }
            catch (Exception e)
            {
                if (ct.IsCancellationRequested) return;
                // HttpClient reports a timeout as TaskCanceledException too
                int status = e is BridgeHttpException ? ((BridgeHttpException)e).Status : 0;
                s_MainThread.Enqueue(() => OnConnectionLost(generation, status, e is OperationCanceledException ? L.T("响应超时", "no answer in time", "応答がタイムアウトしました") : e.Message));
                Wake();
            }
        }

        static void OnConnectionLost(int generation, int status, string message)
        {
            if (generation != s_Generation || State == BridgeState.Disabled) return;
            s_EditorId = null;
            s_LastStateSent = null;
            double now = EditorApplication.timeSinceStartup;
            string shown;
            if (status == 426)
            {
                s_Backoff = k_RetryMax;
                s_NextRetry = now + 60.0;
                shown = L.T("插件与当前版本的模匠不兼容，请在模匠的「引擎」页升级插件，或更新模匠。",
                    "The plugin is not compatible with this version of Modelwright. Upgrade the plugin on Modelwright's Engine page, or update Modelwright.", "プラグインとこのバージョンの Modelwright には互換性がありません。Modelwright の「エンジン」ページでプラグインを更新するか、Modelwright を更新してください。");
            }
            else if (status == 410 || status == 401)
            {
                // unknown editor id or token: the app restarted
                s_Backoff = k_RetryMin;
                s_NextRetry = now + 0.5;
                shown = null;
            }
            else
            {
                s_NextRetry = now + s_Backoff;
                s_Backoff = Math.Min(s_Backoff * 2.0, k_RetryMax);
                shown = L.T("无法连接模匠，稍后自动重试。", "Cannot connect to Modelwright. Retrying automatically.", "Modelwright に接続できません。自動で再試行します。");
                if (BridgeSettings.Verbose) Debug.Log(BridgeConstants.LogPrefix + L.T("无法连接模匠：", "Cannot connect to Modelwright: ", "Modelwright に接続できません：") + message);
            }
            if (s_WasConnected)
            {
                s_WasConnected = false;
                AddLog(L.T("与模匠的连接已断开", "Disconnected from Modelwright", "Modelwright との接続が切れました"));
            }
            s_DiscoveryStamp = BridgeDiscovery.Stamp();
            SetState(BridgeState.Searching, shown);
        }

        static async Task<string> SendAsync(HttpClient http, string baseUrl, string token, HttpMethod method, string path, string json, CancellationToken ct)
        {
            using (var msg = new HttpRequestMessage(method, baseUrl + path))
            {
                msg.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
                msg.Headers.TryAddWithoutValidation("X-Modelwright-Protocol", BridgeConstants.ProtocolVersion.ToString());
                if (json != null) msg.Content = new StringContent(json, Encoding.UTF8, "application/json");
                using (HttpResponseMessage resp = await http.SendAsync(msg, ct).ConfigureAwait(false))
                {
                    int status = (int)resp.StatusCode;
                    if (status == 204) return null;
                    string text = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
                    if (status < 200 || status > 299)
                        throw new BridgeHttpException(status, "HTTP " + status + " " + path + " " + text);
                    return text;
                }
            }
        }

        /// <summary>Asks an unfocused editor for a tick. Thread-safe.</summary>
        internal static void Wake()
        {
            try { if (s_SignalTick != null) s_SignalTick.Invoke(null, null); }
            catch (Exception) { }
        }
    }
}
