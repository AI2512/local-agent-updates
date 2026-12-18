; local-agent.iss - "Nekuro Setup.exe", step 1 of the setup: the app itself.
; The model is step 2 and is downloaded by the app ("Set up Qwen"), where a
; 35 GB download can be paused and goes on after a restart.
;
; Built by scripts\setup.mjs, which passes AppVersion, SourceDir and OutputDir.

#include "common.iss"

[Setup]
OutputBaseFilename=Nekuro Setup
; For one user this is AppData\Local\Programs.
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableDirPage=no

[CustomMessages]
en.Welcome=This installs Nekuro, a coding assistant that runs on your own PC.%n%nWhen it opens, it helps you download Qwen4, the model that does the work. That download is about 35 GB, and you choose the model and the folder there.
ru.Welcome=Будет установлен Nekuro: помощник для работы с кодом, который работает на вашем компьютере.%n%nПри первом запуске он поможет скачать модель Qwen4, которая выполняет всю работу. Это около 35 ГБ; модель и папку вы выберете там.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; A newer version replaces the old program files completely.
Type: filesandordirs; Name: "{app}\resources\app"

[Icons]
; The program file itself still has Electron's icon, so the shortcuts name ours.
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\src\ui\assets\app.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\src\ui\assets\app.ico"; Tasks: desktopicon

[Code]
procedure InitializeWizard;
begin
  WizardForm.WelcomeLabel2.Caption := CustomMessage('Welcome');
end;

// Over an app that is already there, in a folder only an administrator can change.
function InitializeSetup: Boolean;
begin
  Result := (InstalledDir = '') or MayChange(InstalledDir);
end;
