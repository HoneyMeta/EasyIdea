# Security policy

## Reporting a vulnerability

Please report security problems privately by email to **[dev@honeymeta.com](mailto:dev@honeymeta.com)**, not in public
issues, discussions or pull requests.

A useful report says:

- which EasyIdea version and operating system you used;
- what an attacker can do, and what they need first (a malicious file, a crafted link, a hostile MCP
  server or model response, local access ...);
- the steps to reproduce it, with a proof of concept if you have one.

We will confirm that we received your report, keep you informed while we investigate, and tell you
when a fix is released. Please give us a reasonable time to ship the fix before you publish details.
If you want to be credited in the release notes, tell us the name to use.

## Supported versions

Security fixes go into the latest release. EasyIdea updates itself, so please check that the problem
still occurs in the current version before reporting it.

## What is in scope

EasyIdea is a desktop app that runs AI models, tools and code on your computer on your behalf. Reports
about the following are especially welcome:

- a web page, document, model response or MCP server that runs code or reads files **without** the
  approval EasyIdea normally asks for;
- the local API server (which listens on 127.0.0.1 unless the user changes that) answering requests
  without the configured API key, or being reachable from other machines without the user's say;
- API keys, login tokens or project data leaking to a party the user did not configure;
- the updater installing something that does not come from the EasyIdea release feed;
- `easyidea://` links that make the app do more than open a page or finish a login.

Not vulnerabilities on their own:

- MCP servers, skills, terminals and tools doing what the user configured or approved them to do; they
  run with the user's permissions by design;
- problems in AI providers, MCP servers or other third-party services; please report those to their
  maintainers;
- attacks that already require control of the user's account or computer.

The EasyIdea account service (login, quota and usage) is not part of this repository, but you can
report problems with it the same way.
