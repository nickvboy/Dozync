[CmdletBinding()]
param([Parameter(Mandatory)][string]$StagingPath,[Parameter(Mandatory)][string]$ArchivePath)
$ErrorActionPreference='Stop'
$prep=(Resolve-Path -LiteralPath $StagingPath).Path
$archive=(Resolve-Path -LiteralPath $ArchivePath).Path
$status=Join-Path $prep 'provision.status'
$root='C:\ProgramData\DozyncPg18'
$data=Join-Path $root 'data'
$pg='C:\Program Files\PostgreSQL\18\bin'
$name='dozync-postgres18'
$identity="NT SERVICE\$name"
$stage='preflight'
function Step($label){if($LASTEXITCODE -ne 0){throw "$label failed with exit $LASTEXITCODE"}}
function Lock-Directory($path,$extraSid,$rights){
 $acl=New-Object Security.AccessControl.DirectorySecurity
 $acl.SetOwner([Security.Principal.SecurityIdentifier]'S-1-5-32-544')
 $acl.SetAccessRuleProtection($true,$false)
 foreach($sid in @('S-1-5-18','S-1-5-32-544')){
   $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]$sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
 }
 if($extraSid){
   $inherit=if($rights -eq 'Modify'){'ContainerInherit,ObjectInherit'}else{'None'}
   $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($extraSid,$rights,$inherit,'None','Allow'))
 }
 Set-Acl -LiteralPath $path -AclObject $acl
 if(-not (Get-Acl -LiteralPath $path).AreAccessRulesProtected){throw 'ACL verification failed'}
}
function Psql($sql,$db='postgres'){
 $result=$sql | & "$pg\psql.exe" -X -w -At -h 127.0.0.1 -p 5540 -U $env:PGUSER -d $db -v ON_ERROR_STOP=1
 Step 'Native SQL'; $result
}
try{
 $admin=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
 if(-not $admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Administrator token required'}
 if((Get-Service -Name $name -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $root) -or (Get-NetTCPConnection -State Listen -LocalPort 5540 -ErrorAction SilentlyContinue)){throw 'Service, target folder or port already exists'}
 $stage='protected native cluster setup'
 New-Item -ItemType Directory -Path $root | Out-Null
 Lock-Directory $root $null $null
 New-Item -ItemType Directory -Path $data | Out-Null
 & robocopy.exe (Join-Path $prep 'data') $data /E /COPY:DAT /DCOPY:DAT /XJ /NFL /NDL /NJH /NJS /NP | Out-Null
 if($LASTEXITCODE -ge 8){throw 'Cluster copy failed'}
 [IO.File]::WriteAllText((Join-Path $root 'db-admin'),[IO.File]::ReadAllText((Join-Path $prep 'db-admin')))
 $bytes=New-Object byte[] 32
 $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
 try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
 $app=[BitConverter]::ToString($bytes).Replace('-','')
 [IO.File]::WriteAllText((Join-Path $root 'db-app'),$app)
 @'
host postgres,dozync_prod dozync_native_admin 127.0.0.1/32 scram-sha-256
host dozync_prod dozync_prod_app 127.0.0.1/32 scram-sha-256
'@ | Set-Content -LiteralPath (Join-Path $data 'pg_hba.conf') -Encoding ASCII
 $stage='Windows service identity and ACL'
 & "$pg\pg_ctl.exe" register -N $name -D $data -S demand | Out-Null
 Step 'Register native service'
 & sc.exe sidtype $name unrestricted | Out-Null
 Step 'Set service SID type'
 & sc.exe config $name obj= $identity | Out-Null
 Step 'Set virtual account'
 $svc=Get-CimInstance Win32_Service -Filter "Name='$name'"
 if($svc.StartName -ne $identity -or $svc.State -ne 'Stopped'){throw 'Unexpected native service account or state'}
 $sid=([Security.Principal.NTAccount]$identity).Translate([Security.Principal.SecurityIdentifier])
 Lock-Directory $root $sid 'ReadAndExecute'
 Lock-Directory $data $sid 'Modify'
 foreach($secret in 'db-admin','db-app'){
   if((Get-Acl -LiteralPath (Join-Path $root $secret)).Access.Count -ne 2){throw 'Unexpected secret ACL'}
 }
 $stage='native startup'
 Start-Service -Name $name
 $env:PGUSER='dozync_native_admin'
 $env:PGPASSWORD=[IO.File]::ReadAllText((Join-Path $root 'db-admin'))
 $env:PGCONNECT_TIMEOUT='3'
 $listeners=@(Get-NetTCPConnection -State Listen -LocalPort 5540)
 if($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1'){throw 'Unexpected database listener'}
 $stage='candidate roles and restore'
 Psql @"
CREATE ROLE dozync_prod_migrator NOLOGIN;
CREATE ROLE dozync_prod_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '$app';
CREATE DATABASE dozync_prod OWNER dozync_prod_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE dozync_prod FROM PUBLIC;
GRANT CONNECT ON DATABASE dozync_prod TO dozync_prod_app;
"@ | Out-Null

 & "$pg\pg_restore.exe" -w -h 127.0.0.1 -p 5540 -U dozync_native_admin -d dozync_prod --no-owner --no-privileges --role=dozync_prod_migrator --single-transaction --exit-on-error $archive
 Step 'Restore candidate'
 Psql @'
REVOKE ALL ON SCHEMA public, drizzle FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dozync_prod_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dozync_prod_app;
'@ 'dozync_prod' | Out-Null
 $audit=Psql "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public'),(SELECT count(*) FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND convalidated),(SELECT count(*) > 0 FROM drizzle.__drizzle_migrations),NOT EXISTS(SELECT 1 FROM pg_hba_file_rules WHERE error IS NOT NULL OR auth_method='trust');" 'dozync_prod'
 if($audit -ne '8|10|t|t'){throw 'Unexpected restore audit result'}
 $env:PGUSER='dozync_prod_app'
 $env:PGPASSWORD=$app
 $audit=Psql "SELECT current_user,NOT has_schema_privilege(current_user,'public','CREATE'),NOT has_schema_privilege(current_user,'drizzle','USAGE'),has_table_privilege(current_user,'public.accounts','SELECT') AND has_table_privilege(current_user,'public.accounts','INSERT') AND has_table_privilege(current_user,'public.accounts','UPDATE') AND has_table_privilege(current_user,'public.accounts','DELETE');" 'dozync_prod'
 if($audit -ne 'dozync_prod_app|t|t|t'){throw 'Unexpected runtime role privileges'}
 Set-Service -Name $name -StartupType Automatic
 $svc=Get-CimInstance Win32_Service -Filter "Name='$name'"
 if($svc.StartMode -ne 'Auto' -or $svc.State -ne 'Running' -or $svc.StartName -ne $identity){throw 'Native service verification failed'}
 Set-Content -LiteralPath $status -Value 'PASS: native service automatic and running, loopback/SCRAM, archive restored, roles verified.'
}catch{
 Set-Content -LiteralPath $status -Value "FAIL at $stage (line $($_.InvocationInfo.ScriptLineNumber)): $($_.Exception.GetType().Name)"
 exit 1
}finally{
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
