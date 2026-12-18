; update.iss - "Nekuro Update.exe": for people who have the app from an older
; Setup. It brings the app's own code up to date, once; from then on the app updates
; itself. It is small, because Electron, Node and the settings of the PC stay.
;
; Built by scripts\setup.mjs, which also passes ElectronVersion: with another Electron
; the new code may not run, so the whole Setup is needed then.

#include "common.iss"

[Setup]
OutputBaseFilename=Nekuro Update
; The folder is the one the app is in (InitializeSetup finds it).
DefaultDirName={code:FoundDir}
UsePreviousAppDir=no
DisableDirPage=yes
DisableReadyPage=yes

[CustomMessages]
en.Welcome=This updates the app to version {#AppVersion}. Local Agent is called Nekuro now.%n%nYour tasks, your settings and the Qwen4 model stay as they are. After this, new versions come inside the app.
ru.Welcome=Приложение будет обновлено до версии {#AppVersion}. Local Agent теперь называется Nekuro.%n%nВаши задачи, настройки и модель Qwen4 останутся как есть. Дальше новые версии будут приходить прямо в приложении.
en.NotFound=Nekuro (Local Agent) was not found on this PC. Do you want to show the folder where it is?
ru.NotFound=Nekuro (Local Agent) не найден на этом компьютере. Показать папку, в которой он находится?
en.Choose=Choose the folder with "Nekuro.exe" or "Local Agent.exe" in it.
ru.Choose=Выберите папку, в которой лежит «Nekuro.exe» или «Local Agent.exe».
en.UseSetup=Nekuro is not in that folder or not on this PC. Use "Nekuro Setup.exe" instead.
ru.UseSetup=Nekuro нет в этой папке или на этом компьютере. Используйте файл «Nekuro Setup.exe».
en.NeedsSetup=This version of the app is too old for the small update. Use "Nekuro Setup.exe" instead. It keeps your tasks and the model.
ru.NeedsSetup=Эта версия приложения слишком старая для маленького обновления. Используйте файл «Nekuro Setup.exe»: задачи и модель сохранятся.

[Files]
Source: "{#SourceDir}\resources\app\src\*"; DestDir: "{app}\resources\app\src"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#SourceDir}\resources\app\extension\*"; DestDir: "{app}\resources\app\extension"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#SourceDir}\resources\app\package.json"; DestDir: "{app}\resources\app"; Flags: ignoreversion

[InstallDelete]
; The old code goes completely. config and runtime stay: they belong to this PC.
Type: filesandordirs; Name: "{app}\resources\app\src"
Type: filesandordirs; Name: "{app}\resources\app\extension"
Type: files; Name: "{app}\resources\app\LocalAgent.apk"

[Code]
var
  Found: String;

procedure InitializeWizard;
begin
  WizardForm.WelcomeLabel2.Caption := CustomMessage('Welcome');
end;

// Where the app is, whether the new code fits to it, and whether it may be changed.
function InitializeSetup: Boolean;
var
  Dir: String;
  Electron: AnsiString;
begin
  Result := False;
  // With administrator rights it was started by MayChange, which names the folder.
  Dir := RemoveBackslashUnlessRoot(ExpandConstant('{param:DIR|}'));
  if Dir = '' then
    Dir := InstalledDir;
  if (Dir = '') and not WizardSilent then
    if MsgBox(CustomMessage('NotFound'), mbConfirmation, MB_YESNO) = IDYES then
      if not BrowseForFolder(CustomMessage('Choose'), Dir, False) then
        Exit;
  if (Dir = '') or (ProgramIn(Dir) = '') then
  begin
    SuppressibleMsgBox(CustomMessage('UseSetup'), mbError, MB_OK, IDOK);
    Exit;
  end;
  if not LoadStringFromFile(AddBackslash(Dir) + 'version', Electron) or (Trim(String(Electron)) <> '{#ElectronVersion}')
    or not FileExists(AddBackslash(Dir) + 'resources\app\runtime\node.exe') or not DirExists(AddBackslash(Dir) + 'resources\app\runtime\msvc') then
  begin
    SuppressibleMsgBox(CustomMessage('NeedsSetup'), mbError, MB_OK, IDOK);
    Exit;
  end;
  Found := Dir;
  Result := MayChange(Dir);
end;

function FoundDir(Param: String): String;
begin
  Result := Found;
end;
