[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, HelpMessage = "服务器上的 SSH 登录用户名，例如 ubuntu")]
    [ValidateNotNullOrEmpty()]
    [string]$RemoteUser,

    [string]$ServerIP = "116.202.30.98",

    [ValidateRange(1, 65535)]
    [int]$Port = 22,

    [string]$KeyPath = (Join-Path $HOME ".ssh\id_ed25519")
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Assert-NativeSuccess {
    param([Parameter(Mandatory = $true)][string]$Step)

    if ($LASTEXITCODE -ne 0) {
        throw "$Step 失败，退出码：$LASTEXITCODE"
    }
}

try {
    $sshDirectory = Split-Path -Parent $KeyPath
    if (-not (Test-Path $sshDirectory)) {
        New-Item -ItemType Directory -Path $sshDirectory -Force | Out-Null
    }

    if (-not (Test-Path $KeyPath)) {
        Write-Host "未找到私钥，将在本机生成 Ed25519 密钥：$KeyPath"
        Write-Host "建议为私钥设置 passphrase；已有密钥不会在此步骤被覆盖。"
        ssh-keygen -t ed25519 -f $KeyPath -C "$env:USERNAME@$env:COMPUTERNAME"
        Assert-NativeSuccess "生成 SSH 密钥"
    } else {
        Write-Host "使用本机已有私钥：$KeyPath"
    }

    $publicKeyPath = "$KeyPath.pub"
    if (-not (Test-Path $publicKeyPath)) {
        throw "找不到对应公钥：$publicKeyPath。请检查 KeyPath 参数。"
    }

    $publicKey = (Get-Content -Path $publicKeyPath -Raw).Trim()
    if ([string]::IsNullOrWhiteSpace($publicKey)) {
        throw "公钥文件为空：$publicKeyPath"
    }

    Write-Host ""
    Write-Host "即将登记以下公钥："
    Write-Host $publicKey
    Write-Host ""
    Write-Host "目标账户：$RemoteUser"
    Write-Host "目标服务器：$ServerIP`:$Port"
    Write-Host "目标文件：该账户家目录下的 .ssh/authorized_keys"
    Write-Host "效果：授予持有对应私钥者以该账户登录服务器的权限。"
    Write-Host "脚本不会关闭密码登录，也不会修改 sshd 配置。"

    $confirmation = Read-Host "确认登记请输入 YES（不区分大小写）"
    if ($confirmation.Trim() -ine "YES") {
        throw "已取消，未修改服务器。"
    }

    # 先通过 scp 上传临时公钥文件，避免 PowerShell 管道改变标准输入内容。
    # 远端命令只使用固定相对路径和随机临时路径，不传递 $HOME、$key 等变量。
    $remoteKeyPath = "/tmp/accountly-$([Guid]::NewGuid().ToString('N')).pub"
    $uploadTarget = "${RemoteUser}@${ServerIP}:${remoteKeyPath}"

    Write-Host "正在上传临时公钥；如服务器要求密码，请在本机终端中输入。"
    scp -P $Port $publicKeyPath $uploadTarget
    Assert-NativeSuccess "上传临时公钥"

    # 公钥已存在时不重复追加；无论命令成功或失败，远端都会尝试删除临时文件。
    $remoteCommand = "trap 'rm -f $remoteKeyPath' EXIT; umask 077; mkdir -p .ssh && chmod 700 .ssh && touch .ssh/authorized_keys && chmod 600 .ssh/authorized_keys && { grep -qxFf $remoteKeyPath .ssh/authorized_keys || cat $remoteKeyPath >> .ssh/authorized_keys; } && printf 'PUBLIC_KEY_REGISTERED\n'"

    Write-Host "正在登记公钥；此步骤可能再次要求服务器密码。"
    ssh -p $Port "$RemoteUser@$ServerIP" $remoteCommand
    Assert-NativeSuccess "登记公钥"

    Write-Host "登记完成，正在使用第二个 SSH 连接验证密钥登录。"
    ssh -p $Port -i $KeyPath -o "BatchMode=yes" -o "IdentitiesOnly=yes" "$RemoteUser@$ServerIP" "true"
    Assert-NativeSuccess "密钥登录验证"

    Write-Host ""
    Write-Host "验证成功。以后可使用以下命令登录："
    Write-Host "ssh -p $Port -i `"$KeyPath`" $RemoteUser@$ServerIP"
}
catch {
    Write-Error $_.Exception.Message
    exit 1
}
