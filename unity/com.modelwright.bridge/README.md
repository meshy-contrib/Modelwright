# Modelwright Bridge

[中文](#中文) | [English](#english) | [日本語](#日本語)

## 中文

把模匠（Modelwright）生成的 3D 模型一键发送到 Unity，自动配好导入设置、材质（Built-in / URP / HDRP）和带 LODGroup、碰撞体的预制体，并放入场景。

支持 Unity 2022.3 LTS、Unity 6 和团结引擎 1.x。

**安装**：在模匠的「引擎」页连接项目时自动安装。手动安装时，把 `com.modelwright.bridge` 文件夹复制到 `<项目>/Packages/`。

**使用**

1. 打开 **Tools ▸ Modelwright ▸ Bridge**，启动模匠后窗口显示已连接。
2. 在模匠里点击「发送到 Unity」，或在本窗口的「资产库」里选中资产导入。
3. 模型、贴图、材质和预制体在 `Assets/Modelwright/<名称>_<编号>/`。
4. GLB 模型需要 glTF 导入器，窗口顶部有「安装 glTFast」按钮。
5. 切换渲染管线后，选中资产文件夹，点击 **Assets ▸ Modelwright ▸ 重新生成材质与预制体 (Rebuild Materials and Prefab)**。
6. 试玩带动作的角色：选中预制体，打开 **Tools ▸ Modelwright ▸ 试机场 Playground**，进入播放模式后用 WASD 行走，按住 Shift 奔跑。

再次发送同一资产会就地更新。你改过的文件会保留，新文件写在旁边，如 `Body_2.mat`。

设置在窗口的「设置」页或 **Project Settings ▸ Modelwright Bridge**。

**卸载**：删除 `Packages/com.modelwright.bridge`。

## English

Sends 3D models made with Modelwright to Unity in one click. The plugin sets up the import settings, the materials (Built-in / URP / HDRP) and a prefab with LODGroup and colliders, and places it in the scene.

Works with Unity 2022.3 LTS, Unity 6 and Tuanjie 1.x.

**Install**: connecting a project on the Engine page of Modelwright installs it. By hand, copy the `com.modelwright.bridge` folder to `<project>/Packages/`.

**Use**

1. Open **Tools ▸ Modelwright ▸ Bridge** and start Modelwright; the window shows the connection.
2. Press "Send to Unity" in Modelwright, or import an asset from the Library tab of this window.
3. Model, textures, materials and prefab are in `Assets/Modelwright/<name>_<id>/`.
4. GLB models need a glTF importer; the window has an "Install glTFast" button.
5. After switching the render pipeline, select the asset folder and choose **Assets ▸ Modelwright ▸ 重新生成材质与预制体 (Rebuild Materials and Prefab)**.
6. To play a character with animations, select its prefab and open **Tools ▸ Modelwright ▸ 试机场 Playground**. In Play Mode, WASD walks and Shift runs.

Sending an asset again updates it in place. Files you edited are kept and the new ones go beside them, such as `Body_2.mat`.

Settings are on the Settings tab of the window or under **Project Settings ▸ Modelwright Bridge**.

**Uninstall**: delete `Packages/com.modelwright.bridge`.

## 日本語

Modelwright で作った 3D モデルをワンクリックで Unity に送ります。インポート設定、マテリアル（Built-in / URP / HDRP）、LODGroup とコライダー付きのプレハブを自動で作成し、シーンに配置します。

Unity 2022.3 LTS、Unity 6、Tuanjie 1.x に対応しています。

**インストール**：Modelwright の「エンジン」ページでプロジェクトを接続すると自動でインストールされます。手動の場合は `com.modelwright.bridge` フォルダーを `<プロジェクト>/Packages/` にコピーします。

**使い方**

1. **Tools ▸ Modelwright ▸ Bridge** を開き、Modelwright を起動すると接続状態が表示されます。
2. Modelwright で「Unity に送信」を押すか、このウィンドウの「ライブラリ」からアセットを読み込みます。
3. モデル、テクスチャ、マテリアル、プレハブは `Assets/Modelwright/<名前>_<ID>/` にあります。
4. GLB モデルには glTF インポーターが必要です。ウィンドウ上部の「glTFast をインストール」から追加できます。
5. レンダーパイプラインを切り替えたら、アセットのフォルダーを選んで **Assets ▸ Modelwright ▸ 重新生成材质与预制体 (Rebuild Materials and Prefab)** を実行します。
6. モーション付きのキャラクターを動かすには、プレハブを選んで **Tools ▸ Modelwright ▸ 试机场 Playground** を開きます。Play モードでは WASD で歩き、Shift で走ります。

同じアセットをもう一度送ると上書き更新されます。編集したファイルは残り、新しいファイルは `Body_2.mat` のように隣に作られます。

設定はウィンドウの「設定」タブか **Project Settings ▸ Modelwright Bridge** にあります。

**アンインストール**：`Packages/com.modelwright.bridge` を削除します。
