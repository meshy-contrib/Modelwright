# unity/tools

改插件时用的检查工具。

| 文件 | 用途 |
|---|---|
| `check-compile.ps1` | 不装 Unity，用 `csc` 对着 `stubs/UnityApiStubs.cs` 编译插件（Unity 2022.3、团结 1.x、Unity 6），再检查禁用的 API 和包配置 |
| `gen-package-files.mjs` | 重新生成包里的 `.meta`，核对版本号和文件；`--check` 只核对 |
| `stubs/UnityApiStubs.cs` | 插件用到的 Unity API 签名，用到新 API 时按官方文档补上 |
| `shipped-plugin-versions.json` | 已发布的插件版本 |

```powershell
powershell -ExecutionPolicy Bypass -File unity\tools\check-compile.ps1
node unity/tools/gen-package-files.mjs --check
```

`check-compile.ps1` 需要 Visual Studio 或 Build Tools（2019 / 2022，勾选「.NET 桌面生成工具」）和 .NET Framework 4.7.2 目标包。`csc.exe` 不在默认位置时用 `-Csc <路径>` 指定。
