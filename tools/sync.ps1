# Maintainer command. Push only committed main and an optional existing release tag.
[CmdletBinding()]
param(
    [ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+$')]
    [string]$Tag,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $project = Get-Content -LiteralPath project.json -Raw | ConvertFrom-Json
    $destinations = [ordered]@{
        origin = "git@github.com:$($project.github).git"
        gitee = "git@gitee.com:$($project.gitee).git"
    }
    foreach ($remote in $destinations.Keys) {
        $url = git remote get-url $remote
        if ($LASTEXITCODE -ne 0 -or $url -cne $destinations[$remote]) {
            throw "Unexpected $remote URL. Check git remote -v."
        }
    }
    $pushUrls = @(git remote get-url --push --all origin)
    if ($LASTEXITCODE -ne 0 -or ($pushUrls -join '|') -cne ($destinations.Values -join '|')) {
        throw 'Expected exactly the GitHub and Gitee push URLs on origin. See CONTRIBUTING.md.'
    }
    $branch = git branch --show-current
    if ($branch -ne 'main') { throw 'Switch to main before synchronizing.' }
    $refs = @('refs/heads/main')
    if ($Tag) {
        git merge-base --is-ancestor "refs/tags/$Tag^{commit}" refs/heads/main
        if ($LASTEXITCODE -ne 0) { throw "Missing tag or target outside main: $Tag" }
        $refs += "refs/tags/$Tag"
    }
    $expected = @{}
    [string[]]$specs = foreach ($ref in $refs) {
        $expected[$ref] = git rev-parse --verify $ref
        if ($LASTEXITCODE -ne 0) { throw "Cannot resolve $ref" }
        "$($expected[$ref]):$ref"
    }
    git push --dry-run --no-follow-tags origin @specs
    if ($LASTEXITCODE -ne 0) { throw 'Preflight failed. No changes pushed.' }
    if ($DryRun) { return }
    git push --no-follow-tags origin @specs
    $failed = $LASTEXITCODE -ne 0
    foreach ($remote in $destinations.Keys) {
        $lines = @(git ls-remote --refs $remote @refs)
        if ($LASTEXITCODE -ne 0) { $failed = $true }
        foreach ($ref in $refs) {
            $match = $lines -ccontains ($expected[$ref] + [char]9 + $ref)
            if (!$match) { $failed = $true }
            Write-Host "$remote $ref matches $($expected[$ref]) = $match"
        }
    }
    if ($failed) { throw 'Sync incomplete. Inspect both remotes, resolve any divergence, then retry.' }
} finally {
    Pop-Location
}
