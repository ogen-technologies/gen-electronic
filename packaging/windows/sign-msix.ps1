param([Parameter(Mandatory=$true)][string]$Zip,[Parameter(Mandatory=$true)][string]$Thumbprint,[Parameter(Mandatory=$true)][uri]$Timestamp)
$ErrorActionPreference='Stop'
$pkg=Get-Item $Zip
if($Timestamp.Scheme -ne 'https'){throw 'Horodatage HTTPS requis.'}
$cert=Get-Item ("Cert:\CurrentUser\My\"+$Thumbprint)
if(-not $cert.HasPrivateKey){throw 'Clé de signature indisponible.'}
$version=(Get-Content "$PSScriptRoot/../../package.json" -Raw | ConvertFrom-Json).version
$sdk=Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object {$_.Directory.Parent.Name -as [version]} -Descending | Select-Object -First 1
if(-not $sdk){throw 'Installez les outils MSIX du SDK Windows.'}
$stage=Join-Path $pkg.DirectoryName ('.msix-'+[Guid]::NewGuid())
$dest=Join-Path $pkg.DirectoryName ("gen-electronic_"+$version+"_x64.msix")
try {
 Expand-Archive -LiteralPath $pkg.FullName -DestinationPath $stage
 $app=Join-Path $stage 'GenElectronic'
 $assets=New-Item -ItemType Directory (Join-Path $app 'Assets')
 Add-Type -AssemblyName System.Drawing
 $src=[System.Drawing.Image]::FromFile((Join-Path $app 'resources/icon.png'))
 try {foreach($size in 44,50,150){$img=New-Object System.Drawing.Bitmap($src,$size,$size);try{$img.Save((Join-Path $assets.FullName ("logo"+$size+".png")),[System.Drawing.Imaging.ImageFormat]::Png)}finally{$img.Dispose()}}}finally{$src.Dispose()}
 $publisher=[System.Security.SecurityElement]::Escape($cert.Subject)
 $xml=@"
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10" xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities" IgnorableNamespaces="uap rescap">
 <Identity Name="GenElectronic.Studio" Publisher="$publisher" Version="$version.0" ProcessorArchitecture="x64"/>
 <Properties><DisplayName>Gen Electronic</DisplayName><PublisherDisplayName>Gen Electronic</PublisherDisplayName><Logo>Assets\logo50.png</Logo></Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.22000.0" MaxVersionTested="10.0.26100.0"/></Dependencies><Resources><Resource Language="fr-FR"/></Resources>
 <Applications><Application Id="Studio" Executable="GenElectronic.exe" EntryPoint="Windows.FullTrustApplication"><uap:VisualElements DisplayName="Gen Electronic" Description="Atelier électronique et mécanique" BackgroundColor="transparent" Square150x150Logo="Assets\logo150.png" Square44x44Logo="Assets\logo44.png"/></Application></Applications>
 <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
"@
 [System.IO.File]::WriteAllText((Join-Path $app 'AppxManifest.xml'),$xml)
 $tempPackage=Join-Path $stage 'release.msix'
 & $sdk.FullName pack /d $app /p $tempPackage /h SHA256
 if($LASTEXITCODE){throw 'Échec MakeAppx.'}
 $sign=Join-Path $sdk.DirectoryName signtool.exe
 & $sign sign /sha1 $cert.Thumbprint /fd SHA256 /tr $Timestamp.AbsoluteUri /td SHA256 $tempPackage
 if($LASTEXITCODE){throw 'Signature refusée.'}
 & $sign verify /pa /v $tempPackage
 if($LASTEXITCODE){throw 'Signature non vérifiée.'}
 Move-Item -LiteralPath $tempPackage -Destination $dest -Force
 Write-Output $dest
} finally {if(Test-Path $stage){Remove-Item -LiteralPath $stage -Recurse -Force}}
