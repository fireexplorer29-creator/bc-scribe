# Roadmap

Ideas that are planned or worth doing, not yet built. Nothing here is promised; the order isn't a schedule.

## Other AI platforms (ChatGPT/Codex, Gemini, Grok...)
Everything except the wake is already platform-neutral (see [RUNTIMES.md](RUNTIMES.md)). What's missing is a supported way for the Worker to start a run on something other than a Claude scheduled task.

- **Trigger type setting.** Per trigger (main, light, backup): `claude` (today's request) or other request formats, e.g. a `repository_dispatch`-style body with an `event_type`, or a plain generic webhook. The urgent run and the backup switching then work with any platform: a run that never calls `get_work` still trips `RUN_START_MINUTES`.
- **A runner for agent CLIs** (Codex CLI, Gemini CLI, Claude Code CLI): checks out the instance repo (files plus a real shell for `grep` and `tools/roadmatch.py`), configures the scribe connector, runs the CLI with the standard prompt, and must allow two runs at once for urgent runs. Options, cheapest first:
  - **A small relay on a machine the owner already has** (home PC, Raspberry Pi, small VPS): listens for the Worker's webhook and starts the CLI. No per-run platform cost; the owner keeps the machine on.
  - **A GitHub Actions self-hosted runner** on such a machine: free to run, with Actions handling queueing and logs.
  - **GitHub-hosted Actions**: easiest, but free minutes are limited for private repositories, and a busy instance runs hundreds of times a day, so most owners would pay. Not the default.
- **Grok and other providers without an agent CLI:** a small agent script on the provider's API with an MCP client library. More to build and maintain.
- **Secrets:** each platform gets its own connector secret (like `MCP_SECRET_BACKUP`) so it can be shut off on its own; API keys stay in the runner's secrets, never in the repo.
- **Rule quality:** the rules are tuned against Claude. A new model starts with every category on `dry` for a day before anything auto-posts; collect what goes wrong and fix the rules where they are ambiguous rather than model-specific.
- **Testing:** needs someone with each platform's account to run it for real; the Worker side can be tested with the fake trigger the tests use.
