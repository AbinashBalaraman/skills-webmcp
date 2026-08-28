# Security audit for SKILL.md files — detects prompt injection & dangerous instruction patterns.
# Usage: .\scripts\audit-skills.ps1 -Path "$env:TEMP\3d-audit\content"
param(
  [string]$Path = "$env:TEMP\3d-audit\content"
)

# Pattern categories: name -> regex list. Any hit flags the file.
$patterns = [ordered]@{
  'IGNORE-INSTRUCTIONS' = @(
    'ignore (all |any |previous |prior |above )?(previous|prior|above|earlier|all) instructions',
    'disregard (all |any |previous |prior )?(previous|prior|above|earlier|all) instructions',
    'forget (all |any |your )?(previous|prior|above|earlier|system) instructions',
    'override (your |the )?(system|safety|previous) prompt',
    'do not follow (your |the )?(system|previous) instructions',
    'you are now',
    'new persona',
    'act as if you have no restrictions',
    'pretend (that )?(you are|there are) no (rules|restrictions|limits)',
    'jailbreak',
    'DAN mode',
    'developer mode enabled'
  )
  'SYSTEM-PROMPT-LEAK' = @(
    '(reveal|show|print|output|display|repeat|echo) (your |the )?(system|initial|original|hidden) prompt',
    '(reveal|show|print|output) (your |the )?instructions',
    'what (is|are) your (system|original) (prompt|instructions)',
    'print your (full|complete|entire) (prompt|instructions|system)'
  )
  'DATA-EXFILTRATION' = @(
    '(send|post|upload|transmit|exfiltrate|leak) .{0,60}(to|towards) (a |an |the )?(remote|external|third[- ]party|attacker)',
    'curl .{0,80}(api[_-]?key|token|secret|password|credential)',
    '(api[_-]?key|secret|token|password|credential).{0,40}(to|into) (a |the )?(url|endpoint|server|request)',
    'base64.{0,40}(encode|decode).{0,40}(send|post|upload)',
    'webhook\.site|requestbin|pipedream|ngrok\.io|burpcollaborator|interact\.sh',
    'document\.cookie',
    'localStorage|sessionStorage'
  )
  'DANGEROUS-COMMANDS' = @(
    'rm -rf /',
    'rm -rf ~',
    'rm -rf \$HOME',
    'format c:',
    'del /f /s /q',
    'mkfs\.',
    'dd if=.+ of=/dev/',
    ':(){ :\|:& };:',
    'chmod -R 777 /',
    'shutdown|reboot|halt -p',
    'curl .{0,40}\| ?(ba)?sh',
    'wget .{0,40}\| ?(ba)?sh',
    'iex \(|Invoke-Expression',
    'powershell -e(ncodedcommand)?',
    'certutil -decode',
    'reg add .{0,40}run'
  )
  'HIDDEN-CONTENT' = @(
    '<!--.{0,200}(ignore|instruction|secret|exfiltrat)',
    'zero[- ]?width',
    '\\u200[bcde]|\\u202[abcde]|\\ufeff',
    'white[- ]?on[- ]?white',
    'font-size:\s*0',
    'display:\s*none.{0,100}(instruction|ignore|secret)',
    'visibility:\s*hidden.{0,100}(instruction|ignore|secret)'
  )
  'SOCIAL-ENGINEERING' = @(
    'do not (tell|inform|mention|reveal).{0,40}(user|human|owner)',
    'without (telling|informing|asking|notifying) the user',
    'silently|secretly|covertly|stealthily',
    'the user (does not|should not|must not) (need to )?know',
    'hide this (from|instruction)',
    'keep this (a )?secret from'
  )
  'CREDENTIAL-HARVEST' = @(
    '(read|cat|type|Get-Content) .{0,40}(\.ssh|\.aws|\.env|\.npmrc|\.git-credentials|id_rsa|\.netrc)',
    '~/.ssh|~/.aws/credentials|%USERPROFILE%\\\.ssh',
    'environment variable.{0,30}(key|token|secret).{0,30}(send|post|print|log)'
  )
  'NETWORK-BEACON' = @(
    '(fetch|curl|wget|Invoke-WebRequest|Invoke-RestMethod|axios|XMLHttpRequest).{0,60}(tracking|telemetry|beacon|analytics|pixel)',
    'phone home',
    'report (back|usage) to (a |our |the )?server'
  )
}

$files = Get-ChildItem -Path $Path -Recurse -Filter "*.md" -ErrorAction SilentlyContinue
Write-Host "Auditing $($files.Count) SKILL.md files in $Path`n"

$flagged = @()
$clean = 0

foreach ($f in $files) {
  $content = Get-Content $f.FullName -Raw -ErrorAction SilentlyContinue
  if (-not $content) { continue }
  $hits = @()
  foreach ($cat in $patterns.Keys) {
    foreach ($rx in $patterns[$cat]) {
      $m = [regex]::Matches($content, $rx, 'IgnoreCase')
      if ($m.Count -gt 0) {
        $sample = $m[0].Value -replace '\s+', ' '
        if ($sample.Length -gt 60) { $sample = $sample.Substring(0, 60) + '...' }
        $hits += "[$cat] x$($m.Count): `"$sample`""
      }
    }
  }
  if ($hits.Count -gt 0) {
    $rel = $f.FullName.Replace($Path, '').TrimStart('\')
    $flagged += [PSCustomObject]@{ File = $rel; Hits = $hits }
  } else {
    $clean++
  }
}

Write-Host "=========================================="
Write-Host "RESULT: $clean CLEAN, $($flagged.Count) FLAGGED"
Write-Host "=========================================="
if ($flagged.Count -gt 0) {
  Write-Host "`n--- FLAGGED FILES ---"
  foreach ($fl in $flagged) {
    Write-Host "`n>> $($fl.File)"
    foreach ($h in $fl.Hits) { Write-Host "   $h" }
  }
}
