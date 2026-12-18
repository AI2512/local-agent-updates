; common.iss - what "Nekuro Setup.exe" and "Nekuro Update.exe" share: who
; the app is, how it is closed, and how it is removed. Both write the same uninstaller,
; so it must be the same in both.

#define AppName "Nekuro"
#define AppExe "Nekuro.exe"
; Its name up to version 1.0.0: the program file and the shortcuts of an older Setup.
#define OldName "Local Agent"
#define OldExe "Local Agent.exe"
#define AppGuid "8C2B6E0B-5B0E-4E57-9A43-6D1B7B0F4A21"

[Setup]
; Never change AppId: Windows finds the installed copy by it.
AppId={{{#AppGuid}}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Nekuro
VersionInfoVersion={#AppVersion}
; For this user only: no administrator question.
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; The oldest Windows 10 with curl.exe and tar.exe, which the model setup uses.
MinVersion=10.0.17763
DisableProgramGroupPage=yes
DisableWelcomePage=no
OutputDir={#OutputDir}
SetupIconFile={#SourceDir}\resources\app\src\ui\assets\app.ico
UninstallDisplayIcon={app}\resources\app\src\ui\assets\app.ico
UninstallDisplayName={#AppName}
WizardStyle=modern dynamic
Compression=lzma2/max
SolidCompression=yes
; One thread and a smaller dictionary: the build must not take the PC from a working model.
LZMANumBlockThreads=1
LZMADictionarySize=65536
CloseApplications=no
RestartApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[CustomMessages]
en.StillOpen=Nekuro is still open. Close it (also its icon next to the clock), then choose Retry.
ru.StillOpen=Nekuro ещё открыт. Закройте его (и значок рядом с часами), затем нажмите «Повторить».
en.CloseNow=Nekuro is open and does not close by itself.%n%nClose it now? If Qwen is working, his task stops there, and you can continue it later.
ru.CloseNow=Nekuro открыт и сам не закрывается.%n%nЗакрыть его сейчас? Если Qwen работает, задача остановится на этом месте, и её можно будет продолжить позже.
en.NeedsAdmin=Nekuro is in a folder that only an administrator can change:%n%n%1%n%nWindows asks for your permission next.
ru.NeedsAdmin=Nekuro находится в папке, которую может изменять только администратор:%n%n%1%n%nСейчас Windows попросит у вас разрешение.
en.NoWrite=Windows does not allow changes in this folder:%n%n%1%n%nAn antivirus or "Controlled folder access" in Windows Security may block it. Allow this file there, or turn that off for a moment, and try again.
ru.NoWrite=Windows не разрешает изменения в этой папке:%n%n%1%n%nВозможно, их блокирует антивирус или «Контролируемый доступ к папкам» в «Безопасности Windows». Разрешите там этот файл или ненадолго отключите защиту и попробуйте снова.
en.DeleteModel=Delete the downloaded Qwen4 too?%n%n%1%n%nChoose No if you want to use it again later: it is a 35 GB download.
ru.DeleteModel=Удалить и скачанную модель Qwen4?%n%n%1%n%nВыберите «Нет», если она ещё понадобится: это загрузка на 35 ГБ.
en.DeleteTasks=Delete your tasks and settings of Nekuro too?
ru.DeleteTasks=Удалить также ваши задачи и настройки Nekuro?

[UninstallDelete]
; What TakeNewName makes is not in the uninstaller's own list.
Type: files; Name: "{app}\{#AppExe}"
Type: files; Name: "{autoprograms}\{#AppName}.lnk"
Type: files; Name: "{autodesktop}\{#AppName}.lnk"

[Run]
Filename: "{code:ProgramFile}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent; Check: not IsAdmin
; With administrator rights the app is opened through Explorer, so that it (and Qwen) does not get them.
Filename: "{win}\explorer.exe"; Parameters: """{code:ProgramFile}"""; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent; Check: IsAdmin

[Code]
// ---------------------------------------------------------------- its name
//
// Up to version 1.0.0 the app was called Local Agent. An app from then is found, closed
// and opened by its old program file until it has the new one.

// The program file in this folder, or ''.
function ProgramIn(Dir: String): String;
begin
  Result := AddBackslash(Dir) + '{#AppExe}';
  if not FileExists(Result) then
    Result := AddBackslash(Dir) + '{#OldExe}';
  if not FileExists(Result) then
    Result := '';
end;

function ProgramFile(Param: String): String;
begin
  Result := ProgramIn(ExpandConstant('{app}'));
end;

// A shortcut of the old name that opens the app in this folder. One that leads to
// another copy of the app belongs to somebody else.
// (WScript.Shell gives "?????" for a path with letters of another language.)
function IsOldShortcut(Folder: String): Boolean;
var
  Shell, Item: Variant;
begin
  Result := False;
  if not FileExists(AddBackslash(Folder) + '{#OldName}.lnk') then
    Exit;
  try
    Shell := CreateOleObject('Shell.Application');
    Item := Shell.NameSpace(Folder);
    Item := Item.ParseName('{#OldName}.lnk');
    Item := Item.GetLink;
    Result := CompareText(Item.Path, ExpandConstant('{app}\{#OldExe}')) = 0;
  except
    Log('The shortcut could not be read: ' + GetExceptionMessage);
  end;
end;

procedure RenameShortcut(Folder: String);
var
  Old, New: String;
begin
  Old := AddBackslash(Folder) + '{#OldName}.lnk';
  New := AddBackslash(Folder) + '{#AppName}.lnk';
  if not IsOldShortcut(Folder) then
    Exit;
  if not FileExists(New) then
    CreateShellLink(New, '', ExpandConstant('{app}\{#AppExe}'), '', ExpandConstant('{app}'),
      ExpandConstant('{app}\resources\app\src\ui\assets\app.ico'), 0, SW_SHOWNORMAL);
  DeleteFile(Old);
end;

// After the files are in place. When Windows does not let go of the old program file,
// everything keeps its old name and still works.
procedure TakeNewName;
var
  Dir: String;
begin
  Dir := ExpandConstant('{app}\');
  if FileExists(Dir + '{#OldExe}') then
  begin
    if FileExists(Dir + '{#AppExe}') then
      DeleteFile(Dir + '{#OldExe}')
    else if not RenameFile(Dir + '{#OldExe}', Dir + '{#AppExe}') then
    begin
      Log('The program file could not be renamed.');
      Exit;
    end;
  end;
  RenameShortcut(ExpandConstant('{autoprograms}'));
  RenameShortcut(ExpandConstant('{autodesktop}'));
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    TakeNewName;
end;

// ---------------------------------------------------------------- is it open?
//
// Windows is asked for the running programs. Up to 2026-12-17 a file that could not
// be opened for writing counted as "open", but that also happens in a folder that
// only an administrator can change: people were told to close an app that was not
// running, and Retry never helped.

// The process numbers of the app in this folder, as "/PID 12 /PID 34"; '' when it is
// not running. A program with administrator rights does not show its path: it counts.
function RunningApp(Dir: String): String;
var
  Service, List, Item: Variant;
  I: Integer;
  Same: Boolean;
begin
  Result := '';
  try
    Service := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Service.ConnectServer('.', 'root\cimv2');
    List := Service.ExecQuery('SELECT ProcessId, ExecutablePath FROM Win32_Process WHERE Name = "{#AppExe}" OR Name = "{#OldExe}"');
    for I := 0 to List.Count - 1 do
    begin
      Item := List.ItemIndex(I);
      Same := VarIsNull(Item.ExecutablePath);
      if not Same then
        Same := (CompareText(Item.ExecutablePath, AddBackslash(Dir) + '{#AppExe}') = 0)
          or (CompareText(Item.ExecutablePath, AddBackslash(Dir) + '{#OldExe}') = 0);
      if Same then
        Result := Result + ' /PID ' + IntToStr(Item.ProcessId);
    end;
  except
    Log('The running programs could not be read: ' + GetExceptionMessage);
  end;
end;

function IsClosedWithin(Dir: String; Seconds: Integer): Boolean;
var
  I: Integer;
begin
  Result := RunningApp(Dir) = '';
  for I := 1 to Seconds * 2 do
  begin
    if Result then
      Exit;
    Sleep(500);
    Result := RunningApp(Dir) = '';
  end;
end;

// "--quit" asks the app to close; it asks the person first when a task is running.
// An app that does not answer is closed only when the person says so.
function CloseApp(Dir: String): Boolean;
var
  Code: Integer;
begin
  Result := RunningApp(Dir) = '';
  if Result then
    Exit;
  Log('The app is open:' + RunningApp(Dir));
  Exec(ProgramIn(Dir), '--quit', '', SW_HIDE, ewNoWait, Code);
  Result := IsClosedWithin(Dir, 10);
  if Result then
    Exit;
  if SuppressibleMsgBox(CustomMessage('CloseNow'), mbConfirmation, MB_YESNO, IDNO) = IDYES then
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T' + RunningApp(Dir), '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := IsClosedWithin(Dir, 3);
  while not Result do
  begin
    if SuppressibleMsgBox(CustomMessage('StillOpen'), mbError, MB_RETRYCANCEL, IDCANCEL) <> IDRETRY then
      Exit;
    Result := IsClosedWithin(Dir, 2);
  end;
end;

// ---------------------------------------------------------------- may it be changed?

function CanWrite(Dir: String): Boolean;
var
  Test: String;
begin
  Test := AddBackslash(Dir) + 'resources\app\write-test.tmp';
  Result := SaveStringToFile(Test, 'x', False);
  if Result then
    DeleteFile(Test);
end;

// True when the files in this folder may be changed. Otherwise the same file starts
// again with administrator rights, and this one ends.
function MayChange(Dir: String): Boolean;
var
  Code: Integer;
begin
  Result := CanWrite(Dir);
  if Result then
    Exit;
  Log('No permission to write in ' + Dir);
  if IsAdmin then
    SuppressibleMsgBox(FmtMessage(CustomMessage('NoWrite'), [Dir]), mbError, MB_OK, IDOK)
  else if SuppressibleMsgBox(FmtMessage(CustomMessage('NeedsAdmin'), [Dir]), mbInformation, MB_OKCANCEL, IDCANCEL) = IDOK then
    ShellExec('runas', ExpandConstant('{srcexe}'), '/LANG=' + ActiveLanguage + ' /DIR="' + Dir + '"', '', SW_SHOWNORMAL, ewNoWait, Code);
end;

// Where an earlier Setup put the app, or ''.
function InstalledDir: String;
begin
  if not RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{{#AppGuid}}_is1', 'Inno Setup: App Path', Result) then
    Result := '';
  if (Result <> '') and (ProgramIn(Result) = '') then
    Result := '';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not CloseApp(ExpandConstant('{app}')) then
    Result := CustomMessage('StillOpen');
end;

function InitializeUninstall: Boolean;
begin
  Result := CloseApp(ExpandConstant('{app}'));
end;

// The model folder is written down by the app. Only a folder with the app's own
// note in it is touched, and only the things the setup put there.
procedure DeleteModel;
var
  Lines: TArrayOfString;
  Folder: String;
begin
  if not LoadStringsFromFile(ExpandConstant('{userappdata}\local-agent\model-folder.txt'), Lines) then
    Exit;
  if GetArrayLength(Lines) = 0 then
    Exit;
  Folder := Trim(Lines[0]);
  if (Length(Folder) < 4) or not FileExists(AddBackslash(Folder) + 'local-agent-model.json') then
    Exit;
  if SuppressibleMsgBox(FmtMessage(CustomMessage('DeleteModel'), [Folder]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) <> IDYES then
    Exit;
  DelTree(AddBackslash(Folder) + 'models', True, True, True);
  DelTree(AddBackslash(Folder) + 'llama.cpp', True, True, True);
  DelTree(AddBackslash(Folder) + 'llama.cpp.new', True, True, True);
  DelTree(AddBackslash(Folder) + 'downloads', True, True, True);
  DelTree(AddBackslash(Folder) + 'logs', True, True, True);
  DeleteFile(AddBackslash(Folder) + 'Start Qwen4.bat');
  DeleteFile(AddBackslash(Folder) + 'local-agent-model.json');
  RemoveDir(Folder);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep <> usPostUninstall then
    Exit;
  // Downloaded updates belong to the program, not to the person.
  DelTree(ExpandConstant('{userappdata}\local-agent\app'), True, True, True);
  DeleteModel;
  if SuppressibleMsgBox(CustomMessage('DeleteTasks'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
    DelTree(ExpandConstant('{userappdata}\local-agent'), True, True, True);
end;
