; electron-builder `nsis.include`
; MW_INSTALLER_LANG sets the starting language of an installer: 1033 English, 1041 Japanese, else Chinese
; (scripts/dist-languages.mjs). The app picks up the chosen language at its next start.

!macro customHeader
  !if "$%MW_INSTALLER_LANG%" == "1033"
    !define MUI_LANGDLL_WINDOWTITLE "Installer Language"
    !define MUI_LANGDLL_INFO "Select a language."
  !else
    !if "$%MW_INSTALLER_LANG%" == "1041"
      !define MUI_LANGDLL_WINDOWTITLE "インストーラーの言語"
      !define MUI_LANGDLL_INFO "言語を選択してください。"
    !else
      !define MUI_LANGDLL_WINDOWTITLE "安装语言"
      !define MUI_LANGDLL_INFO "请选择语言。"
    !endif
  !endif
!macroend

!macro preInit
  !if "$%MW_INSTALLER_LANG%" == "1033"
    StrCpy $LANGUAGE 1033
  !else
    !if "$%MW_INSTALLER_LANG%" == "1041"
      StrCpy $LANGUAGE 1041
    !else
      StrCpy $LANGUAGE 2052
    !endif
  !endif
!macroend

; a silent install keeps the app's current language
!macro customInstall
  ${ifNot} ${Silent}
    StrCpy $0 "en"
    ${if} $LANGUAGE == 2052
      StrCpy $0 "zh-CN"
    ${elseif} $LANGUAGE == 1041
      StrCpy $0 "ja"
    ${endIf}
    FileOpen $1 "$INSTDIR\resources\install-language.txt" w
    FileWrite $1 "$0"
    FileClose $1
    ; read back by the uninstaller
    WriteRegStr HKCU "Software\Modelwright\Installer" "Language" "$LANGUAGE"
  ${endIf}

  ; shortcut tooltips and the installed-apps comment in the installed language
  StrCpy $4 $LANGUAGE
  ${if} ${Silent}
    ReadRegStr $4 HKCU "Software\Modelwright\Installer" "Language"
  ${endIf}
  StrCpy $5 ""
  ${if} $4 == 1033
    StrCpy $5 "AI 3D generation workbench for game development: one click to a 3D model, straight into your game engine"
  ${elseif} $4 == 1041
    StrCpy $5 "ゲーム開発向け AI 3D 生成ワークベンチ：ワンクリックで 3D モデルを生成し、そのままゲームエンジンへ"
  ${elseif} $4 == 2052
    StrCpy $5 "${APP_DESCRIPTION}"
  ${endIf}
  ${if} $5 != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Comments" "$5"
    ReadRegStr $6 HKCU "Software\Modelwright\Installer" "ShortcutLanguage"
    ${ifNot} ${Silent}
    ${orIf} $6 != $4
      ${if} ${FileExists} "$newStartMenuLink"
        CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "$5"
        ClearErrors
        WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
      ${endIf}
      ${if} ${FileExists} "$newDesktopLink"
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "$5"
        ClearErrors
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      ${endIf}
      WriteRegStr HKCU "Software\Modelwright\Installer" "ShortcutLanguage" "$4"
    ${endIf}
  ${endIf}
!macroend

!include "uninstallLibrary.nsh"
!ifdef BUILD_UNINSTALLER
  !insertmacro MW_LIBRARY_FUNCTIONS "un."
!endif

!macro customUnInit
  ReadRegStr $0 HKCU "Software\Modelwright\Installer" "Language"
  ${if} $0 == 2052
  ${orIf} $0 == 1033
  ${orIf} $0 == 1041
    StrCpy $LANGUAGE $0
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; app data and library belong to the current user
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endIf}
    ; caches and the bridge discovery folder
    Push "$LOCALAPPDATA\modelwright-updater"
    Call un.mwRemoveFolder
    Push "$PROFILE\.modelwright"
    Call un.mwRemoveFolder
    Push "$TEMP\modelwright-assembly"
    Call un.mwRemoveFolder
    DeleteRegKey HKCU "Software\Modelwright\Installer"
    DeleteRegKey /ifempty HKCU "Software\Modelwright"
    ${if} $LANGUAGE == 2052
      StrCpy $2 "同时删除本机的应用数据？$\r$\n将删除 $APPDATA\${APP_FILENAME} 中的设置、已保存的密钥、资产清单数据库、日志和缓存。$\r$\n不含资产库中的模型文件。"
      StrCpy $3 "同时删除资产库中的模型文件？$\r$\n将删除 $DOCUMENTS\Modelwright 中资产库的全部模型、输入图片和缩略图，删除后无法恢复。$\r$\n该文件夹中的其他文件将保留。"
    ${elseif} $LANGUAGE == 1041
      StrCpy $2 "この PC のアプリデータも削除しますか？$\r$\n$APPDATA\${APP_FILENAME} 内の設定、保存した API キー、アセット一覧のデータベース、ログ、キャッシュを削除します。$\r$\nライブラリのモデルファイルは含まれません。"
      StrCpy $3 "ライブラリのモデルファイルも削除しますか？$\r$\n$DOCUMENTS\Modelwright 内のライブラリにあるすべてのモデル、入力画像、サムネイルを削除します。削除すると元に戻せません。$\r$\nこのフォルダー内のその他のファイルは残ります。"
    ${else}
      StrCpy $2 "Also delete the app data on this computer?$\r$\nThis deletes the settings, saved API keys, asset database, logs and caches in $APPDATA\${APP_FILENAME}.$\r$\nModel files in the asset library are not included."
      StrCpy $3 "Also delete the model files in the asset library?$\r$\nThis deletes all models, input images and thumbnails of the asset library in $DOCUMENTS\Modelwright. This cannot be undone.$\r$\nOther files in that folder are kept."
    ${endIf}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$2" /SD IDNO IDYES mw_deleteData IDNO mw_keepData
    mw_deleteData:
      Push "$APPDATA\${APP_FILENAME}"
      Call un.mwRemoveFolder
      !ifdef APP_PRODUCT_FILENAME
        Push "$APPDATA\${APP_PRODUCT_FILENAME}"
        Call un.mwRemoveFolder
      !endif
    mw_keepData:
    ${if} ${FileExists} "$DOCUMENTS\Modelwright\assets\ast_*"
    ${orIf} ${FileExists} "$DOCUMENTS\Modelwright\inputs\img_*"
    ${orIf} ${FileExists} "$DOCUMENTS\Modelwright\.trash\ast_*"
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$3" /SD IDNO IDYES mw_deleteLibrary IDNO mw_keepLibrary
      mw_deleteLibrary:
        Push "$DOCUMENTS\Modelwright"
        Call un.mwDeleteOwnedLibrary
      mw_keepLibrary:
    ${endIf}
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
  ${endIf}
!macroend
