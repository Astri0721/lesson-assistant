' 课程助手 · 启动器（无窗口拉起面板服务 + 打开浏览器）
' 由桌面快捷方式「课程助手」调用；也可以直接双击运行。
Option Explicit

Dim fso, shell, root, url, nodeExe, i
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
url = "http://127.0.0.1:43130/"

If Not ServerAlive(url & "api/health") Then
  If fso.FileExists("D:\Nodejs 2026\node.exe") Then
    nodeExe = "D:\Nodejs 2026\node.exe"
  Else
    nodeExe = "node"
  End If
  shell.CurrentDirectory = root
  shell.Run """" & nodeExe & """ web\server.mjs --no-open", 0, False
  For i = 1 To 50
    WScript.Sleep 200
    If ServerAlive(url & "api/health") Then Exit For
  Next
End If

shell.Run url, 1, False

Function ServerAlive(u)
  On Error Resume Next
  Dim xhr
  Set xhr = CreateObject("MSXML2.XMLHTTP")
  xhr.Open "GET", u, False
  xhr.Send
  ServerAlive = (Err.Number = 0 And xhr.Status = 200)
  Err.Clear
  On Error GoTo 0
End Function
