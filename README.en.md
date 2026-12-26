# dsh-bnnqqbot

An all-in-one QQ bot plugin for DeepSeek Harness (DSH), based on the official `@tencent-connect/dsh-qqbot`.
`dsh-bnnqqbot` adds a module system, a persona/life-simulation stack, group memory and relationship data, mini-games, a web control panel, multi-platform adapters, MCP integration, a cost dashboard and a lightweight plugin market — while preserving the official transport/session/gateway/media/prompt/commands infrastructure.

## Quick start

```bash
# Install in a DSH web profile
pnpm add --offline --ignore-scripts file:<path>/dsh-bnnqqbot-<version>.tgz
```

Restart DSH, open Settings → **Bnn 机器人** (Bnn Bot console), run the 5-step setup wizard:
1. Connect a platform (QQ Official QR/credentials or OneBot11 WebSocket; Telegram, Satori, Discord and Matrix adapters also ship)
2. Toggle common features
3. Pick a persona (role card)
4. Ensure missing data directories (one click)
5. Done

## Highlights

- **DSH-native**: agent presets, model routing, sessions, tools, attachments, settings page, and the bundled `qqbot` preset.
- **Persona & life simulation**: role cards, code-gated rules, schedule/life stream, six-axis mood, proactive heartbeat, Bilibili roam, group memory, people profiles, relationships, slang, birthdays, diary, chronicle, memoir.
- **Multi-platform**: QQ Official, OneBot11 (full v11, 54 APIs), Telegram, Satori, Discord (Gateway WS + REST) and Matrix (client v3 sync) with per-platform sessions, owners and data isolation.
- **Extensions**: MCP server contribution via the host `mcpManager`, a lightweight local plugin market (index JSON + sha256-verified zip install/uninstall), module scaffolding.
- **Knowledge**: Markdown notes with BM25 + lightweight vector hybrid search; imports txt/md/csv/json/html/docx/xlsx/pdf.
- **Media**: direct image reading by vision-capable models, /识屏 OCR, TTS, image generation (OpenAI-compatible, off by default), voice transcription via the host `speechToText` service (WAV).
- **Ops**: cost/token ledger dashboard, backup list/restore, health/diagnostics, 70 tools, 80 config keys, 22 panel subtabs, 234 self-check assertions.

## Docs

Chinese documentation and full guides live in [docs/README.md](./docs/README.md):
- [开发指南](./docs/开发指南.md) · [模块开发模板](./docs/模块开发模板.md) · [配置矩阵](./docs/配置矩阵.md) · [能力调研报告](./docs/调研-能力对照-20261226.md)
- [CHANGELOG](./CHANGELOG.md) · [SECURITY](./SECURITY.md) · [隐私与数据](./docs/隐私与数据.md) · [发布核对](./docs/发布核对.md)

## License

MIT. Upstream `@tencent-connect/dsh-qqbot` copyright and license are retained; see [THIRD_PARTY.md](./THIRD_PARTY.md).
