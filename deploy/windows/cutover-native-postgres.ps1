[CmdletBinding()]
param([Parameter(Mandatory)][string]$StagingPath)
$ErrorActionPreference='Stop'
$root='C:\ProgramData\DozyncPg18'
$web='C:\ProgramData\Dozync\dozync-prod\web'
$prep=(Resolve-Path -LiteralPath $StagingPath).Path
$status=Join-Path $prep 'cutover.status'
$pg='C:\Program Files\PostgreSQL\18\bin'
$node='C:\Program Files\nodejs\node.exe'
$nssm='C:\Program Files\nssm\nssm.exe'
$docker='C:\Program Files\Docker\Docker\resources\bin\docker.exe'
$appService='dozync-prod'
$dbService='dozync-postgres18'
$envFile=Join-Path $web '.env.production'
$rollbackFile=Join-Path $root 'docker-web-env.rollback'
$originalArgs='node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3050'
$wrapper=Join-Path $web 'dozync-native-start.cjs'
$paused=$false
$frozen=$false
$changed=$false
$opening=$false
$stage='preflight'
function Check($label){if($LASTEXITCODE -ne 0){throw "$label failed"}}
function Native($sql,$db='dozync_prod'){
 $result=$sql | & "$pg\psql.exe" -X -w -At -h 127.0.0.1 -p 5540 -U dozync_native_admin -d $db -v ON_ERROR_STOP=1
 Check 'Native SQL'; $result
}
function Source($sql){
 $saved=$env:PGPASSWORD
 try{
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  $result=$sql | & $docker exec -i dozync-postgres-prod sh -c 'exec psql -X -w -At -U "$POSTGRES_USER" -d dozync_prod -v ON_ERROR_STOP=1'
  Check 'Docker Dozync SQL'; $result
 }finally{$env:PGPASSWORD=$saved}
}
function Await-Health($uri){
 for($i=0;$i -lt 30;$i++){
  try{
   $r=Invoke-RestMethod -Uri $uri -TimeoutSec 4
   if($r.status -eq 'ok' -and $r.service -eq 'dozync-backend'){return}
  }catch{}
  Start-Sleep -Seconds 1
 }
 throw 'Dozync database-backed health check timed out'
}
function Random-Hex{
 $bytes=New-Object byte[] 32
 $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
 try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
 [BitConverter]::ToString($bytes).Replace('-','')
}
$counts=@'
SELECT (SELECT count(*) FROM accounts),(SELECT count(*) FROM patient_profiles),(SELECT count(*) FROM medicines),(SELECT count(*) FROM schedule_entries),(SELECT count(*) FROM sync_devices),(SELECT count(*) FROM sync_operations),(SELECT count(*) FROM sync_conflicts),(SELECT count(*) FROM sync_consent_scopes),(SELECT count(*) FROM drizzle.__drizzle_migrations);
'@
try{
 $principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
 if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Administrator token required'}
 $db=Get-CimInstance Win32_Service -Filter "Name='$dbService'"
 $webSvc=Get-CimInstance Win32_Service -Filter "Name='$appService'"
 $params=Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$appService\Parameters"
 if($db.StartMode -ne 'Auto' -or $db.State -ne 'Running' -or $db.StartName -ne "NT SERVICE\$dbService" -or
    $webSvc.StartMode -ne 'Auto' -or $webSvc.State -ne 'Running' -or $webSvc.StartName -ne "NT SERVICE\$appService" -or
    $params.AppDirectory -ne $web -or $params.Application -ne $node -or $params.AppParameters -ne $originalArgs -or
    (Get-Service -Name $appService).ServicesDependedOn.Count -ne 0 -or (Test-Path -LiteralPath $rollbackFile) -or (Test-Path -LiteralPath $wrapper)){
   throw 'Unexpected service configuration'
 }
 $env:PGPASSWORD=[IO.File]::ReadAllText((Join-Path $root 'db-admin'))
 $runtime=[IO.File]::ReadAllText((Join-Path $root 'db-app'))
 $original=[IO.File]::ReadAllText($envFile)
 $match=[regex]::Matches($original,'(?m)^DATABASE_URL=[^\r\n]+')
 if($match.Count -ne 1 -or $match[0].Value -notmatch '127\.0\.0\.1:5440/dozync_prod'){throw 'Source URL does not match expected Dozync Docker database'}
 if((Source "SELECT rolcanlogin AND NOT rolsuper FROM pg_roles WHERE rolname='dozync_prod_app';") -ne 't'){throw 'Unexpected source role'}
 if((Native "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';") -ne '8'){throw 'Native rehearsal database missing'}
 Await-Health 'https://meds.orbitsam.com/api/v1/health'
 [IO.File]::WriteAllText($rollbackFile,$original)
 $stage='authenticated readiness launcher'
 @'
'use strict';
const { Client } = require('pg');
if (process.argv[2] === '--hash-check') {
  process.stdout.write(require('bcryptjs').hashSync(process.env.DOZYNC_CHECK_PASSWORD, 12));
} else {
  start().catch(() => {
    console.error('Dozync authenticated PostgreSQL readiness check failed.');
    process.exit(1);
  });
}
async function start() {
  process.loadEnvFile('.env.production');
  const url = new URL(process.env.DATABASE_URL);
  if (url.hostname !== '127.0.0.1' || url.port !== '5540' ||
      url.pathname !== '/dozync_prod' || url.username !== 'dozync_prod_app') {
    throw new Error('Unexpected database configuration');
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 2000, query_timeout: 2000 });
    let ready = false;
    try {
      await db.connect();
      await db.query('SELECT 1 FROM public.accounts LIMIT 1');
      ready = true;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 2000));
    } finally {
      await db.end().catch(() => {});
    }
    if (ready) {
      process.argv.splice(1, Infinity, require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', '3050');
      require('next/dist/bin/next');
      return;
    }
  }
  throw new Error('Database unavailable');
}
'@ | Set-Content -LiteralPath $wrapper -Encoding ASCII
 & $node --check $wrapper
 Check 'Validate readiness launcher'
 $stage='quiesce source writes'
 $paused=$true
 Stop-Service -Name $appService
 (Get-Service -Name $appService).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
 $frozen=$true
 Source "ALTER ROLE dozync_prod_app NOLOGIN;" | Out-Null
 Source "SELECT pg_terminate_backend(pid,5000) FROM pg_stat_activity WHERE datname='dozync_prod' AND usename='dozync_prod_app' AND pid<>pg_backend_pid();" | Out-Null
 if((Source "SELECT count(*) FROM pg_stat_activity WHERE datname='dozync_prod' AND backend_type='client backend' AND pid<>pg_backend_pid();") -ne '0'){throw 'Unexpected remaining source database sessions'}
 $expected=Source $counts
 $stage='fresh protected backup and native restore'
 $stamp=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
 $remote="/tmp/dozync-cutover-$stamp.dump"
 $archive=Join-Path $root "dozync-cutover-$stamp.dump"
 try{
  & $docker exec dozync-postgres-prod pg_dump -w -Fc --no-owner --no-privileges -U dozync_prod_migrator -d dozync_prod -f $remote
  Check 'Fresh dump'
  & $docker cp "dozync-postgres-prod:$remote" $archive
  Check 'Copy fresh dump'
 }finally{
  & $docker exec dozync-postgres-prod rm -f $remote | Out-Null
 }
 & "$pg\pg_restore.exe" --list $archive | Out-Null
 Check 'Verify dump archive'
 if((Source $counts) -ne $expected){throw 'Source changed while quiesced'}
 Native 'DROP DATABASE dozync_prod; CREATE DATABASE dozync_prod OWNER dozync_prod_migrator TEMPLATE template0; REVOKE ALL ON DATABASE dozync_prod FROM PUBLIC; GRANT CONNECT ON DATABASE dozync_prod TO dozync_prod_app;' 'postgres' | Out-Null
 & "$pg\pg_restore.exe" -w -h 127.0.0.1 -p 5540 -U dozync_native_admin -d dozync_prod --no-owner --no-privileges --role=dozync_prod_migrator --single-transaction --exit-on-error $archive
 Check 'Restore fresh dump'
 if((Native $counts) -ne $expected){throw 'Source and destination counts differ'}
 Native 'REVOKE ALL ON SCHEMA public, drizzle FROM PUBLIC; GRANT USAGE ON SCHEMA public TO dozync_prod_app; GRANT SELECT ON ALL TABLES IN SCHEMA public TO dozync_prod_app;' | Out-Null
 $stage='synthetic HTTPS probe setup'
 $email='cutover-'+[guid]::NewGuid().ToString('N')+'@dozync.local'
 $probe=Random-Hex
 $env:DOZYNC_CHECK_PASSWORD=$probe
 Push-Location $web
 try{$hash=& $node $wrapper --hash-check; Check 'Hash synthetic probe'}finally{Pop-Location; Remove-Item Env:DOZYNC_CHECK_PASSWORD -ErrorAction SilentlyContinue}
 if($hash -notmatch '^\$2[aby]\$12\$[./A-Za-z0-9]{53}$'){throw 'Unexpected synthetic password hash'}
 Native "INSERT INTO public.accounts (email,password_hash,display_name) VALUES ('$email','$hash','Synthetic Cutover Check');" | Out-Null
 $stage='configure automatic startup and restart'
 $changed=$true
 $new=[regex]::Replace($original,'(?m)^DATABASE_URL=[^\r\n]+',"DATABASE_URL=postgresql://dozync_prod_app:$runtime@127.0.0.1:5540/dozync_prod")
 [IO.File]::WriteAllText($envFile,$new)
 & $nssm set $appService AppParameters 'dozync-native-start.cjs' | Out-Null
 Check 'Set readiness launcher'
 & sc.exe config $appService depend= $dbService | Out-Null
 Check 'Set native service dependency'
 if((Get-Service -Name $appService).ServicesDependedOn.Name -ne $dbService){throw 'Dependency check failed'}
 Start-Service -Name $appService
 Await-Health 'http://127.0.0.1:3050/api/v1/health'
 Restart-Service -Name $appService
 Await-Health 'http://127.0.0.1:3050/api/v1/health'
 Await-Health 'https://meds.orbitsam.com/api/v1/health'
 $stage='HTTPS authenticated session and cleanup'
 $origin='https://meds.orbitsam.com'
 $csrf=Invoke-RestMethod "$origin/api/auth/csrf" -SessionVariable authSession -TimeoutSec 15
 Invoke-WebRequest "$origin/api/auth/callback/credentials" -UseBasicParsing -Method Post -WebSession $authSession -TimeoutSec 15 -Body @{csrfToken=$csrf.csrfToken;email=$email;password=$probe;callbackUrl="$origin/dashboard"} | Out-Null
 $session=Invoke-RestMethod "$origin/api/auth/session" -WebSession $authSession -TimeoutSec 15
 if($session.user.email -ne $email){throw 'HTTPS credentials sign-in failed'}
 $dash=Invoke-WebRequest "$origin/dashboard" -UseBasicParsing -WebSession $authSession -TimeoutSec 15
 if($dash.StatusCode -ne 200 -or $dash.BaseResponse.ResponseUri.AbsolutePath -ne '/dashboard'){throw 'Authenticated dashboard failed'}
 Native "DELETE FROM public.accounts WHERE email='$email';" | Out-Null
 if((Native $counts) -ne $expected){throw 'Synthetic test cleanup or native row counts failed'}
 $stage='enable native writes'
 $opening=$true
 Native 'GRANT INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dozync_prod_app;' | Out-Null
 if((Native "SELECT has_table_privilege('dozync_prod_app','public.accounts','INSERT') AND has_table_privilege('dozync_prod_app','public.accounts','UPDATE') AND has_table_privilege('dozync_prod_app','public.accounts','DELETE');") -ne 't'){throw 'Runtime DML privileges failed'}
 Set-Content -LiteralPath $status -Value "PASS: native production live; HTTPS sign-in and dashboard after restart; synthetic account removed; Docker source retained and login fenced; fresh backup $archive."
}catch{
 $failure="FAIL at $stage (line $($_.InvocationInfo.ScriptLineNumber)): $($_.Exception.GetType().Name)"
 if($paused -and -not $opening){
  try{
   Stop-Service -Name $appService -ErrorAction SilentlyContinue
   (Get-Service -Name $appService).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(30))
   if($changed){
    [IO.File]::WriteAllText($envFile,[IO.File]::ReadAllText($rollbackFile))
    & $nssm set $appService AppParameters $originalArgs | Out-Null
    Check 'Restore NSSM parameters'
    & sc.exe config $appService depend= / | Out-Null
    Check 'Restore service dependencies'
   }
   if($frozen){Source 'ALTER ROLE dozync_prod_app LOGIN;' | Out-Null}
   Start-Service -Name $appService
   Await-Health 'http://127.0.0.1:3050/api/v1/health'
   $failure+='; Docker rollback verified.'
  }catch{$failure+='; rollback failed; inspect service before changing either database.'}
 }elseif($opening){$failure+='; native writes may have opened; Docker rollback intentionally withheld.'}
 Set-Content -LiteralPath $status -Value $failure
 exit 1
}finally{
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
