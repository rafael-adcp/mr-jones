# Mr Jones

<img src="images/logo.jpg" alt="" valign="middle"/>
 
<hr/>

Mr Jones is a local, security-first intake and approval gate in front of [Kraken](https://github.com/rafael-adcp/kraken). It polls approved sources, creates reviewable inbox cards, and lets a GitHub Actions gate create a Kraken task only after a human releases the card.

Mr Jones decides what the Kraken hunts.
Rejected requests go to Mr Jones' Locker.

## Phase 0

This repository implements the MVP path for one Jira ticket:

1. Once per cycle, a local service lists the inbox's cards, open and closed, to learn which source keys are already carded. It then searches Jira over a wide window (72 hours by default) through a source-specific read-only client, and skips every ticket that already has a card.
2. It fetches each new issue, converts it to plain text and removes hidden content.
3. It invokes the installed `pi` CLI with only sanitized text, validates its JSON result, and creates a draft inbox issue whose `Project` is the one its source names. If triage fails, it still creates an `untriaged` card; before releasing it, write its Goal and Acceptance.
4. An approver adds `release`; GitHub Actions validates the editable Goal and Acceptance, builds a clean task from those fields, and creates it in the coordination repository. The raw source is never copied to Kraken.

Datadog, Slack, signatures, last-editor checking, health monitoring, setup automation, deployment units, retries and evals are deliberately deferred. Each phase adds its own modules; there are no stubs.

# 
<img src="images/how_it_works.png" alt="" valign="middle"/>

<img src="images/connections.png" alt="What Mr Jones connects to: Jira today, Datadog, Slack and worker feedback planned" valign="middle"/>

## Security model

- The local intake service has only Jira credentials, an **inbox-only** GitHub token, and the owner's already-authenticated local CLI profile. It never has a token that can create Kraken tasks.
- The Kraken write token exists only as a GitHub Actions secret for the release workflow. Do not put it in `.env`, an interactive shell, a worker environment, or a local credential helper.
- Every Jira request goes through an allowlisted client. Requests outside the listed method/path pairs fail before `fetch` performs network I/O.
- The model runs through a fixed prompt-only CLI adapter, never a shell string. It receives `--no-tools`. The child process has a temporary working directory, strips every `MRJONES_*` variable, and produces schema-validated, allowlist-filtered data.
- Both intake and release remove or reject hidden HTML, tags, invisible characters, bidi controls, Unicode tags, images, and link reference definitions. Release rebuilds the task from safe fields rather than copying card or source markdown.
- A released card cannot invent routing: the gate asks the coordination repository whether it defines the card's `project:<name>` label, and refuses otherwise. A project Kraken cannot answer for stops the release loudly instead of looking like a rejected card.
- `MRJONES_ENABLED` must be exactly `true` locally. The gate independently requires the inbox variable `MRJONES_ENABLED` to be `true`.

The `.env` file is intentionally ignored. On POSIX systems, set its mode to `600` and keep it owned by the account that runs the service; run workers under an account that cannot read it where practical.

## Set up your own Mr Jones

Mr Jones is public, but your work isn't. You need three repositories:

| Repository | Visibility | Holds |
| --- | --- | --- |
| `mr-jones` (this one) | Public | The tool. Nothing of yours goes here. |
| Your inbox, with any name you like | **Private** | Your cards, which quote your Jira tickets, and the gate's secrets |
| Your Kraken coordination repository | **Private** | Your Kraken tasks |

Keep the last two apart: the local service can write to the inbox, and must not be able to create Kraken tasks. The commands below work in bash, zsh and PowerShell.

### On your machine

**1. Use the project's Node.js version and install the dependencies.**

```sh
git clone https://github.com/rafael-adcp/mr-jones
cd mr-jones
nvm install $(cat .nvmrc)
nvm use $(cat .nvmrc)
npm install
```

**2. Create your configuration**, then replace its placeholders. Add one source per query, each with the Kraken `project` its cards go to: five Jira queries for five applications are five sources. Every ticket a source's JQL returns becomes a card, so keep each query narrow. A ticket two queries return is carded once, by the first source listed.

```sh
cp mr-jones.example.yml mr-jones.yml
```

**3. Create your secrets file**, then fill in only the local intake credentials. The service doesn't start without it. Set `MRJONES_ENABLED=true` when ready, and keep `MRJONES_DRY_RUN=true` to try the pipeline without writes.

```sh
cp .env.example .env
```

**4. Install and sign in to `pi`.** See [Local triage CLI](#local-triage-cli).

### Your private inbox

**5. Create the inbox** next to your `mr-jones` folder, with the [GitHub CLI](https://cli.github.com), and stay in its folder for the next steps. Replace `YOUR-INBOX` with any name: `mr-jones-inbox`, `inbox-aggregator`, `shadow-coworker`... Use the same name for `inbox_repo` in `mr-jones.yml`.

```sh
cd ..
gh repo create YOUR-INBOX --private --clone
cp -r mr-jones/inbox/.github YOUR-INBOX/
cd YOUR-INBOX
```

**6. Choose the Mr Jones version.** Print the commit of a [published version](https://github.com/rafael-adcp/mr-jones/tags) and put it in place of `COMMIT_SHA` in `.github/workflows/mr-jones.yml`.

```sh
gh api repos/rafael-adcp/mr-jones/commits/v0.1.0 --jq .sha
```

**7. Create the labels.**

```sh
gh label create "mr-jones:draft" --force --color FBCA04 --description "Waiting for the owner's review"
gh label create "mr-jones:released" --force --color 0E8A16 --description "Sent to Kraken"
gh label create "release" --force --color 1D76DB --description "Approve this card and send it to Kraken"
gh label create "locker" --force --color B60205 --description "Reject this card"
gh label create "untriaged" --force --color D93F0B --description "Triage failed: write Goal and Acceptance"
gh label create "source:jira" --force --color C5DEF5
gh label create "kind:bug" --force --color D4C5F9
gh label create "kind:support" --force --color D4C5F9
gh label create "kind:feature" --force --color D4C5F9
gh label create "kind:investigation" --force --color D4C5F9
gh label create "kind:improvement" --force --color D4C5F9
```

**8. Configure the gate.** Replace the values first; lists are separated by commas. The last command asks for the token that can create Kraken tasks, which must exist only as this secret.

```sh
gh variable set MRJONES_COORDINATION_REPO --body "OWNER/kraken-tasks"
gh variable set MRJONES_APPROVERS --body "OWNER"
gh variable set MRJONES_ENABLED --body "true"
gh secret set MRJONES_COORDINATION_TOKEN
```

To also require membership of a team, set the variable `MRJONES_APPROVER_TEAM` to `ORG/TEAM_SLUG` and the secret `MRJONES_APPROVER_TEAM_TOKEN` to a token with only Organization Members: read.

**The inbox keeps no list of projects.** Each source in `mr-jones.yml` names the project its cards go to, and a card is released only if its `Project` is already a `project:<name>` label in the coordination repository — the very label that routes the task to a worker. Triage never picks one. To send a card elsewhere, edit its `Project` before adding `release`; the gate checks that one the same way. Adding a project means creating that label in the coordination repository and pointing a source at it.

```sh
gh -R OWNER/kraken-tasks label create "project:example-project" --color 5319E7 --description "Scopes a task to example-project"
```

Tier and effort label a task without routing it, and no Kraken worker reads them, so the gate only checks that each is one lowercase word. Choose the levels themselves in `mr-jones.yml`, where triage reads them.

**9. Push the inbox.** Add `release` to a draft only after reviewing its Goal and Acceptance in GitHub.

```sh
git add .github
git commit -m "Add the Mr Jones gate"
git push -u origin HEAD
```

### Updates

The inbox runs one exact commit of Mr Jones, so nothing pushed here changes it. When a new version is published, Dependabot opens a pull request in your inbox; merge it to update, or revert it to go back. Update the local service with `git pull`.

To publish a version of Mr Jones, run the **Release** workflow from the Actions tab, choose the bump, and merge the pull request it opens. The tag and the GitHub release are created on merge.

The gate explicitly checks the label event's sender against the configured approvers. It removes `release` and comments if that person is not allowed. Phase 1 adds card signatures and a last-editor check.

For an optional team restriction, the gate calls GitHub's documented `GET /orgs/{org}/teams/{team_slug}/memberships/{username}` endpoint and accepts only an `active` membership. [GitHub's team-membership documentation](https://docs.github.com/en/rest/teams/members) describes its required Organization Members: read permission.

## Local triage CLI

Triage runs [`pi`](https://github.com/earendil-works/pi), signed in on your machine. `llm.args` accepts only `--provider`, `--model` and `--thinking`; the service refuses to start with any other flag. For example:

```yaml
llm:
  runner: pi
  args: [--thinking, high]
```

Mr Jones adds `--print --no-session --no-prompt-templates --no-tools`, runs `pi` in a temporary directory, and removes all `MRJONES_*` variables first. No LLM endpoint or API key belongs in `.env`. Another CLI can be added only if its tools can be fully disabled.

## Jira integration

Mr Jones uses Jira Cloud REST API v3's enhanced search endpoint:

- [`GET /rest/api/3/search/jql`](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/) for the configured JQL and window;
- [`GET /rest/api/3/issue/{issueIdOrKey}`](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/) for issue details.

The old `GET` and `POST /rest/api/3/search` endpoints are deprecated by Atlassian and must not be added to the allowlist. The enhanced endpoint is eventually consistent, which is why every cycle searches the whole window again and relies on source-key deduplication. If a future implementation genuinely needs POST because a JQL query is too large for a URL, it must allowlist only `POST /rest/api/3/search/jql`, document the exception, and add a pre-I/O rejection test for every other write-like request.

Prefer Jira credentials scoped to the narrowest read capability the site permits. The allowlisted client is defense in depth, not a replacement for token scoping.

## Run and test

```sh
npm test
npm run once
npm start
```

`npm run once` polls every source once. `npm start` repeats that every `polling.interval_minutes`, the same for every source. Each poll looks back `polling.window_hours`: a ticket already carded costs nothing, so the window is also how long the machine may be off or asleep without losing a ticket. With `MRJONES_DRY_RUN=true`, every write is recorded in structured logs rather than sent to GitHub.

The tests are end to end: they run the real service and gate against a fake Jira, GitHub and triage CLI, so they keep passing when the code behind them is refactored. `npm test` fails below 100% line, branch or function coverage. No credentials, installed CLI, or internet access are required.

## Run in Docker

Optional. A container keeps Mr Jones and `pi` away from the rest of your machine: your home folder, SSH keys, `gh` login and other repositories. You need Docker with Compose, plus `.env` and `mr-jones.yml` from the setup above; Node.js and `pi` come in the image.

Sign in to `pi` once, with your provider's name in place of `PROVIDER`. The sign-in stays in a Docker volume, apart from your own `~/.pi`.

```sh
docker compose build
docker compose run --rm mr-jones pi auth login PROVIDER --no-browser
docker compose run --rm mr-jones node src/service.js --once
docker compose up -d
```

Follow it with `docker compose logs -f`. After editing `.env` or `mr-jones.yml`, run `docker compose restart`.

The container runs without root, capabilities or a writable filesystem, except for `/tmp` and the `pi` volume. It does not protect the credentials it uses: `pi` shares the container with `.env`, which also stays readable on your machine, and outbound network access is open.

## Configuration and credentials

`schema/config.schema.json` accepts only the settings the local service reads today, and refuses to start on any other key. Each phase adds its own settings when it ships. The gate's settings, such as approvers and the coordination repository, are the inbox's variables and secrets, not `mr-jones.yml`. `schema/triage.schema.json` is the data contract for model output.

Use these least-privilege boundaries:

| Credential | Where it belongs | Minimum purpose |
| --- | --- | --- |
| Jira token | Local `.env` | Read Jira search and issue details |
| Inbox GitHub token | Local `.env` | Read/create/comment/close issues in the inbox repository only |
| Pi authentication | CLI keychain/profile outside `.env` | Tool-free local triage invocation |
| Kraken GitHub token | GitHub Actions secret only | Create the released task in the coordination repository |
| Card signing key | Local `.env` and Actions secret in Phase 1 | Sign and verify card provenance |

## Blind spots

- Sanitizing text cannot decide whether a request is safe, correct, authorized, or valuable work; the human approval gate remains required.
- Unicode normalization and control-character stripping do not eliminate all confusable text or social-engineering techniques.
- Rule and risk checks are deterministic heuristics, not an authorization system or malware scanner.
- A trusted user can deliberately edit visible Goal and Acceptance content. The release validator limits syntax hazards, while the approver is responsible for semantic review.
- Source APIs, inbox permissions, CLI installation/profile, GitHub Actions configuration, and the host account remain part of the security boundary. A compromised owner account, CLI binary, or runner can defeat this repository's controls.

## Development roadmap

The protocol and wire formats are intentionally stable from Phase 0. Later phases add their functionality without changing the ordered pipeline: `fetch → sanitize → triage → risk → card`.

- Phase 1: signature verification, last-editor gate, manual draft workflow.
- Phase 2: Jira update comments, locking, init/doctor, and service-manager examples.
- Phase 3: health state, heartbeat, notifications, and a dead-man switch.
- Phase 4: triage retries and evals.
- Phase 5: Datadog and Slack pollers.
- Phase 6: configurable deterministic risk rules and source rendering neutralization.
- Phase 7: actors and crew.
