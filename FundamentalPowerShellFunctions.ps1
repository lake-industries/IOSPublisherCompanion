# Fundamental PowerShell Functions
# A collection of essential functions for common tasks

# ============================================================================
# FILE OPERATIONS
# ============================================================================

function Get-FileInfo {
    <#
    .SYNOPSIS
    Get detailed information about a file
    .PARAMETER Path
    Path to the file
    #>
    param([string]$Path)
    
    if (Test-Path $Path) {
        Get-Item $Path | Select-Object Name, FullName, Length, LastWriteTime, Extension
    } else {
        Write-Error "File not found: $Path"
    }
}

function Copy-FileWithBackup {
    <#
    .SYNOPSIS
    Copy a file and create a backup if destination exists
    .PARAMETER Source
    Source file path
    .PARAMETER Destination
    Destination file path
    #>
    param([string]$Source, [string]$Destination)
    
    if (-not (Test-Path $Source)) {
        Write-Error "Source file not found: $Source"
        return
    }
    
    if (Test-Path $Destination) {
        $backup = "$Destination.backup"
        Copy-Item $Destination $backup
        Write-Host "Backup created: $backup"
    }
    
    Copy-Item $Source $Destination
    Write-Host "File copied: $Destination"
}

function Remove-OldFiles {
    <#
    .SYNOPSIS
    Remove files older than specified days
    .PARAMETER Path
    Directory path
    .PARAMETER Days
    Age threshold in days
    #>
    param([string]$Path, [int]$Days = 30)
    
    if (-not (Test-Path $Path)) {
        Write-Error "Path not found: $Path"
        return
    }
    
    $cutoffDate = (Get-Date).AddDays(-$Days)
    $files = Get-ChildItem $Path -Recurse -File | Where-Object { $_.LastWriteTime -lt $cutoffDate }
    
    $files | Remove-Item -Force
    Write-Host "Removed $($files.Count) files older than $Days days"
}

# ============================================================================
# STRING OPERATIONS
# ============================================================================

function Convert-StringToBase64 {
    <#
    .SYNOPSIS
    Convert a string to Base64 encoding
    .PARAMETER String
    String to encode
    #>
    param([string]$String)
    
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($String)
    [Convert]::ToBase64String($bytes)
}

function Convert-Base64ToString {
    <#
    .SYNOPSIS
    Convert Base64 string to regular text
    .PARAMETER Base64String
    Base64 encoded string
    #>
    param([string]$Base64String)
    
    $bytes = [Convert]::FromBase64String($Base64String)
    [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Measure-StringLength {
    <#
    .SYNOPSIS
    Get string length and character statistics
    .PARAMETER String
    String to measure
    #>
    param([string]$String)
    
    $object = @{
        Length = $String.Length
        Words = ($String.Split(' ') | Where-Object { $_ }).Count
        Uppercase = ([regex]::Matches($String, '[A-Z]')).Count
        Lowercase = ([regex]::Matches($String, '[a-z]')).Count
        Numbers = ([regex]::Matches($String, '[0-9]')).Count
    }
    
    [PSCustomObject]$object
}

# ============================================================================
# SYSTEM INFORMATION
# ============================================================================

function Get-SystemInfo {
    <#
    .SYNOPSIS
    Get comprehensive system information
    #>
    
    $osInfo = Get-CimInstance Win32_OperatingSystem
    $computerInfo = Get-CimInstance Win32_ComputerSystem
    
    $object = @{
        ComputerName = $env:COMPUTERNAME
        OSVersion = $osInfo.Caption
        BuildNumber = $osInfo.BuildNumber
        Processor = $computerInfo.Manufacturer
        RAM_GB = [math]::Round($computerInfo.TotalPhysicalMemory / 1GB)
        Architecture = $osInfo.OSArchitecture
        InstallDate = $osInfo.InstallDate
        LastBootTime = $osInfo.LastBootUpTime
    }
    
    [PSCustomObject]$object
}

function Get-DiskUsage {
    <#
    .SYNOPSIS
    Get disk usage for all drives
    #>
    
    Get-Volume | Select-Object DriveLetter, FileSystemLabel, Size, SizeRemaining, @{
        Name = "UsedSpace_GB"
        Expression = { [math]::Round(($_.Size - $_.SizeRemaining) / 1GB, 2) }
    }, @{
        Name = "FreeSpace_GB"
        Expression = { [math]::Round($_.SizeRemaining / 1GB, 2) }
    }, @{
        Name = "UsagePercent"
        Expression = { [math]::Round(((($_.Size - $_.SizeRemaining) / $_.Size) * 100), 2) }
    }
}

function Get-ProcessInfo {
    <#
    .SYNOPSIS
    Get information about running processes
    .PARAMETER Name
    Process name filter
    #>
    param([string]$Name = "*")
    
    Get-Process $Name -ErrorAction SilentlyContinue | Select-Object Name, Id, Handles, WorkingSet, CPU, @{
        Name = "Memory_MB"
        Expression = { [math]::Round($_.WorkingSet / 1MB, 2) }
    }, @{
        Name = "CPU_Seconds"
        Expression = { [math]::Round($_.CPU.TotalSeconds, 2) }
    }
}

# ============================================================================
# ERROR HANDLING & LOGGING
# ============================================================================

function Write-LogMessage {
    <#
    .SYNOPSIS
    Write a log message with timestamp
    .PARAMETER Message
    Message to log
    .PARAMETER Level
    Log level (Info, Warning, Error)
    .PARAMETER LogFile
    Optional file path to write to
    #>
    param(
        [string]$Message,
        [ValidateSet('Info', 'Warning', 'Error')]
        [string]$Level = 'Info',
        [string]$LogFile
    )
    
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $output = "[$timestamp] [$Level] $Message"
    
    Write-Host $output -ForegroundColor $(
        switch($Level) {
            'Info' { 'White' }
            'Warning' { 'Yellow' }
            'Error' { 'Red' }
        }
    )
    
    if ($LogFile) {
        Add-Content -Path $LogFile -Value $output
    }
}

function Invoke-WithErrorHandling {
    <#
    .SYNOPSIS
    Execute a script block with error handling
    .PARAMETER ScriptBlock
    Script block to execute
    .PARAMETER ErrorMessage
    Custom error message
    #>
    param(
        [scriptblock]$ScriptBlock,
        [string]$ErrorMessage = "An error occurred"
    )
    
    try {
        & $ScriptBlock
    } catch {
        Write-LogMessage -Message "$ErrorMessage`nDetails: $_" -Level Error
        return $false
    }
    
    return $true
}

# ============================================================================
# OBJECT OPERATIONS
# ============================================================================

function Export-ObjectToJson {
    <#
    .SYNOPSIS
    Export object to JSON file
    .PARAMETER Object
    Object to export
    .PARAMETER Path
    File path
    #>
    param($Object, [string]$Path)
    
    $Object | ConvertTo-Json -Depth 10 | Set-Content $Path
    Write-Host "Object exported to: $Path"
}

function Import-ObjectFromJson {
    <#
    .SYNOPSIS
    Import object from JSON file
    .PARAMETER Path
    File path
    #>
    param([string]$Path)
    
    if (Test-Path $Path) {
        Get-Content $Path | ConvertFrom-Json
    } else {
        Write-Error "File not found: $Path"
    }
}

function Group-ObjectsByProperty {
    <#
    .SYNOPSIS
    Group objects by a property
    .PARAMETER Objects
    Objects to group
    .PARAMETER Property
    Property to group by
    #>
    param($Objects, [string]$Property)
    
    $Objects | Group-Object -Property $Property
}

# ============================================================================
# NETWORK OPERATIONS
# ============================================================================

function Test-Connectivity {
    <#
    .SYNOPSIS
    Test connectivity to hosts
    .PARAMETER Hosts
    Array of hostnames/IPs
    #>
    param([string[]]$Hosts)
    
    foreach ($host in $Hosts) {
        $result = Test-Connection -ComputerName $host -Count 1 -ErrorAction SilentlyContinue
        $status = if ($result) { 'Online' } else { 'Offline' }
        [PSCustomObject]@{ Host = $host; Status = $status }
    }
}

function Get-NetworkInfo {
    <#
    .SYNOPSIS
    Get network adapter information
    #>
    
    Get-NetAdapter | Select-Object Name, Status, MacAddress, InterfaceDescription, @{
        Name = 'IPv4'
        Expression = { (Get-NetIPAddress -InterfaceIndex $_.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress }
    }
}

# ============================================================================
# ADVANCED UTILITIES
# ============================================================================

function Measure-ExecutionTime {
    <#
    .SYNOPSIS
    Measure script block execution time
    .PARAMETER ScriptBlock
    Script block to measure
    #>
    param([scriptblock]$ScriptBlock)
    
    $start = Get-Date
    & $ScriptBlock
    $end = Get-Date
    
    $duration = $end - $start
    Write-Host "Execution time: $($duration.TotalSeconds) seconds"
}

function Find-DuplicateFiles {
    <#
    .SYNOPSIS
    Find duplicate files by hash in directory
    .PARAMETER Path
    Directory path
    #>
    param([string]$Path)
    
    if (-not (Test-Path $Path)) {
        Write-Error "Path not found: $Path"
        return
    }
    
    Get-ChildItem $Path -File -Recurse | 
    Get-FileHash | 
    Group-Object -Property Hash | 
    Where-Object { $_.Count -gt 1 } | 
    Select-Object @{
        Name = 'Hash'
        Expression = { $_.Name }
    }, @{
        Name = 'DuplicateCount'
        Expression = { $_.Count }
    }, @{
        Name = 'Files'
        Expression = { $_.Group.Path }
    }
}

function Restart-AsAdmin {
    <#
    .SYNOPSIS
    Restart current PowerShell session as Administrator
    #>
    
    if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"& '$PSCommandPath'`"" -Verb RunAs
        exit
    }
}

# Export all functions
Export-ModuleMember -Function *
