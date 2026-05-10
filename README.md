# Codex Chrome Plugin Windows Fix Enhanced

This is an enhanced Windows repair package for the Codex Chrome plugin.

Its purpose is simple:

**make `@chrome` work reliably again on Windows.**

## Problems This Package Targets

Use this package when you see problems such as:

- the Chrome extension is installed and enabled
- Native Messaging Host looks valid
- `@chrome` appears inconsistently or only partially works
- the standard `browser-client.mjs` hangs or times out on Windows
- new threads fail to enter the real Chrome control path and immediately drift into local fallbacks

## What This Enhanced Version Does

Compared with a basic community fix, this package adds:

- a local fallback client:
  `scripts/browser-client-net-direct.mjs`
- a Windows named-pipe path for Chrome control
- less reliance on the unstable standard bridge layer
- stronger behavior for tab reuse and tab switching
- better resilience when sessions change
- automatic retries for common transient errors such as:
  - `Debugger is not attached`
  - `Detached while handling command`

## Scope

This repository is focused on:

- restoring stable `@chrome` behavior on Windows
- fixing Chrome plugin hangs and connection failures
- reducing new-thread routing failures
- improving session stability after restart or tab reuse

This repository is **not** positioned as a scraping or anti-bot toolkit.

## Main Files

- `scripts/apply-fix.ps1`
- `scripts/verify.ps1`
- `scripts/browser-client-net-direct.mjs`

## Install

Run:

```text
scripts\apply-fix.cmd
```

Then restart Codex / Codex++.

After restart, run:

```text
scripts\verify.cmd
```

## Verification

In a fresh thread, test:

```text
@chrome list the currently open tabs
```

```text
@chrome open a new tab, visit https://www.baidu.com/ , and tell me the page title
```

```text
@chrome switch to an already open Chrome tab and tell me the current page URL
```

If these work consistently, the repair is basically in place.

## Notes

- This repository does not redistribute proprietary OpenAI / Codex plugin binaries
- It only patches plugin files already installed on the user's own machine
- This is an enhanced community workaround for Windows, not an official OpenAI patch
- Future Codex updates may overwrite local plugin cache files; if that happens, rerun the fix

## Chinese Documentation

Chinese version:

[README.zh-CN.md](README.zh-CN.md)
