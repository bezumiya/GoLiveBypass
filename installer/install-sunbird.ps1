<#
.SYNOPSIS
GoLiveBypass (Sunbird / Discord Phoenix) — Instalador Windows x64 (1 comando).

.EXAMPLE
irm https://raw.githubusercontent.com/bezumiya/GoLiveBypass/main/installer/install-sunbird.ps1 | iex
#>
[CmdletBinding()]
param(
    [string]$Repo = "bezumiya/GoLiveBypass",
    [ValidateSet("auto", "stable", "beta")]
    [string]$Channel = "auto",
    [string]$Tag = "",
    [string]$SunbirdDir = "",
    [string]$DataDir = "",
    [switch]$NoPrompt
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Test-AllowedRepo([string]$Value) {
    return $Value -eq "bezumiya/GoLiveBypass" -or $Value -eq "pdl-clay/GoLiveBypass"
}

function Parse-SemverTuple([string]$TagValue, [string]$PrefixRegex) {
    if ([string]::IsNullOrWhiteSpace($TagValue)) { return $null }
    $m = [regex]::Match($TagValue.Trim(), $PrefixRegex)
    if (-not $m.Success) { return $null }
    $maj = [long]$m.Groups[1].Value
    $min = [long]$m.Groups[2].Value
    $pat = [long]$m.Groups[3].Value
    $pre = $m.Groups[4].Value
    $isStable = [string]::IsNullOrEmpty($pre)
    $preParts = @()
    if (-not $isStable) {
        $norm = $pre -replace '^beta-(\d+)$', 'beta.$1'
        $preParts = $norm.Split('.')
    }
    return [pscustomobject]@{
        Major = $maj
        Minor = $min
        Patch = $pat
        IsStable = $isStable
        Pre = $preParts
    }
}

function Compare-SemverTuple($A, $B) {
    foreach ($pair in @(
        @($A.Major, $B.Major),
        @($A.Minor, $B.Minor),
        @($A.Patch, $B.Patch)
    )) {
        if ($pair[0] -lt $pair[1]) { return -1 }
        if ($pair[0] -gt $pair[1]) { return 1 }
    }
    if ($A.IsStable -and $B.IsStable) { return 0 }
    if ($A.IsStable) { return 1 }
    if ($B.IsStable) { return -1 }
    $max = [Math]::Max($A.Pre.Count, $B.Pre.Count)
    for ($i = 0; $i -lt $max; $i++) {
        if ($i -ge $A.Pre.Count) { return -1 }
        if ($i -ge $B.Pre.Count) { return 1 }
        $ia = $A.Pre[$i]
        $ib = $B.Pre[$i]
        $numA = $ia -match '^\d+$'
        $numB = $ib -match '^\d+$'
        if ($numA -and $numB) {
            $na = [long]$ia
            $nb = [long]$ib
            if ($na -lt $nb) { return -1 }
            if ($na -gt $nb) { return 1 }
        } elseif ($numA -ne $numB) {
            return $(if ($numA) { -1 } else { 1 })
        } elseif ($ia -ne $ib) {
            return [string]::CompareOrdinal($ia, $ib)
        }
    }
    return 0
}

function Get-SafeAssetUrl($Assets, [string]$AssetName, [string]$ExpectedRepo) {
    if (-not $Assets) { return $null }
    $item = $Assets | Where-Object { $_.name -eq $AssetName } | Select-Object -First 1
    if (-not $item -or -not $item.browser_download_url) { return $null }
    $url = [string]$item.browser_download_url
    $lower = $url.ToLowerInvariant()
    if ($url.Contains("\") -or $url.Contains("..") -or $lower.Contains("%2e") -or $lower.Contains("%2f") -or $lower.Contains("%5c")) {
        return $null
    }
    if (-not $url.StartsWith("https://github.com/$ExpectedRepo/releases/download/")) {
        return $null
    }
    return $url
}

function Download-VerifiedFile([string]$Url, [string]$ShaUrl, [string]$DestPath, [string]$ExpectedName, [string]$TempDir) {
    $shaPath = Join-Path $TempDir "$ExpectedName.sha256"
    $headers = @{ "User-Agent" = "GoLiveBypass-Sunbird-Installer/1.0" }
    Invoke-WebRequest -Uri $ShaUrl -OutFile $shaPath -UseBasicParsing -Headers $headers
    $rawLine = (Get-Content -Path $shaPath -Encoding UTF8 | Where-Object { $_.Trim() -ne "" } | Select-Object -First 1)
    if (-not $rawLine) { throw "Arquivo .sha256 vazio para $ExpectedName." }
    $m = [regex]::Match($rawLine.Trim(), '^([0-9a-fA-F]{64})(?:\s+[*]?(.*))?$')
    if (-not $m.Success) { throw "Formato .sha256 invalido para $ExpectedName." }
    $want = $m.Groups[1].Value.ToLowerInvariant()
    $listed = $m.Groups[2].Value.Trim().Replace("\", "/").Split("/")[-1]
    if ($listed -and $listed -ne $ExpectedName) {
        throw "Checksum pertence a '$listed', esperado '$ExpectedName'."
    }
    Invoke-WebRequest -Uri $Url -OutFile $DestPath -UseBasicParsing -Headers $headers
    $got = (Get-FileHash -Path $DestPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($got -ne $want) {
        throw "SHA-256 invalido para $ExpectedName (esperado $want, obtido $got)."
    }
    return $want
}

if (-not (Test-AllowedRepo $Repo)) {
    throw "Repositorio recusado pela politica de seguranca: $Repo"
}

if ($Tag -and -not $Tag.StartsWith("sunbird-v")) {
    throw "Tag invalida para Sunbird: $Tag"
}

if ([string]::IsNullOrWhiteSpace($SunbirdDir)) {
    # No Windows, o Sunbird guarda o launcher/phoenix.dll em %LOCALAPPDATA%\Sunbird,
    # mas os plugins ficam no home de dados do Discord Phoenix:
    # %LOCALAPPDATA%\DiscordPhoenix\sunbird (instalador oficial) ou
    # %LOCALAPPDATA%\Discord*-PhoenixData\sunbird (Phoenix no Discord Stable/PTB/Canary).
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "DiscordPhoenix\sunbird"),
        (Join-Path $env:LOCALAPPDATA "Discord-PhoenixData\sunbird"),
        (Join-Path $env:LOCALAPPDATA "DiscordPTB-PhoenixData\sunbird"),
        (Join-Path $env:LOCALAPPDATA "DiscordCanary-PhoenixData\sunbird"),
        (Join-Path $env:LOCALAPPDATA "Discord\phoenix\sunbird"),
        (Join-Path $env:LOCALAPPDATA "discord-phoenix\sunbird"),
        (Join-Path $env:APPDATA "DiscordPhoenix\sunbird"),
        (Join-Path $env:APPDATA "discord-phoenix\sunbird")
    )
    $found = $candidates | Where-Object {
        (Test-Path (Join-Path $_ "plugins")) -or
        (Test-Path (Join-Path $_ "plugins.json")) -or
        (Test-Path (Join-Path $_ "launcher.conf")) -or
        (Test-Path (Join-Path $_ "locators.json"))
    } | Select-Object -First 1
    if (-not $found) {
        $found = $candidates | Where-Object {
            (Test-Path $_) -or (Test-Path (Split-Path -Parent $_))
        } | Select-Object -First 1
    }
    $SunbirdDir = if ($found) { $found } else { $candidates[0] }
}

if ([string]::IsNullOrWhiteSpace($DataDir)) {
    $DataDir = Join-Path $env:LOCALAPPDATA "GoLiveBypass\sunbird-vpn"
}

$apiBase = if ($env:GOLIVE_SUNBIRD_API_BASE) { $env:GOLIVE_SUNBIRD_API_BASE.TrimEnd("/") } else { "https://api.github.com" }
$apiUrl = "$apiBase/repos/$Repo/releases?per_page=30"

Write-Host "[GoLiveBypass] Buscando versao do Sunbird ($Repo, canal=$Channel)..." -ForegroundColor Cyan
$releases = Invoke-RestMethod -Uri $apiUrl -Headers @{
    "Accept" = "application/vnd.github+json"
    "User-Agent" = "GoLiveBypass-Sunbird-Installer/1.0"
}

$sunbirdCandidates = @()
$helperCandidates = @()

foreach ($r in $releases) {
    if ($r.draft -eq $true -or -not $r.tag_name) { continue }
    $rTag = [string]$r.tag_name
    $assets = @($r.assets)
    $isPreReleaseFlag = [bool]$r.prerelease

    $sv = Parse-SemverTuple $rTag '^sunbird-v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$'
    if ($sv) {
        $jsUrl = Get-SafeAssetUrl $assets "goLiveBypass-sunbird.js" $Repo
        $jsShaUrl = Get-SafeAssetUrl $assets "goLiveBypass-sunbird.js.sha256" $Repo
        $dllUrl = Get-SafeAssetUrl $assets "golive-sunbird-native-win-x64.dll" $Repo
        $dllShaUrl = Get-SafeAssetUrl $assets "golive-sunbird-native-win-x64.dll.sha256" $Repo
        if ($jsUrl -and $jsShaUrl -and $dllUrl -and $dllShaUrl) {
            $helperAsset = $assets | Where-Object { $_.name -match '^proton-confgen(?:-[0-9A-Za-z.-]+)?-win-x64\.exe$' } | Select-Object -First 1
            $hUrl = $null; $hSha = $null; $hName = ""
            if ($helperAsset) {
                $hName = [string]$helperAsset.name
                $hUrl = Get-SafeAssetUrl $assets $hName $Repo
                $hSha = Get-SafeAssetUrl $assets "$hName.sha256" $Repo
            }
            $sunbirdCandidates += [pscustomobject]@{
                Tag = $rTag
                Ver = $sv
                IsPre = ($isPreReleaseFlag -or -not $sv.IsStable)
                JsUrl = $jsUrl
                JsShaUrl = $jsShaUrl
                DllUrl = $dllUrl
                DllShaUrl = $dllShaUrl
                HelperName = $hName
                HelperUrl = $(if ($hUrl -and $hSha) { $hUrl } else { "" })
                HelperShaUrl = $(if ($hUrl -and $hSha) { $hSha } else { "" })
            }
        }
    }

    $hv = Parse-SemverTuple $rTag '^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$'
    if ($hv) {
        $helperAsset = $assets | Where-Object { $_.name -match '^proton-confgen(?:-[0-9A-Za-z.-]+)?-win-x64\.exe$' } | Select-Object -First 1
        if ($helperAsset) {
            $hName = [string]$helperAsset.name
            $hUrl = Get-SafeAssetUrl $assets $hName $Repo
            $hSha = Get-SafeAssetUrl $assets "$hName.sha256" $Repo
            if ($hUrl -and $hSha) {
                $helperCandidates += [pscustomobject]@{
                    Tag = $rTag
                    Ver = $hv
                    IsPre = ($isPreReleaseFlag -or -not $hv.IsStable)
                    HelperName = $hName
                    HelperUrl = $hUrl
                    HelperShaUrl = $hSha
                }
            }
        }
    }
}

$chosen = $null
if ($Tag) {
    $chosen = $sunbirdCandidates | Where-Object { $_.Tag -eq $Tag } | Select-Object -First 1
} else {
    $pool = if ($Channel -eq "stable") {
        @($sunbirdCandidates | Where-Object { -not $_.IsPre })
    } elseif ($Channel -eq "beta") {
        $sunbirdCandidates
    } else {
        $st = @($sunbirdCandidates | Where-Object { -not $_.IsPre })
        if ($st.Count -gt 0) { $st } else { $sunbirdCandidates }
    }
    foreach ($item in $pool) {
        if (-not $chosen -or (Compare-SemverTuple $item.Ver $chosen.Ver) -gt 0) {
            $chosen = $item
        }
    }
}

if (-not $chosen) {
    throw "Nenhuma release compativel do GoLiveBypass Sunbird encontrada em $Repo."
}

$helperName = $chosen.HelperName
$helperUrl = $chosen.HelperUrl
$helperShaUrl = $chosen.HelperShaUrl
if (-not $helperUrl -and $helperCandidates.Count -gt 0) {
    $hPool = if ($chosen.IsPre) { $helperCandidates } else { @($helperCandidates | Where-Object { -not $_.IsPre }) }
    if ($hPool.Count -eq 0) { $hPool = $helperCandidates }
    $bestHelper = $null
    foreach ($h in $hPool) {
        if (-not $bestHelper -or (Compare-SemverTuple $h.Ver $bestHelper.Ver) -gt 0) {
            $bestHelper = $h
        }
    }
    if ($bestHelper) {
        $helperName = $bestHelper.HelperName
        $helperUrl = $bestHelper.HelperUrl
        $helperShaUrl = $bestHelper.HelperShaUrl
    }
}

$tempDir = Join-Path ([IO.Path]::GetTempPath()) ("golive-sunbird-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null

try {
    Write-Host "[GoLiveBypass] Baixando e verificando SHA-256 de $($chosen.Tag)..." -ForegroundColor Cyan
    $jsStage = Join-Path $tempDir "goLiveBypass-sunbird.js"
    $null = Download-VerifiedFile $chosen.JsUrl $chosen.JsShaUrl $jsStage "goLiveBypass-sunbird.js" $tempDir
    $jsHead = Get-Content -Path $jsStage -TotalCount 12 -Encoding UTF8 | Out-String
    if (-not $jsHead.Contains("// @name GoLiveBypass")) {
        throw "Arquivo goLiveBypass-sunbird.js sem cabecalho esperado."
    }

    $dllStage = Join-Path $tempDir "golive-sunbird-native-win-x64.dll"
    $dllHash = Download-VerifiedFile $chosen.DllUrl $chosen.DllShaUrl $dllStage "golive-sunbird-native-win-x64.dll" $tempDir

    $helperStage = $null
    if ($helperUrl -and $helperShaUrl) {
        $helperStage = Join-Path $tempDir "proton-confgen.exe"
        $null = Download-VerifiedFile $helperUrl $helperShaUrl $helperStage $helperName $tempDir
    }

    $pluginsDir = Join-Path $SunbirdDir "plugins"
    $nativeDir = Join-Path $SunbirdDir "native"
    $binDir = Join-Path $DataDir "bin"
    New-Item -ItemType Directory -Force -Path $pluginsDir, $nativeDir, $binDir | Out-Null

    Copy-Item -Force $jsStage (Join-Path $pluginsDir "goLiveBypass-sunbird.js")
    Copy-Item -Force $dllStage (Join-Path $nativeDir "$dllHash.dll")
    if ($helperStage) {
        Copy-Item -Force $helperStage (Join-Path $binDir "proton-confgen.exe")
    }

    $installedChannel = if ($chosen.IsPre) { "beta" } else { "stable" }
    $pjPath = Join-Path $SunbirdDir "plugins.json"
    $pdata = @{}
    if (Test-Path $pjPath) {
        try {
            $parsed = Get-Content -Raw -Path $pjPath -Encoding UTF8 | ConvertFrom-Json
            foreach ($prop in $parsed.PSObject.Properties) { $pdata[$prop.Name] = $prop.Value }
        } catch { $pdata = @{} }
    }
    if ($pdata["disabled"] -is [System.Collections.IEnumerable]) {
        $pdata["disabled"] = @($pdata["disabled"] | Where-Object { $_ -ne "goLiveBypass-sunbird" })
    }
    $settingsObj = @{}
    if ($pdata["settings"]) {
        foreach ($prop in $pdata["settings"].PSObject.Properties) { $settingsObj[$prop.Name] = $prop.Value }
    }
    $pluginSettings = @{}
    if ($settingsObj["goLiveBypass-sunbird"]) {
        foreach ($prop in $settingsObj["goLiveBypass-sunbird"].PSObject.Properties) { $pluginSettings[$prop.Name] = $prop.Value }
    }
    $pluginSettings["nativeUrl"] = $chosen.DllUrl
    $pluginSettings["nativeSha256"] = $dllHash
    if (-not $pluginSettings.ContainsKey("updateChannel")) {
        $pluginSettings["updateChannel"] = $installedChannel
    }
    $settingsObj["goLiveBypass-sunbird"] = $pluginSettings
    $pdata["settings"] = $settingsObj
    ($pdata | ConvertTo-Json -Depth 10) | Set-Content -Path $pjPath -Encoding UTF8

    $njPath = Join-Path $SunbirdDir "native.json"
    $ndata = @{}
    if (Test-Path $njPath) {
        try {
            $nparsed = Get-Content -Raw -Path $njPath -Encoding UTF8 | ConvertFrom-Json
            foreach ($prop in $nparsed.PSObject.Properties) { $ndata[$prop.Name] = $prop.Value }
        } catch { $ndata = @{} }
    }
    $nEntry = @{}
    if ($ndata["goLiveBypass-sunbird"]) {
        foreach ($prop in $ndata["goLiveBypass-sunbird"].PSObject.Properties) { $nEntry[$prop.Name] = $prop.Value }
    }
    $libs = @()
    if ($nEntry["libraries"]) { $libs = @($nEntry["libraries"]) }
    if ($libs -notcontains $dllHash) { $libs += $dllHash }
    $nEntry["libraries"] = $libs
    $ndata["goLiveBypass-sunbird"] = $nEntry
    ($ndata | ConvertTo-Json -Depth 10) | Set-Content -Path $njPath -Encoding UTF8

    Write-Host ""
    Write-Host "[GoLiveBypass] Instalacao concluida ($($chosen.Tag) · SHA-256 verificado)!" -ForegroundColor Green
    Write-Host "  • Plugin: $(Join-Path $pluginsDir 'goLiveBypass-sunbird.js')"
    Write-Host "  • Nativo: $(Join-Path $nativeDir "$dllHash.dll")"
    if ($helperStage) {
        Write-Host "  • Helper Proton: $(Join-Path $binDir 'proton-confgen.exe')"
    }

    $wiresockFound = (Get-Service -Name "wiresock-service" -ErrorAction SilentlyContinue) -ne $null -or
        (Get-Command "wiresock-client.exe" -ErrorAction SilentlyContinue) -ne $null -or
        (Test-Path "C:\Program Files\WireSock VPN Client\bin\wiresock-client.exe") -or
        (Test-Path "C:\Program Files\WireSock Secure Connect\bin\wiresock-client.exe")

    if (-not $wiresockFound) {
        Write-Host ""
        Write-Host "[Aviso] WireSock nao encontrado no Windows (necessario para isolar somente o Discord)." -ForegroundColor Yellow
        if (-not $NoPrompt) {
            if (Get-Command winget -ErrorAction SilentlyContinue) {
                $ans = Read-Host "Deseja instalar o WireSock agora via winget? (S/n)"
                if ($ans -eq "" -or $ans -match '^[sSyY]') {
                    winget install --id WireSock.WireSockVPNClient --accept-package-agreements --accept-source-agreements
                }
            } else {
                Write-Host "Baixe o instalador oficial em: https://www.wiresock.net/"
            }
        }
    }

    Write-Host ""
    Write-Host "Proximos passos ao abrir o Discord Phoenix:" -ForegroundColor Cyan
    Write-Host "  1. Se aparecer 'Native code', clique em Aceitar / Reload."
    Write-Host "  2. Faca login na conta Proton na janela que abrir."
    Write-Host "  3. Inicie ou assista uma live normalmente — o tunel liga automatico."
} finally {
    Remove-Item -Recurse -Force -Path $tempDir -ErrorAction SilentlyContinue
}
