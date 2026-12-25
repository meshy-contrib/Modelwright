// Character controller of the 试机场: WASD or arrows walk, Shift runs, without input the character walks a circle.
// Uses the new Input System when it is active, else the legacy Input Manager.
using UnityEngine;
#if MODELWRIGHT_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Modelwright.Bridge
{
    /// <summary>
    /// Drives the idle, walk and run states of a controller the plugin generated (ModelwrightMotionBindings).
    /// A state with a stated speed plays at rate = min(wanted / natural, MaxRate) and the character moves at
    /// natural × rate. Without one the clip plays as authored.
    /// </summary>
    [DisallowMultipleComponent]
    [AddComponentMenu("Modelwright/Playground Controller")]
    public sealed class PlaygroundController : MonoBehaviour
    {
        [Tooltip("Meters per second when walking.")]
        public float walkSpeed = 1.2f;
        [Tooltip("Meters per second when running (Shift).")]
        public float runSpeed = 3.2f;
        [Tooltip("Degrees per second the character turns towards where it goes.")]
        public float turnSpeed = 540f;
        [Tooltip("Without keyboard input the character walks a circle of this radius (0 = it stands and idles).")]
        public float patrolRadius = 2.5f;
        [Tooltip("Seconds without input before the patrol starts.")]
        public float patrolAfter = 2f;
        [Tooltip("The Animator to drive; found among the children when empty.")]
        public Animator animator;

        /// <summary>Same as the app's MAX_LOCOMOTION_RATE.</summary>
        public const float MaxRate = 2.8f;
        public const float FadeSeconds = 0.15f;
        /// <summary>Fade from idle into walk or run.</summary>
        public const float StartFadeSeconds = 0.2f;
        /// <summary>Least swing of the feet for a stride phase, in heights.</summary>
        const float GaitMinSwingShare = 0.04f;

        struct Role
        {
            public string state;
            public int hash;
            /// <summary>Natural speed in m/s, 0 = none.</summary>
            public float speed;
            public int pace;
            public bool hasPace;
            public AnimationClip clip;
        }

        Role m_Idle, m_Walk, m_Run;
        string m_Current;
        float m_IdleFor;
        Vector3 m_PatrolCentre;
        float m_PatrolAngle;
        bool m_InputBroken;
        ModelwrightMotionBindings m_Bindings;
        RuntimeAnimatorController m_Seen;
        bool m_Bound;
        bool m_Driving;
        bool m_ResetPace;
        float m_Recheck;
        ContactFloor m_Contact;
        RuntimeAnimatorController m_ContactFor;
        bool m_ContactFull;
        bool m_ContactNoted;
        readonly System.Collections.Generic.Dictionary<string, GaitPhase> m_Gait = new System.Collections.Generic.Dictionary<string, GaitPhase>();
        readonly System.Collections.Generic.List<Transform> m_Lifted = new System.Collections.Generic.List<Transform>();
        Vector3 m_LiftLocal;
        float m_LiftNow;
        /// <summary>Common ancestor of both feet, and its height without the lift.</summary>
        Transform m_Pelvis;
        float m_RawPelvis;
        bool m_HaveRawPelvis;
        /// <summary>Rotation from +Z to the direction the model faces.</summary>
        Quaternion m_Facing = Quaternion.identity;
        Vector3 m_FacingAxis = Vector3.forward;

        /// <summary>Playback rate of the current walk or run state, 0 = as authored.</summary>
        public float Rate { get; private set; }
        /// <summary>Why the character is not driven, "" while it is.</summary>
        public string Paused { get; private set; } = "";
        /// <summary>"zh", "en" or "ja", set by the editor assembly. null = the system language.</summary>
        public static string Language { get; set; }

        static string T(string zh, string en, string ja)
        {
            if (Language != null) return Language == "zh" ? zh : Language == "ja" ? ja : en;
            switch (Application.systemLanguage)
            {
                case SystemLanguage.Chinese:
                case SystemLanguage.ChineseSimplified:
                case SystemLanguage.ChineseTraditional:
                    return zh;
                case SystemLanguage.Japanese:
                    return ja;
                default:
                    return en;
            }
        }

        void Awake()
        {
            if (animator == null) animator = GetComponentInChildren<Animator>(true);
            m_PatrolCentre = transform.position;
            FindStates();
        }

        bool Has(Role role)
        {
            if (animator == null || string.IsNullOrEmpty(role.state)) return false;
            return animator.HasState(0, role.hash) || animator.HasState(0, Animator.StringToHash(role.state)) || animator.HasState(0, Animator.StringToHash("Base Layer." + role.state));
        }

        void Pause(string why)
        {
            m_Idle = m_Walk = m_Run = default(Role);
            m_Driving = false;
            Rate = 0f;
            if (Paused != why) Debug.Log("[Modelwright] " + T("试机场演示已暂停控制角色：", "The playground demo stopped driving the character: ", "プレイグラウンドのデモはキャラクターの操作を停止しました：") + why);
            Paused = why;
        }

        static string Plain(string name) => (name ?? "").Trim().ToLowerInvariant();

        void FindStates()
        {
            m_Idle = m_Walk = m_Run = default(Role);
            m_Bound = true;
            m_Seen = animator != null ? animator.runtimeAnimatorController : null;
            m_Current = null;
            if (animator == null || m_Seen == null) { Pause(T("没有动画控制器。", "there is no Animator Controller.", "アニメーターコントローラーがありません。")); return; }
            m_Bindings = FindRecord();
            if (!RecordHolds())
            {
                Pause(T("动画控制器已被更换，或由旧版插件生成。请在模匠中重新发送该角色。", "the Animator Controller was replaced or comes from an older plugin. Send the character again from Modelwright.", "アニメーターコントローラーが別のものに変更されているか、古いプラグインで作成されています。Modelwright からキャラクターを再送信してください。"));
                return;
            }
            m_Idle = Exact("idle");
            m_Walk = Exact("walk");
            m_Run = Exact("run");
            AnimationClip[] clips = animator.runtimeAnimatorController.animationClips;
            if (clips != null)
            {
                for (int i = 0; i < clips.Length; i++)
                {
                    if (clips[i] == null || ModelwrightMotionBindings.IsOneShot(clips[i].name)) continue;
                    string n = clips[i].name;
                    if (m_Idle.state == null && ModelwrightMotionBindings.IsIdle(n)) m_Idle = Named(n);
                    else if (m_Run.state == null && ModelwrightMotionBindings.IsRun(n)) m_Run = Named(n);
                    else if (m_Walk.state == null && ModelwrightMotionBindings.IsWalk(n)) m_Walk = Named(n);
                }
                if (m_Idle.state == null)
                    for (int i = 0; i < clips.Length && m_Idle.state == null; i++)
                        if (clips[i] != null && !ModelwrightMotionBindings.IsOneShot(clips[i].name) && clips[i].name != m_Walk.state && clips[i].name != m_Run.state) m_Idle = Named(clips[i].name);
            }
            if (m_Walk.state == null) m_Walk = m_Run;
            if (m_Run.state == null) m_Run = m_Walk;
            if (m_Idle.state == null && m_Walk.state == null) { Pause(T("没有可循环播放的待机、行走或奔跑动作。", "there is no idle, walk or run clip to loop.", "ループ再生できる待機、歩行、走行のモーションがありません。")); return; }
            bool known = (m_Idle.state == null || Has(m_Idle)) && (m_Walk.state == null || Has(m_Walk)) && (m_Run.state == null || Has(m_Run));
            if (!known)
            {
                Pause(T("动画控制器中的状态已被修改。请在模匠中重新发送该角色。", "the states of the Animator Controller were changed. Send the character again from Modelwright.", "アニメーターコントローラーのステートが変更されています。Modelwright からキャラクターを再送信してください。"));
                return;
            }
            m_Driving = true;
            m_ResetPace = true;
            Paused = "";
        }

        ModelwrightMotionBindings FindRecord()
        {
            ModelwrightMotionBindings record = GetComponent<ModelwrightMotionBindings>();
            if (record == null && animator != null) record = animator.GetComponentInParent<ModelwrightMotionBindings>();
            return record;
        }

        bool RecordHolds()
        {
            return m_Bindings != null && m_Bindings.Describes(animator) && m_Bindings.entries != null && m_Bindings.entries.Count > 0;
        }

        Role Exact(string name)
        {
            Role found = default(Role);
            int count = 0;
            for (int i = 0; i < m_Bindings.entries.Count; i++)
            {
                ModelwrightMotionBindings.Entry e = m_Bindings.entries[i];
                if (Plain(e.source) != name || string.IsNullOrEmpty(e.state)) continue;
                count++;
                found = FromEntry(e);
            }
            return count == 1 ? found : default(Role);
        }

        Role FromEntry(ModelwrightMotionBindings.Entry e)
        {
            float speed = m_Bindings.SpeedsProven && e.speed > 0f ? e.speed : 0f;
            var role = new Role { state = e.state, hash = Animator.StringToHash("Base Layer." + e.state), speed = speed, clip = e.clip };
            if (!string.IsNullOrEmpty(e.speedParameter)) { role.pace = Animator.StringToHash(e.speedParameter); role.hasPace = true; }
            return role;
        }

        Role Named(string clipName)
        {
            for (int i = 0; i < m_Bindings.entries.Count; i++)
                if (m_Bindings.entries[i].clip != null && m_Bindings.entries[i].clip.name == clipName) return FromEntry(m_Bindings.entries[i]);
            return new Role { state = clipName, hash = Animator.StringToHash(clipName) };
        }

        void Update()
        {
            DropLift();
            DropTravel();
            if (animator == null) return;
            if (!m_Bound || animator.runtimeAnimatorController != m_Seen) FindStates();
            else if (m_Driving && !RecordHolds()) FindStates();
            else if (!m_Driving && (m_Recheck -= Time.unscaledDeltaTime) <= 0f)
            {
                m_Recheck = 0.5f;
                ModelwrightMotionBindings record = FindRecord();
                if (record != null && record.Describes(animator)) FindStates();
            }
            if (!m_Driving) return;
            if (m_ContactFor != animator.runtimeAnimatorController || (m_Contact != null && !m_Contact.Valid)) ReadFloors();
            if (m_ResetPace)
            {
                m_ResetPace = false;
                for (int i = 0; i < m_Bindings.entries.Count; i++)
                    if (!string.IsNullOrEmpty(m_Bindings.entries[i].speedParameter)) animator.SetFloat(m_Bindings.entries[i].speedParameter, 1f);
            }
            Vector2 move = ReadMove();
            bool run = move.sqrMagnitude > 0.01f && RunHeld();
            if (move.sqrMagnitude < 0.01f)
            {
                m_IdleFor += Time.deltaTime;
                if (patrolRadius > 0f && m_IdleFor >= patrolAfter)
                {
                    Vector3 target = m_PatrolCentre + new Vector3(Mathf.Cos(m_PatrolAngle), 0f, Mathf.Sin(m_PatrolAngle)) * patrolRadius;
                    Vector3 d = target - transform.position;
                    d.y = 0f;
                    if (d.sqrMagnitude > 1e-6f) move = new Vector2(d.x, d.z).normalized;
                }
            }
            else
            {
                m_IdleFor = 0f;
                m_PatrolCentre = transform.position;
            }
            if (move.sqrMagnitude > 0.01f)
            {
                Role role = run ? m_Run : m_Walk;
                float wanted = run ? runSpeed : walkSpeed;
                float speed = Pace(role, wanted);
                Vector3 dir = new Vector3(move.x, 0f, move.y).normalized;
                transform.position += dir * (speed * Time.deltaTime);
                // turn the model's own front, it may face +X in the file
                transform.rotation = Quaternion.RotateTowards(transform.rotation, Quaternion.LookRotation(dir, Vector3.up) * Quaternion.Inverse(m_Facing), turnSpeed * Time.deltaTime);
                if (m_IdleFor >= patrolAfter && patrolRadius > 0f) m_PatrolAngle += Time.deltaTime * speed / patrolRadius;
                Play(role);
                if (role.hasPace) animator.SetFloat(role.pace, Rate > 0f ? Rate : 1f);
            }
            else
            {
                Rate = 0f;
                Play(m_Idle);
            }
        }

        /// <summary>Sets Rate and returns the speed of the character in m/s.</summary>
        float Pace(Role role, float wanted)
        {
            Rate = 0f;
            if (!(wanted > 0f)) return 0f;
            if (!(role.speed > 0f) || !role.hasPace || !m_Bindings.TryExtraScale(out float scale)) return wanted;
            float natural = role.speed * scale;
            Rate = Mathf.Min(wanted / natural, MaxRate);
            return natural * Rate;
        }

        static string InputHelp => T("试机场演示无法读取键盘，只能自动绕圈。请在 Edit > Project Settings > Player > Other Settings 中将 Active Input Handling 设为 Both，按提示重启编辑器后再按 Play。",
            "The playground demo cannot read the keyboard, so it only walks in a circle. Set Edit > Project Settings > Player > Other Settings > Active Input Handling to Both, restart the editor when prompted, then press Play again.",
            "プレイグラウンドのデモはキーボードを読み取れないため、自動で円を描いて歩きます。Edit > Project Settings > Player > Other Settings の Active Input Handling を Both に設定し、表示に従ってエディターを再起動してから、もう一度 Play を押してください。");

        void InputBroke()
        {
            if (m_InputBroken) return;
            m_InputBroken = true;
            Debug.LogWarning("[Modelwright] " + InputHelp);
        }

        void OnGUI()
        {
            if (!m_InputBroken || !Application.isPlaying) return;
            float w = Mathf.Min(560f, Screen.width - 24f);
            GUI.Box(new Rect(12f, 12f, w, 74f), GUIContent.none);
            GUI.Label(new Rect(22f, 18f, w - 20f, 64f), InputHelp);
        }

#if MODELWRIGHT_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
        static float Held(Keyboard k, Key a, Key b) => k[a].isPressed || k[b].isPressed ? 1f : 0f;
#endif

        /// <summary>The legacy Input class throws when the project has it switched off.</summary>
        Vector2 ReadMove()
        {
#if MODELWRIGHT_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
            var k = Keyboard.current;
            if (k != null) return new Vector2(Held(k, Key.D, Key.RightArrow) - Held(k, Key.A, Key.LeftArrow), Held(k, Key.W, Key.UpArrow) - Held(k, Key.S, Key.DownArrow));
#endif
            if (m_InputBroken) return Vector2.zero;
            try
            {
                return new Vector2(Input.GetAxisRaw("Horizontal"), Input.GetAxisRaw("Vertical"));
            }
            catch (System.Exception)
            {
                InputBroke();
                return Vector2.zero;
            }
        }

        bool RunHeld()
        {
#if MODELWRIGHT_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
            var k = Keyboard.current;
            if (k != null) return k.leftShiftKey.isPressed || k.rightShiftKey.isPressed;
#endif
            if (m_InputBroken) return false;
            try { return Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift); }
            catch (System.Exception) { InputBroke(); return false; }
        }

        /// <summary>Once per controller, before the animation step: sampling leaves the bones posed.</summary>
        void ReadFloors()
        {
            m_ContactFor = animator.runtimeAnimatorController;
            m_LiftNow = 0f;
            m_FacingAxis = FacingOf(transform, ContactFloor.FootBones(animator, out _));
            m_Facing = Quaternion.LookRotation(m_FacingAxis, Vector3.up);
            m_Contact = ContactFloor.Build(transform, animator, out bool noSole);
            m_Pelvis = PelvisOf(ContactFloor.FootBones(animator, out _));
            m_HaveRawPelvis = false;
            ReadTravel();
            ReadGait();
            if (m_Contact == null)
            {
                if (noSole && !m_ContactNoted)
                {
                    m_ContactNoted = true;
                    Debug.Log("[Modelwright] " + T("试机场演示：双脚没有可用的蒙皮顶点，站立与行走切换时双脚可能陷入地面。", "Playground demo: the feet have no usable skin vertices, so they may sink into the ground when switching between standing and walking.", "プレイグラウンドのデモ：両足に使用できるスキン頂点がないため、立ちと歩きの切り替え時に足が地面に沈むことがあります。"));
                }
                return;
            }
            m_ContactFull = Keyed(m_Idle) && Keyed(m_Walk) && Keyed(m_Run);
            SampleFloor(m_Idle, true);
            SampleFloor(m_Walk, false);
            if (m_Run.state != m_Walk.state) SampleFloor(m_Run, false);
        }

        void SampleFloor(Role role, bool standing)
        {
            if (role.clip == null || string.IsNullOrEmpty(role.state)) return;
            // the lift needs a stated speed or a stride phase
            if (!standing && !(role.speed > 0f) && !m_Gait.ContainsKey(role.state)) return;
            m_Contact.Sample(role.clip, animator.gameObject, Animator.StringToHash(m_ContactFull ? "Base Layer." + role.state : role.state));
        }

        void ReadGait()
        {
            m_Gait.Clear();
            System.Collections.Generic.List<Transform> feet = ContactFloor.FootBones(animator, out _);
            if (feet.Count != 2) return;
            float height = 0f;
            bool any = false;
            Bounds all = default;
            foreach (Renderer r in animator.GetComponentsInChildren<Renderer>(true))
            {
                if (!any) { all = r.bounds; any = true; }
                else all.Encapsulate(r.bounds);
            }
            if (any) height = all.size.y;
            if (!(height > 0f)) return;
            foreach (Role role in new[] { m_Walk, m_Run })
            {
                if (role.clip == null || string.IsNullOrEmpty(role.state) || m_Gait.ContainsKey(role.state)) continue;
                if (GaitPhase.Read(role.clip, animator.gameObject, transform, feet[0], feet[1], GaitMinSwingShare * height, m_FacingAxis, out GaitPhase phase)) m_Gait[role.state] = phase;
            }
        }

        /// <summary>In step with the current gait, or where the feet pass when starting from idle.</summary>
        bool InStep(string from, Role to, out float clipTime)
        {
            clipTime = 0f;
            if (string.IsNullOrEmpty(from) || from == to.state || !m_Gait.TryGetValue(to.state, out GaitPhase b)) return false;
            if (!m_Gait.TryGetValue(from, out GaitPhase a)) { clipTime = b.anchor; return true; }
            AnimatorStateInfo info = animator.IsInTransition(0) ? animator.GetNextAnimatorStateInfo(0) : animator.GetCurrentAnimatorStateInfo(0);
            float time = (info.normalizedTime - Mathf.Floor(info.normalizedTime)) * a.duration;
            float fromRate = info.speed * info.speedMultiplier;
            clipTime = GaitPhase.Matched(a, time, b, fromRate, IncomingRate(to), FadeSeconds);
            return true;
        }

        float IncomingRate(Role to) => to.hasPace && Rate > 0f ? Rate : 1f;

        /// <summary>Mode 1 is AnimatePhysics up to Unity 2022, Fixed after it.</summary>
        float AnimatorDelta() => animator.updateMode == AnimatorUpdateMode.UnscaledTime ? Time.unscaledDeltaTime : (int)animator.updateMode == 1 ? Time.fixedDeltaTime : Time.deltaTime;

        /// <summary>Facing at rest, from each foot toward its first child (the toes). +Z when the feet disagree by more
        /// than 120° or have no children. Tripo rigs face +X or -X.</summary>
        static Vector3 FacingOf(Transform frame, System.Collections.Generic.List<Transform> feet)
        {
            Vector3 sum = Vector3.zero;
            int found = 0;
            foreach (Transform foot in feet)
            {
                if (foot.childCount == 0) continue;
                Vector3 d = frame.InverseTransformPoint(foot.GetChild(0).position) - frame.InverseTransformPoint(foot.position);
                d.y = 0f;
                if (d.sqrMagnitude < 1e-10f) continue;
                sum += d.normalized;
                found++;
            }
            if (found < 2 || sum.magnitude < 1f) return Vector3.forward;
            Vector3 facing = sum.normalized;
            // cos 3°
            if (Vector3.Dot(facing, Vector3.forward) > 0.99863f) return Vector3.forward;
            return facing;
        }

        bool Keyed(Role role) => role.clip == null || string.IsNullOrEmpty(role.state) || animator.HasState(0, Animator.StringToHash("Base Layer." + role.state));

        /// <summary>Least horizontal travel per cycle, in model units.</summary>
        const float MinTravel = 0.02f;
        struct Travel
        {
            public Transform bone;
            public Vector3 local;
        }
        /// <summary>By short name hash and full path hash.</summary>
        readonly System.Collections.Generic.Dictionary<int, Travel> m_Travel = new System.Collections.Generic.Dictionary<int, Travel>();
        readonly System.Collections.Generic.List<Travel> m_TravelApplied = new System.Collections.Generic.List<Travel>();

        /// <summary>Horizontal travel of the walk and run clips per cycle, removed while they play.</summary>
        void ReadTravel()
        {
            m_Travel.Clear();
            m_TravelApplied.Clear();
            if (m_Pelvis == null) return;
            var chain = new System.Collections.Generic.List<Transform>();
            for (Transform t = m_Pelvis; t != null && t != animator.transform && t != transform; t = t.parent) chain.Add(t);
            foreach (Role role in new[] { m_Walk, m_Run })
            {
                if (role.clip == null || string.IsNullOrEmpty(role.state) || !(role.clip.length > 0f)) continue;
                var starts = new Vector3[chain.Count];
                role.clip.SampleAnimation(animator.gameObject, 0f);
                for (int i = 0; i < chain.Count; i++) starts[i] = chain[i].localPosition;
                role.clip.SampleAnimation(animator.gameObject, role.clip.length);
                Travel best = default(Travel);
                float most = MinTravel;
                for (int i = 0; i < chain.Count; i++)
                {
                    Transform parent = chain[i].parent;
                    if (parent == null) continue;
                    Vector3 model = transform.InverseTransformVector(parent.TransformVector(chain[i].localPosition - starts[i]));
                    var horizontal = new Vector3(model.x, 0f, model.z);
                    if (horizontal.magnitude < most) continue;
                    most = horizontal.magnitude;
                    best = new Travel { bone = chain[i], local = parent.InverseTransformVector(transform.TransformVector(horizontal)) };
                }
                if (best.bone == null) continue;
                m_Travel[Animator.StringToHash(role.state)] = best;
                m_Travel[Animator.StringToHash("Base Layer." + role.state)] = best;
            }
        }

        void LevelTravel()
        {
            m_TravelApplied.Clear();
            if (m_Travel.Count == 0) return;
            if (animator.IsInTransition(0))
            {
                float w = Mathf.Clamp01(animator.GetAnimatorTransitionInfo(0).normalizedTime);
                ApplyTravel(animator.GetCurrentAnimatorStateInfo(0), 1f - w);
                ApplyTravel(animator.GetNextAnimatorStateInfo(0), w);
            }
            else
            {
                ApplyTravel(animator.GetCurrentAnimatorStateInfo(0), 1f);
            }
        }

        void ApplyTravel(AnimatorStateInfo info, float weight)
        {
            if (!(weight > 0f)) return;
            if (!m_Travel.TryGetValue(info.fullPathHash, out Travel travel) && !m_Travel.TryGetValue(info.shortNameHash, out travel)) return;
            if (travel.bone == null) return;
            Vector3 offset = travel.local * ((info.normalizedTime - Mathf.Floor(info.normalizedTime)) * weight);
            travel.bone.localPosition -= offset;
            m_TravelApplied.Add(new Travel { bone = travel.bone, local = offset });
        }

        void DropTravel()
        {
            for (int i = 0; i < m_TravelApplied.Count; i++) if (m_TravelApplied[i].bone != null) m_TravelApplied[i].bone.localPosition += m_TravelApplied[i].local;
            m_TravelApplied.Clear();
        }

        void LateUpdate()
        {
            if (m_Driving && animator != null) LevelTravel();
            if (!m_Driving || m_Contact == null || animator == null) { m_LiftNow = 0f; m_HaveRawPelvis = false; return; }
            float target = 0f;
            if (animator.IsInTransition(0))
            {
                AnimatorStateInfo from = animator.GetCurrentAnimatorStateInfo(0);
                AnimatorStateInfo to = animator.GetNextAnimatorStateInfo(0);
                target = m_ContactFull ? m_Contact.Lift(from.fullPathHash, to.fullPathHash) : m_Contact.Lift(from.shortNameHash, to.shortNameHash);
            }
            float step = m_Contact.MaxSpeed * Time.deltaTime;
            float move = Mathf.Clamp(target, m_LiftNow - step, m_LiftNow + step) - m_LiftNow;
            if (m_Pelvis != null)
            {
                float raw = transform.InverseTransformPoint(m_Pelvis.position).y;
                float pose = m_HaveRawPelvis ? raw - m_RawPelvis : 0f;
                m_RawPelvis = raw;
                m_HaveRawPelvis = true;
                float budget = m_Contact.BodySpeed * Time.deltaTime;
                if (move * pose > 0f && Mathf.Abs(move + pose) > budget) move = Mathf.Sign(move) * Mathf.Max(0f, budget - Mathf.Abs(pose));
            }
            m_LiftNow += move;
            float lift = m_LiftNow;
            if (!(lift > 0f)) { m_LiftNow = 0f; return; }
            Vector3 world = transform.TransformVector(new Vector3(0f, lift, 0f));
            Transform parent = animator.transform;
            m_LiftLocal = parent.InverseTransformVector(world);
            for (int i = 0; i < parent.childCount; i++)
            {
                Transform child = parent.GetChild(i);
                child.localPosition += m_LiftLocal;
                m_Lifted.Add(child);
            }
        }

        /// <summary>Lowest common ancestor of the feet, null when it is not below the Animator.</summary>
        Transform PelvisOf(System.Collections.Generic.List<Transform> feet)
        {
            if (feet.Count < 2) return null;
            var up = new System.Collections.Generic.HashSet<Transform>();
            for (Transform x = feet[0].parent; x != null; x = x.parent) up.Add(x);
            for (Transform x = feet[1].parent; x != null; x = x.parent)
                if (up.Contains(x)) return x == transform || x == animator.transform ? null : x;
            return null;
        }

        void DropLift()
        {
            for (int i = 0; i < m_Lifted.Count; i++) if (m_Lifted[i] != null) m_Lifted[i].localPosition -= m_LiftLocal;
            m_Lifted.Clear();
            m_LiftLocal = Vector3.zero;
        }

        void OnDisable()
        {
            DropLift();
            DropTravel();
            m_LiftNow = 0f;
        }

        void Play(Role role)
        {
            if (animator == null || string.IsNullOrEmpty(role.state) || role.state == m_Current) return;
            string from = m_Current;
            m_Current = role.state;
            // CrossFadeInFixedTime takes the offset in state seconds: clip seconds divided by the playback rate. The
            // outgoing state steps on in the same frame, hence AnimatorDelta.
            float offset = InStep(from, role, out float clipTime) ? clipTime / IncomingRate(role) + AnimatorDelta() : 0f;
            bool standing = from == m_Idle.state && !animator.IsInTransition(0);
            float fade = standing && (role.state == m_Walk.state || role.state == m_Run.state) ? StartFadeSeconds : FadeSeconds;
            animator.CrossFadeInFixedTime(role.hash, fade, 0, offset);
        }
    }
}
