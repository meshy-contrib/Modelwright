; Removes the library's entries from Documents\Modelwright, same names as `libraryEntryName` in the app:
;   assets\ .trash\   ast_ + 20 id characters
;   inputs\           img_ + 20 id characters + extension
; UN is the function prefix ("un." in the uninstaller).

!include "LogicLib.nsh"

!macro MW_LIBRARY_FUNCTIONS UN

; $R3 = name, $R4 = "asset" or "picture" -> $R5 = 1 for a library name, else 0. Uses $R6-$R9.
Function ${UN}mwIsLibraryName
  StrCpy $R6 $R3 4
  ${If} $R4 == "picture"
    StrCmpS $R6 "img_" 0 mwNameNo
  ${Else}
    StrCmpS $R6 "ast_" 0 mwNameNo
  ${EndIf}
  ; 20 characters of the id alphabet (shared/common.ts newId)
  StrCpy $R7 4
  mwNameId:
    StrCpy $R8 $R3 1 $R7
    StrCpy $R5 0
    mwNameIdAlphabet:
      StrCpy $R9 "0123456789abcdefghjkmnpqrstvwxyz" 1 $R5
      StrCmp $R9 "" mwNameNo
      StrCmpS $R9 $R8 mwNameIdNext
      IntOp $R5 $R5 + 1
      Goto mwNameIdAlphabet
    mwNameIdNext:
    IntOp $R7 $R7 + 1
    IntCmp $R7 24 0 mwNameId 0
  ; picture extension: "." and 1-24 letters, digits or dots
  StrCpy $R6 $R3 "" 24
  StrCmp $R6 "" mwNameYes
  StrCmp $R4 "picture" 0 mwNameNo
  StrCpy $R8 $R6 1
  StrCmp $R8 "." 0 mwNameNo
  StrLen $R7 $R6
  IntCmp $R7 2 0 mwNameNo 0
  IntCmp $R7 25 0 0 mwNameNo
  StrCpy $R7 1
  mwNameExt:
    StrCpy $R8 $R6 1 $R7
    StrCmp $R8 "" mwNameYes
    StrCpy $R5 0
    mwNameExtAlphabet:
      StrCpy $R9 "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ." 1 $R5
      StrCmp $R9 "" mwNameNo
      StrCmpS $R9 $R8 mwNameExtNext
      IntOp $R5 $R5 + 1
      Goto mwNameExtAlphabet
    mwNameExtNext:
    IntOp $R7 $R7 + 1
    Goto mwNameExt
  mwNameYes:
    StrCpy $R5 1
    Return
  mwNameNo:
    StrCpy $R5 0
FunctionEnd

; $R1 = folder -> $R5 = 1 for a junction, a symbolic link or an unreadable folder, else 0
Function ${UN}mwIsLink
  System::Call 'kernel32::GetFileAttributesW(w R1) i .R5'
  IntCmp $R5 -1 mwLinkYes
  IntOp $R5 $R5 & 0x400
  IntCmp $R5 0 mwLinkNo mwLinkYes mwLinkYes
  mwLinkYes:
    StrCpy $R5 1
    Return
  mwLinkNo:
    StrCpy $R5 0
FunctionEnd

; Push path, call: removes a file, a folder with its content, or a link itself.
; (NSIS `RMDir /r` follows junctions and deletes the files behind them.)
Function ${UN}mwRemoveTree
  Exch $0
  Push $1
  Push $2
  Push $3
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r3'
  IntCmp $3 -1 mwTreeDone
  IntOp $1 $3 & 0x400
  IntCmp $1 0 mwTreeOwn
  ; links: RMDir for folders, Delete for files
  IntOp $1 $3 & 0x10
  IntCmp $1 0 mwTreeFile
  RMDir "$0"
  Goto mwTreeDone
  mwTreeOwn:
  IntOp $1 $3 & 0x10
  IntCmp $1 0 mwTreeFile
  FindFirst $1 $2 "$0\*"
  mwTreeLoop:
    StrCmp $2 "" mwTreeEnd
    StrCmp $2 "." mwTreeNext
    StrCmp $2 ".." mwTreeNext
    Push "$0\$2"
    Call ${UN}mwRemoveTree
    mwTreeNext:
    FindNext $1 $2
    Goto mwTreeLoop
  mwTreeEnd:
  FindClose $1
  RMDir "$0"
  Goto mwTreeDone
  mwTreeFile:
  Delete "$0"
  mwTreeDone:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Push folder, call: removes its content and the folder; the folder itself may be a link.
Function ${UN}mwRemoveFolder
  Exch $0
  Push $1
  Push $2
  ${If} ${FileExists} "$0\*.*"
    FindFirst $1 $2 "$0\*"
    mwFolderLoop:
      StrCmp $2 "" mwFolderEnd
      StrCmp $2 "." mwFolderNext
      StrCmp $2 ".." mwFolderNext
      Push "$0\$2"
      Call ${UN}mwRemoveTree
      mwFolderNext:
      FindNext $1 $2
      Goto mwFolderLoop
    mwFolderEnd:
    FindClose $1
    RMDir "$0"
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; $R1 = folder, $R4 = "asset" or "picture": removes the library entries, then the folder if empty. Uses $R2, $R3, $R5-$R9.
Function ${UN}mwTakeOwnEntries
  ${IfNot} ${FileExists} "$R1\*.*"
    Return
  ${EndIf}
  Call ${UN}mwIsLink
  ${If} $R5 == 1
    Return
  ${EndIf}
  FindFirst $R2 $R3 "$R1\*"
  mwEntriesLoop:
    StrCmp $R3 "" mwEntriesDone
    StrCmp $R3 "." mwEntriesNext
    StrCmp $R3 ".." mwEntriesNext
    Call ${UN}mwIsLibraryName
    StrCmp $R5 1 0 mwEntriesNext
    Push "$R1\$R3"
    Call ${UN}mwRemoveTree
    mwEntriesNext:
    FindNext $R2 $R3
    Goto mwEntriesLoop
  mwEntriesDone:
  FindClose $R2
  RMDir "$R1"
FunctionEnd

; Push library folder, call.
Function ${UN}mwDeleteOwnedLibrary
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  StrCpy $R4 "asset"
  StrCpy $R1 "$R0\assets"
  Call ${UN}mwTakeOwnEntries
  StrCpy $R1 "$R0\.trash"
  Call ${UN}mwTakeOwnEntries
  StrCpy $R4 "picture"
  StrCpy $R1 "$R0\inputs"
  Call ${UN}mwTakeOwnEntries
  Delete "$R0\.modelwright-move-in-progress"
  RMDir "$R0"
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

!macroend
