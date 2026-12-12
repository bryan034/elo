[CmdletBinding()]
param(
  [ValidateSet('Check', 'Python', 'All', 'Status', 'Stop')]
  [string]$Action = 'Check'
)

$ErrorActionPreference = 'Stop'
$Action = $Action.Substring(0, 1).ToUpperInvariant() + $Action.Substring(1).ToLowerInvariant()
$vm = 'elo-baseline-473f7bd9'
$pin = '473f7bd974dbddca565bf0ffa4dc75c095f60ed7'
$desktopStatus = 'stopped'
if (Get-Process -Name 'com.docker.backend' -ErrorAction SilentlyContinue) {
  $desktopStatus = (docker desktop status --format json | ConvertFrom-Json).Status
  if ($LASTEXITCODE) { throw 'Docker Desktop status is unavailable.' }
}
if ($desktopStatus -ne 'running') {
  if ($Action -in 'Status', 'Stop') {
    Write-Output "Docker Desktop is $desktopStatus."
    return
  }
  docker desktop start --timeout 180
  if ($LASTEXITCODE) { throw 'Docker Desktop failed to start.' }
}

function Get-BaselineState {
  $info = docker --context desktop-linux container inspect $vm | ConvertFrom-Json
  if ($LASTEXITCODE -or $info.Config.Labels.'elo.baseline' -ne $pin -or
      $info.HostConfig.NetworkMode -ne 'none' -or $info.Mounts.Count -ne 1 -or
      $info.Mounts[0].Type -ne 'volume' -or $info.Mounts[0].Name -notmatch '^elo-noble-qa-[0-9a-f]{8}-disk$' -or $info.Mounts[0].Destination -ne '/vm') {
    throw 'The expected offline baseline VM or its dedicated disk is unavailable.'
  }
  return $info.State.Status
}

function Stop-BaselineGuest {
  docker --context desktop-linux exec $vm ./guest 'flock -n /home/ubuntu/.baseline.lock sudo -n poweroff'
  if ($LASTEXITCODE) { throw 'Could not shut down the guest. Check whether a test is running.' }
  for ($i = 0; $i -lt 60; $i++) {
    if ((Get-BaselineState) -eq 'exited') {
      Write-Output 'Baseline VM stopped.'
      return
    }
    Start-Sleep -Seconds 1
  }
  throw 'Guest shutdown has not completed. Check the VM status.'
}

$state = Get-BaselineState
if ($Action -eq 'Status') {
  Write-Output "$vm is $state. External networking is disabled."
  return
}
if ($Action -eq 'Stop') {
  if ($state -eq 'running') { Stop-BaselineGuest }
  return
}
$startedHere = $state -ne 'running'
if ($startedHere) {
  wsl.exe -d docker-desktop -u root -- sh -c 'if [ ! -c /dev/kvm ]; then modprobe kvm_intel || exit 1; fi; test -c /dev/kvm'
  if ($LASTEXITCODE) { throw 'KVM is unavailable in the Docker Desktop WSL instance.' }
  docker --context desktop-linux start $vm | Out-Null
  if ($LASTEXITCODE) { throw 'Could not start the baseline VM.' }
}
docker --context desktop-linux exec $vm sh -c 'for i in $(seq 1 90); do ./guest "docker info >/dev/null" 2>/dev/null && exit 0; sleep 1; done; exit 1'
if ($LASTEXITCODE) { throw 'Guest startup timed out. Check Docker Desktop and retry with -Action Stop.' }

try {
  docker --context desktop-linux cp (Join-Path $PSScriptRoot 'check.sh') "${vm}:/vm/check.sh"
  if ($LASTEXITCODE) { throw 'Could not copy the baseline check script.' }
  docker --context desktop-linux exec $vm sh -c './guest "env -i HOME=/home/ubuntu USER=ubuntu LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin bash -s -- $1" < /vm/check.sh' sh $Action
  if ($LASTEXITCODE) { throw 'Baseline check failed.' }
} finally {
  if ($startedHere) { Stop-BaselineGuest }
}
