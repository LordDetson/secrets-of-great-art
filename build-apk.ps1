[CmdletBinding()]
param(
    [string] $OutputPath
)

$ErrorActionPreference = 'Stop'
if (-not $OutputPath) { $OutputPath = Join-Path $PSScriptRoot 'dist/letter-under-frame.apk' }
$sdkRoot = $env:ANDROID_SDK_ROOT
if (-not $sdkRoot) { $sdkRoot = $env:ANDROID_HOME }
if (-not $sdkRoot) { $sdkRoot = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
if (-not $env:JAVA_HOME) { throw 'Set JAVA_HOME to a JDK before building.' }

$buildTools = Join-Path $sdkRoot 'build-tools/36.0.0'
$androidJar = Join-Path $sdkRoot 'platforms/android-37.0/android.jar'
$java = Join-Path $env:JAVA_HOME 'bin/java.exe'
$javac = Join-Path $env:JAVA_HOME 'bin/javac.exe'
$jar = Join-Path $env:JAVA_HOME 'bin/jar.exe'
$keytool = Join-Path $env:JAVA_HOME 'bin/keytool.exe'
$aapt2 = Join-Path $buildTools 'aapt2.exe'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$d8 = Join-Path $buildTools 'lib/d8.jar'
$apksigner = Join-Path $buildTools 'lib/apksigner.jar'

function Invoke-BuildTool([string] $Tool, [string[]] $ToolArguments) {
    & $Tool @ToolArguments
    if ($LASTEXITCODE -ne 0) { throw "${Tool} failed with exit code $LASTEXITCODE." }
}

$tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$stage = Join-Path $tempRoot ('letter-under-frame-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    $stagedSource = Join-Path $stage 'source'
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'app/src/main') -Destination $stagedSource -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'LICENSE') -Destination $stagedSource
    $classes = Join-Path $stage 'classes'
    $dex = Join-Path $stage 'dex'
    New-Item -ItemType Directory -Path $classes, $dex | Out-Null
    $resources = Join-Path $stage 'resources.zip'
    $unsigned = Join-Path $stage 'unsigned.apk'
    $aligned = Join-Path $stage 'aligned.apk'
    $signed = Join-Path $stage 'signed.apk'
    $compiledJava = Join-Path $stage 'classes.jar'

    Invoke-BuildTool $aapt2 @('compile', '--dir', (Join-Path $stagedSource 'res'), '-o', $resources)
    Invoke-BuildTool $aapt2 @('link', '-o', $unsigned, '-I', $androidJar,
        '--manifest', (Join-Path $stagedSource 'AndroidManifest.xml'), $resources)
    Invoke-BuildTool $jar @('--update', '--file', $unsigned, '-C', $stagedSource, 'assets',
        '-C', $stagedSource, 'LICENSE')

    $javaSources = @(Get-ChildItem -LiteralPath (Join-Path $stagedSource 'java') -Filter '*.java' -File -Recurse)
    Invoke-BuildTool $javac (@('-encoding', 'UTF-8', '--release', '8', '-classpath', $androidJar, '-d', $classes) +
        @($javaSources.FullName))
    Invoke-BuildTool $jar @('--create', '--file', $compiledJava, '-C', $classes, '.')
    Invoke-BuildTool $java @('-cp', $d8, 'com.android.tools.r8.D8',
        '--lib', $androidJar, '--min-api', '26', '--release', '--output', $dex, $compiledJava)
    Invoke-BuildTool $jar @('--update', '--file', $unsigned, '-C', $dex, 'classes.dex')
    Invoke-BuildTool $zipalign @('-f', '4', $unsigned, $aligned)

    $keyDirectory = Join-Path $env:USERPROFILE '.android'
    New-Item -ItemType Directory -Path $keyDirectory -Force | Out-Null
    $key = Join-Path $keyDirectory 'letter-under-frame-debug.jks'
    if (-not (Test-Path -LiteralPath $key)) {
        Invoke-BuildTool $keytool @('-genkeypair', '-keystore', $key, '-storetype', 'JKS',
            '-storepass', 'android', '-keypass', 'android', '-alias', 'letter', '-keyalg', 'RSA', '-keysize', '2048',
            '-validity', '10000', '-dname', 'CN=Letter Under Frame Debug')
    }
    Invoke-BuildTool $java @('-jar', $apksigner, 'sign', '--ks', $key, '--ks-key-alias', 'letter',
        '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--v4-signing-enabled', 'false',
        '--out', $signed, $aligned)
    Invoke-BuildTool $zipalign @('-c', '4', $signed)
    Invoke-BuildTool $java @('-jar', $apksigner, 'verify', '--verbose', '--print-certs', $signed)

    $entries = @(Invoke-BuildTool $jar @('tf', $signed))
    if ($entries | Where-Object { $_.Contains('\') }) {
        throw 'APK entry names must use forward slashes.'
    }
    $assetRoot = Join-Path $stagedSource 'assets'
    $expectedAssets = @(Get-ChildItem -LiteralPath $assetRoot -File -Recurse | ForEach-Object {
        'assets/' + $_.FullName.Substring($assetRoot.Length + 1).Replace('\', '/')
    })
    $packagedAssets = @($entries | Where-Object { $_.StartsWith('assets/') -and -not $_.EndsWith('/') })
    if ($packagedAssets.Count -ne $expectedAssets.Count) { throw 'APK asset count differs from source.' }
    foreach ($asset in $expectedAssets) {
        if ($packagedAssets -cnotcontains $asset) { throw "APK is missing the exact entry '$asset'." }
    }
    Write-Output "Verified $($expectedAssets.Count) exact APK asset paths."

    $destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath $signed -Destination $destination -Force
    Get-FileHash -LiteralPath $destination -Algorithm SHA256
} finally {
    $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $resolvedStage) -eq $tempRoot -and
        (Split-Path -Leaf $resolvedStage) -match '^letter-under-frame-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
