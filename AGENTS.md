# Agent instructions

## UI implementation and verification

- For UI change requests, implement the requested change first and hand off concise manual verification guidance.
- Do not run Playwright, browser automation, screenshots, or lengthy interactive verification unless the user explicitly requests it.
- Prefer lightweight static checks only when they are necessary for the change.
- If browser verification would materially reduce uncertainty, ask the user to verify the behavior or request permission before running it.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
