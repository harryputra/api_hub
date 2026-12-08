@echo off
REM ====================================================================
REM  Runner POLMAN API HUB (Windows) - cermin run.sh (SDD 10.3).
REM    run.bat            setup penuh + dev lokal dengan data demo
REM    run.bat demo       stack demo lengkap di Compose (apihub-demo, port 181xx)
REM    run.bat deploy     produksi bersih (apihub-prod, port 182xx)
REM    run.bat help
REM  Stack dev, demo, prod, ci terpisah: nama project, volume, jaringan, port.
REM ====================================================================
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "APP_NAME=apihub"
set "HELPER=infra\runner\runner.mjs"
set "NODE_IMAGE=node:24.23.0-trixie-slim"
set "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"

set "CMD=%~1"
set "ARG2=%~2"
set "RUN_E2E="

where docker >nul 2>&1 || ( echo [ERROR] Docker tidak ditemukan. & goto :end )
docker info >nul 2>&1 || ( echo [ERROR] Docker daemon mati. Aktifkan Docker Desktop. & goto :end )
docker compose version >nul 2>&1 || ( echo [ERROR] Plugin docker compose v2 tidak ada. & goto :end )

if "%CMD%"=="" ( set "INSTALL=1" & goto :dev )
if /i "%CMD%"=="up"           ( set "INSTALL=0" & goto :dev )
if /i "%CMD%"=="start"        ( set "INSTALL=0" & goto :dev )
if /i "%CMD%"=="down"         ( set "M=dev" & goto :down )
if /i "%CMD%"=="restart"      ( set "M=dev" & goto :restart )
if /i "%CMD%"=="logs"         ( set "M=dev" & goto :logs )
if /i "%CMD%"=="reset"        ( set "M=dev" & goto :reset )
if /i "%CMD%"=="e2e-env"      ( set "M=dev" & goto :e2eenv )
if /i "%CMD%"=="demo"         goto :demo
if /i "%CMD%"=="demo-down"    ( set "M=demo" & goto :down )
if /i "%CMD%"=="demo-restart" ( set "M=demo" & goto :restart )
if /i "%CMD%"=="demo-logs"    ( set "M=demo" & goto :logs )
if /i "%CMD%"=="demo-reset"   ( set "M=demo" & goto :reset )
if /i "%CMD%"=="deploy"       goto :deploy
if /i "%CMD%"=="prod"         goto :deploy
if /i "%CMD%"=="prod-down"    ( set "M=prod" & goto :down )
if /i "%CMD%"=="prod-restart" ( set "M=prod" & goto :restart )
if /i "%CMD%"=="prod-logs"    ( set "M=prod" & goto :logs )
if /i "%CMD%"=="ci"           ( set "RUN_E2E=1" & goto :ciup )
if /i "%CMD%"=="ci-up"        goto :ciup
if /i "%CMD%"=="ci-env"       ( set "M=ci" & goto :e2eenv )
if /i "%CMD%"=="ci-logs"      ( set "M=ci" & goto :cilogs )
if /i "%CMD%"=="ci-down"      ( set "M=ci" & goto :cidown )
if /i "%CMD%"=="status"       goto :status
if /i "%CMD%"=="ps"           goto :status
if /i "%CMD%"=="doctor"       goto :doctor
if /i "%CMD%"=="help"         goto :usage
if /i "%CMD%"=="-h"           goto :usage
echo [ERROR] Perintah tak dikenal: %CMD%
goto :usage

REM ------------------------------------------------------------ subrutin
:setmode
set "APIHUB_MODE=%M%"
set "COMPOSE_PROJECT_NAME=%APP_NAME%-%M%"
set "GRAFANA_PORT="
if /i "%M%"=="dev" (
  set "ENV_FILE=.env" & set "ENV_EX=.env.example" & set "GW_PORT=18080" & set "KC_PORT=18081" & set "GRAFANA_PORT=18090"
  set "PORTS=18080 18081 18083 18084 18085 18086 19083 19084 19086 15432 16379"
  set "APIHUB_PUBLIC_URL=http://localhost:18080" & set "KEYCLOAK_REALM_VARIANT=nonprod" & set "SEED_DEMO=false"
  set "PROFILES=data,keycloak,gateway"
)
if /i "%M%"=="demo" (
  set "ENV_FILE=.env.demo" & set "ENV_EX=.env.demo.example" & set "GW_PORT=18180" & set "KC_PORT=18181" & set "GRAFANA_PORT=18190"
  set "PORTS=18180 18181"
  set "APIHUB_PUBLIC_URL=http://localhost:18180" & set "KEYCLOAK_REALM_VARIANT=nonprod" & set "SEED_DEMO=true"
  set "PROFILES=data,keycloak,gateway,app,mock"
)
if /i "%M%"=="prod" (
  set "ENV_FILE=.env" & set "ENV_EX=.env.example" & set "GW_PORT=18280" & set "KC_PORT=18281" & set "GRAFANA_PORT=18290"
  set "PORTS=18280 18281"
  set "KEYCLOAK_REALM_VARIANT=prod" & set "SEED_DEMO=false"
  set "PROFILES=data,keycloak,gateway,app"
)
if /i "%M%"=="ci" (
  set "ENV_FILE=.env.ci" & set "ENV_EX=.env.example" & set "GW_PORT=18380" & set "KC_PORT=18381"
  set "PORTS=18380 18381 18383 18384 18386 15433 16380"
  set "APIHUB_PUBLIC_URL=http://localhost:18380" & set "KEYCLOAK_REALM_VARIANT=nonprod" & set "SEED_DEMO=true"
  set "PROFILES=data,keycloak,gateway,app,mock"
)
if not exist "%ENV_FILE%" (
  if /i "%M%"=="prod" (
    call :helper env-init %ENV_FILE% %ENV_EX% || exit /b 1
  ) else (
    call :helper env-init %ENV_FILE% %ENV_EX% --generate || exit /b 1
  )
)
call :envget APIHUB_OBS OBS
call :envget APIHUB_PROD_PROFILES PRODPROF
if /i "%M%"=="prod" if defined PRODPROF set "PROFILES=!PRODPROF!"
if /i not "%M%"=="prod" if /i "!OBS!"=="true" set "PROFILES=!PROFILES!,obs"
set "COMPOSE_PROFILES=!PROFILES!"
set "DC=docker compose -f infra\compose\compose.yaml -f infra\compose\compose.%M%.yaml --env-file %ENV_FILE%"
exit /b 0

:envget
REM envget KUNCI VARIABEL -> nilai KUNCI dari ENV_FILE (tanda kutip dibuang)
set "%~2="
if not exist "%ENV_FILE%" exit /b 0
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%ENV_FILE%") do if /i "%%a"=="%~1" set "%~2=%%~b"
exit /b 0

:helper
REM Alat bantu Node (env-init, check-secrets, dev-*, e2e-env); tanpa Node memakai image node.
where node >nul 2>&1
if errorlevel 1 (
  docker run --rm -v "%CD%:/work" -w /work %NODE_IMAGE% node infra/runner/runner.mjs %*
) else (
  node "%HELPER%" %*
)
exit /b %errorlevel%

:checkports
set "BAD=0"
set "PLIST=%PORTS%"
if defined GRAFANA_PORT (
  echo ,!COMPOSE_PROFILES!, | findstr /c:",obs," >nul && set "PLIST=!PLIST! %GRAFANA_PORT%"
)
for %%p in (!PLIST!) do (
  netstat -ano -p tcp | findstr /r /c:"127\.0\.0\.1:%%p .*LISTENING" /c:"0\.0\.0\.0:%%p .*LISTENING" >nul
  if not errorlevel 1 (
    set "OURS="
    for /f %%i in ('docker ps -q --filter "label=com.docker.compose.project=%COMPOSE_PROJECT_NAME%" --filter "publish=%%p"') do set "OURS=1"
    if not defined OURS ( echo [ERROR] Port %%p sudah dipakai proses/container lain. & set "BAD=1" )
  )
)
if "!BAD!"=="1" ( echo [ERROR] Bebaskan port di atas lalu ulangi ^(cek: run.bat doctor^). & exit /b 1 )
echo [OK] Port mode %M% bebas atau dipakai stack %COMPOSE_PROJECT_NAME% sendiri.
exit /b 0

:waithttp
set "WURL=%~1"
set /a "WT=%~2"
echo [..] Menunggu %WURL% ...
:waithttp_loop
curl.exe -fsS -o NUL "%WURL%" >nul 2>&1 && ( echo [OK] Siap: %WURL% & exit /b 0 )
set /a "WT-=2"
if !WT! LEQ 0 ( echo [ERROR] Belum merespons: %WURL%. Cek: run.bat %M%-logs & exit /b 1 )
ping -n 3 127.0.0.1 >nul
goto :waithttp_loop

:stackup
echo [..] Build image + start stack %M% (!COMPOSE_PROFILES!)...
REM migrate berjalan lebih dulu (service_completed_successfully); gagal = up gagal.
%DC% up -d --build --remove-orphans || exit /b 1
call :waithttp "http://127.0.0.1:%GW_PORT%/api/health" 300 || exit /b 1
exit /b 0

:summary
set "URL=%APIHUB_PUBLIC_URL%"
if not defined URL call :envget APIHUB_PUBLIC_URL URL
echo ================================================================
echo   POLMAN API HUB - mode %M%  (project: %COMPOSE_PROJECT_NAME%)
echo ================================================================
echo   Gateway (data plane) : !URL!   port host %GW_PORT%
echo   Health               : !URL!/api/health
echo   Token client data    : !URL!/realms/apihub-clients/protocol/openid-connect/token
echo   Konsol Keycloak      : http://127.0.0.1:%KC_PORT%/admin  (akun bootstrap KEYCLOAK_ADMIN_* di %ENV_FILE%)
if /i "%M%"=="dev" (
  echo   Management API       : http://127.0.0.1:18083     Data Service : http://127.0.0.1:18084
  echo   Mock Source          : http://127.0.0.1:18085     Worker       : http://127.0.0.1:18086/api/health
  echo   PostgreSQL           : 127.0.0.1:15432            Valkey       : 127.0.0.1:16379
  echo   Variabel uji E2E     : run.bat e2e-env
)
echo ,!COMPOSE_PROFILES!, | findstr /c:",obs," >nul && if defined GRAFANA_PORT echo   Grafana              : http://127.0.0.1:%GRAFANA_PORT%  (admin / GRAFANA_ADMIN_PASSWORD di %ENV_FILE%)
echo ================================================================
if /i "%M%"=="prod" goto :summary_prod
call :envget ADMIN_EMAIL S_EMAIL
call :envget ADMIN_PASSWORD S_PASS
call :envget DEMO_CONSUMER_SECRET S_DEMO
echo   Data demo sintetis ter-seed. Akun admin (realm apihub-portal, login via admin CLI):
echo     email : !S_EMAIL!
echo     sandi : !S_PASS!   (sementara; wajib diganti saat login pertama)
echo   Client konsumen contoh (client credentials, rahasia DEMO_CONSUMER_SECRET):
echo     dashboard-kinerja-dosen-production  grant aktif
echo     sinta-sync-production               grant ditangguhkan (403)
echo     rahasia: !S_DEMO!
echo   Contoh:
echo     curl -s -u dashboard-kinerja-dosen-production:^<rahasia^> -d grant_type=client_credentials !URL!/realms/apihub-clients/protocol/openid-connect/token
echo     curl -H "Authorization: Bearer <access_token>" !URL!/api/v1/publications
if /i "%M%"=="demo" echo   Reset data demo: run.bat demo-reset
goto :summary_end
:summary_prod
call :envget ADMIN_EMAIL S_EMAIL
echo   PRODUKSI bersih: tanpa data contoh, tanpa client uji. Admin pertama dari %ENV_FILE%:
echo     email : !S_EMAIL!   (sandi = ADMIN_PASSWORD; wajib diganti saat login pertama)
:summary_end
echo   Ukur TTFB: curl -s -o /dev/null -w "TLS:%%{time_appconnect} TTFB:%%{time_starttransfer} Total:%%{time_total}\n" !URL!/api/health
echo ================================================================
exit /b 0

REM ------------------------------------------------------------ aksi
:dev
where node >nul 2>&1 || ( echo [ERROR] Node.js ^>= 22.12 dibutuhkan mode dev ^(aplikasi berjalan di host^). & goto :end )
set "M=dev"
call :setmode || goto :end
call :checkports || goto :end
set "NEED_INSTALL=%INSTALL%"
if not exist node_modules set "NEED_INSTALL=1"
if "%NEED_INSTALL%"=="1" (
  echo [..] Memasang dependensi ^(pnpm install --frozen-lockfile^)...
  call corepack pnpm install --frozen-lockfile || goto :end
)
echo [..] Menjalankan infrastruktur dev (!COMPOSE_PROFILES!)...
%DC% up -d --build --wait --wait-timeout 420 || goto :end
echo [..] Migrasi + seed esensial + seed demo (dari host)...
node "%HELPER%" dev-migrate --demo || goto :end
call :summary
echo [..] Menjalankan aplikasi di host (watch). Ctrl+C menghentikan aplikasi; infra tetap jalan (run.bat down).
node "%HELPER%" dev-start
goto :end

:demo
set "M=demo"
call :setmode || goto :end
call :checkports || goto :end
call :stackup || goto :end
call :summary
echo   Ini mode lokal/demo. Untuk SERVER: ./run.sh deploy
goto :end

:deploy
set "M=prod"
call :setmode || goto :end
echo ================================================================
echo   Mode PRODUKSI (bersih, tanpa data contoh)  profil: !COMPOSE_PROFILES!
echo ================================================================
call :helper check-secrets %ENV_FILE%
if errorlevel 3 (
  echo [WARN] Nilai contoh di %ENV_FILE% di atas WAJIB diganti sebelum produksi.
  set /p "A=Lanjut deploy dengan nilai contoh? [y/N] "
  if /i not "!A!"=="y" ( echo Dibatalkan. & goto :end )
) else if errorlevel 1 (
  echo [ERROR] Pemeriksaan secret gagal.
  goto :end
)
call :checkports || goto :end
call :stackup || goto :end
call :summary
goto :end

:ciup
where node >nul 2>&1 || ( echo [ERROR] Node.js dibutuhkan mode ci. & goto :end )
set "M=ci"
call :setmode || goto :end
call :checkports || goto :end
call :stackup || goto :end
call :waithttp "http://127.0.0.1:18383/api/health" 180 || goto :end
call :waithttp "http://localhost:18380/realms/apihub-clients/.well-known/openid-configuration" 60 || goto :end
echo [OK] Stack CI siap. Variabel E2E: run.bat ci-env
if defined RUN_E2E goto :cie2e
goto :end

:cie2e
REM Cermin job e2e CI: dependensi dan build paket di host, variabel E2E dari .env.ci, lalu suite.
echo [..] Install dependensi dan build paket untuk suite E2E...
call corepack pnpm install --frozen-lockfile || goto :end
call corepack pnpm build:packages || goto :end
for /f "usebackq tokens=1,* delims==" %%a in (`node "%HELPER%" e2e-env --mode ci`) do set "%%a=%%b"
echo [..] Menjalankan pnpm test:e2e...
call corepack pnpm test:e2e
if errorlevel 1 (
  echo [ERROR] Suite E2E gagal. Log: run.bat ci-logs
) else (
  echo [OK] Suite E2E lulus.
)
echo     Stack ci tetap berjalan. Hentikan + hapus volume: run.bat ci-down
goto :end

:e2eenv
call :setmode || goto :end
call :helper e2e-env --mode %M% %ARG2%
goto :end

:down
call :setmode || goto :end
%DC% down --remove-orphans
echo [OK] Stack %M% dihentikan (data aman).
goto :end

:restart
call :setmode || goto :end
set "SVCS="
for /f %%s in ('%DC% ps --services --status running') do set "SVCS=!SVCS! %%s"
if not defined SVCS ( echo [WARN] Tidak ada service %M% yang berjalan. & goto :end )
%DC% restart !SVCS!
echo [OK] Stack %M% direstart.
goto :end

:logs
call :setmode || goto :end
%DC% logs -f --tail=200 %ARG2%
goto :end

:reset
call :setmode || goto :end
echo [WARN] Menghapus SEMUA data volume stack %M% (%COMPOSE_PROJECT_NAME%).
if /i "%M%"=="prod" echo [WARN] INI DATA PRODUKSI!
if /i not "%ARG2%"=="--yes" (
  set /p "A=Ketik HAPUS untuk konfirmasi: "
  if not "!A!"=="HAPUS" ( echo Dibatalkan. & goto :end )
)
%DC% down -v --remove-orphans
echo [OK] Stack %M% + volume dihapus.
goto :end

:cilogs
call :setmode || goto :end
%DC% logs --no-color --timestamps
goto :end

:cidown
call :setmode || goto :end
%DC% down -v --remove-orphans
echo [OK] Stack CI + volume dihapus.
goto :end

:status
for %%m in (dev demo prod ci) do (
  echo --- %APP_NAME%-%%m ---
  docker ps -a --filter "label=com.docker.compose.project=%APP_NAME%-%%m" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
  echo.
)
goto :end

:doctor
echo ================================================================
echo   Doctor
echo ================================================================
docker --version
docker compose version
where node >nul 2>&1 && ( for /f %%v in ('node --version') do echo node: %%v ) || echo [WARN] node tidak ada ^(wajib untuk dev dan ci^)
where corepack >nul 2>&1 && ( for /f %%v in ('corepack pnpm --version') do echo pnpm: %%v ) || echo [WARN] corepack tidak ada
for %%f in (.env.example .env.demo.example .env .env.demo) do ( if exist "%%f" ( echo [OK] %%f ada ) else ( echo [WARN] %%f belum ada ) )
where node >nul 2>&1 && node scripts\check-compose.mjs
echo ----------------------------------------------------------------
echo   Port host yang sedang dipakai:
for %%p in (18080 18081 18083 18084 18085 18086 18090 19083 19084 19086 15432 16379 18180 18181 18190 18280 18281 18290 18380 18381 18383 18384 18386 15433 16380) do (
  netstat -ano -p tcp | findstr /r /c:"127\.0\.0\.1:%%p .*LISTENING" /c:"0\.0\.0\.0:%%p .*LISTENING" >nul && echo   [DIPAKAI] %%p
)
echo   Port yang tidak tercantum bebas. Pemilik: docker ps --filter publish=PORT
goto :end

:usage
echo.
echo   POLMAN API HUB - runner (Windows, cermin run.sh)
echo     Dev (lokal)  : (kosong) setup penuh + dev ^| up ^| down ^| restart ^| logs [svc] ^| reset [--yes] ^| e2e-env
echo     Demo (lokal) : demo ^| demo-down ^| demo-restart ^| demo-logs [svc] ^| demo-reset [--yes]
echo     Produksi     : deploy^|prod ^| prod-down ^| prod-restart ^| prod-logs [svc]
echo     CI           : ci (stack + E2E) ^| ci-up ^| ci-env ^| ci-logs ^| ci-down (hapus volume CI)
echo     Umum         : status ^| doctor ^| help
echo.
goto :end

:end
endlocal
pause
