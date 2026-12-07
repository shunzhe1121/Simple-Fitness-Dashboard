@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0."

rem Local fallback for building the Android app; normally GitHub Actions builds it and publishes a Release.
rem web/dist -> Capacitor -> Gradle -> apk\fitness-recorder-v<version>.apk (apk\ is not committed)
rem Needs: Node.js (npm), JDK 17, Android SDK. Mirrors for mainland China are used for npm, Gradle and Maven.

set "ROOT=%~dp0"
set "WEB=%ROOT%web"
set "ANDROID=%WEB%\android"
rem Version comes from versionName in app\build.gradle
for /f tokens^=2^ delims^=^" %%V in ('findstr /c:"versionName" "%ANDROID%\app\build.gradle"') do set "VERSION=%%V"

echo.
echo   Fitness Recorder - Android build v%VERSION%
echo   ----------------------------------------------

rem ---- JDK 17 ----
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\java.exe" goto :java_ok
if exist "%USERPROFILE%\.jdk17\bin\java.exe" set "JAVA_HOME=%USERPROFILE%\.jdk17" & goto :java_ok
for /d %%D in ("%USERPROFILE%\.jdk17\*") do if exist "%%D\bin\java.exe" set "JAVA_HOME=%%D" & goto :java_ok
echo   ERROR: JDK 17 not found. Set JAVA_HOME or unpack a JDK 17 into %USERPROFILE%\.jdk17
goto :fail
:java_ok
set "PATH=%JAVA_HOME%\bin;%PATH%"
echo   JDK         %JAVA_HOME%

rem ---- Android SDK ----
set "SDK="
if defined ANDROID_HOME if exist "%ANDROID_HOME%\platforms" set "SDK=%ANDROID_HOME%"
if not defined SDK if defined ANDROID_SDK_ROOT if exist "%ANDROID_SDK_ROOT%\platforms" set "SDK=%ANDROID_SDK_ROOT%"
if not defined SDK if exist "%LOCALAPPDATA%\Android\Sdk\platforms" set "SDK=%LOCALAPPDATA%\Android\Sdk"
if not defined SDK if exist "%USERPROFILE%\Android\Sdk\platforms" set "SDK=%USERPROFILE%\Android\Sdk"
if not defined SDK if exist "%USERPROFILE%\Android\platforms" set "SDK=%USERPROFILE%\Android"
if not defined SDK (
  echo   ERROR: Android SDK not found. Set ANDROID_HOME to the SDK folder.
  goto :fail
)
echo   Android SDK %SDK%
set "SDK_ESC=%SDK:\=\\%"
set "SDK_ESC=%SDK_ESC::=\:%"
> "%ANDROID%\local.properties" echo sdk.dir=%SDK_ESC%

rem ---- signing key (same key as the 1.x app, so 2.0 installs as an upgrade) ----
if not exist "%ANDROID%\app\fitness-recorder-release.jks" (
  echo   ERROR: web\android\app\fitness-recorder-release.jks is missing.
  echo   Copy the keystore the 1.x app was signed with into that folder, then run again.
  goto :fail
)

rem ---- web build ----
where npm >nul 2>nul || (echo   ERROR: Node.js / npm not found. & goto :fail)
cd /d "%WEB%"
if not exist node_modules (
  echo.
  echo   [1/4] Installing npm packages...
  call npm install --registry=https://registry.npmmirror.com || goto :fail
)
echo.
echo   [2/4] Building the web app...
call npm run build || goto :fail
echo.
echo   [3/4] Copying it into the Android project...
call npx cap sync android || goto :fail

rem ---- Gradle ----
echo.
echo   [4/4] Building the APK (first run downloads Gradle and libraries, a few minutes)...
cd /d "%ANDROID%"
call gradlew.bat --init-script init-mirror.gradle assembleRelease || goto :fail

if not exist "%ROOT%apk" mkdir "%ROOT%apk"
copy /y "%ANDROID%\app\build\outputs\apk\release\app-release.apk" "%ROOT%apk\fitness-recorder-v%VERSION%.apk" >nul || goto :fail
echo.
echo   Done: apk\fitness-recorder-v%VERSION%.apk
echo   Send it to the phone and install (it replaces the old 1.x app, keeping the same signature).
echo.
pause
exit /b 0

:fail
echo.
echo   Build failed. Scroll up for the first error.
echo.
pause
exit /b 1
