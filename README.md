<p align="center">
  <img src="assets/logo/oneoff-logo.svg" alt="" width="120" height="120">
</p>

<h1 align="center">OneOff</h1>

<p align="center">
  <strong>Run an HTTP call, a shell script or a Docker container once, at a set time, without setting up Redis, a queue or a workflow engine. One Go binary with a web UI and SQLite.</strong>
</p>

<p align="center">
  <a href="https://github.com/meysam81/oneoff/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/meysam81/oneoff/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white&style=flat-square"></a>
  <a href="https://github.com/meysam81/oneoff/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/meysam81/oneoff?label=release&logo=github&style=flat-square"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/meysam81/oneoff?style=flat-square"></a>
  <a href="https://developer.mend.io/github/meysam81/oneoff"><img alt="Renovate" src="https://img.shields.io/badge/renovate-enabled-1f8b4c?logo=renovatebot&logoColor=white&style=flat-square"></a>
  <br>
  <a href="go.mod"><img alt="Go version" src="https://img.shields.io/github/go-mod/go-version/meysam81/oneoff?logo=go&logoColor=white&style=flat-square"></a>
  <a href="#verify-the-download"><img alt="Binaries signed with cosign" src="https://img.shields.io/badge/signed-cosign-5b3cc4?logo=sigstore&logoColor=white&style=flat-square"></a>
  <a href="https://tryoneoff.com/"><img alt="Website" src="https://img.shields.io/badge/site-tryoneoff.com-6366F1?style=flat-square"></a>
</p>

Some jobs happen exactly once: send a webhook when a trial ends, run a script in the maintenance
window, call an API at 03:00 on Friday. `cron` is awkward for that, because you have to remember
to remove the entry, and a task queue or a workflow engine is a lot to run for one call. OneOff is
a small server with a web UI. You give it a job and a time, it runs the job once and keeps the
output.

This is what an HTTP job leaves behind after the quick start below (shortened: the real record
has more fields, and the output also lists the response headers):

```json
{
  "status": "completed",
  "output": "Status: 200 200 OK\n\nHeaders:\n...\n\nBody:\nOK",
  "exit_code": 0,
  "duration_ms": 25
}
```

## Quick start

Download the latest Linux (amd64) release, plus the database migrations from the same tag, and
start it:

```sh
mkdir oneoff && cd oneoff
tag=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/meysam81/oneoff/releases/latest | sed 's|.*/||')
curl -fsSL https://github.com/meysam81/oneoff/releases/latest/download/oneoff_linux_amd64.tar.gz | tar xz oneoff
curl -fsSL "https://github.com/meysam81/oneoff/archive/refs/tags/$tag.tar.gz" | tar xz --strip-components=1 "oneoff-${tag#v}/migrations"
./oneoff
```

Open <http://localhost:8080>. The `migrations/` directory has to be in the directory you start
OneOff from: the binary reads it from disk and does not embed it. Without it the server still
starts, but every API call fails with `no such table: jobs`.

Schedule a job from the UI, or with the API. This one calls OneOff's own health endpoint right now:

```sh
curl -X POST http://localhost:8080/api/jobs \
  -H 'Content-Type: application/json' \
  -d '{"name":"ping","type":"http","immediate":true,
       "config":"{\"url\":\"http://localhost:8080/health\",\"method\":\"GET\"}"}'

curl http://localhost:8080/api/executions
```

Other builds are on the [releases page](https://github.com/meysam81/oneoff/releases/latest), named
`oneoff_<os>_<arch>.tar.gz`: `linux` with `amd64`, `arm64`, `armv6` or `armv7`, `darwin` with
`amd64` or `arm64`, and `oneoff_windows_amd64.zip`. The binary is static (built without cgo). There
is no container image.

## Jobs

A job has a `name`, a `type`, a `config` (a JSON document, passed as a string) and a time:
`scheduled_at` as an RFC 3339 timestamp, or `"immediate": true`. The type decides what `config`
holds:

| Type     | What it does                                    | `config` fields                                                           |
| -------- | ----------------------------------------------- | ------------------------------------------------------------------------- |
| `http`   | Sends one request, records the status and body. | `url`, `method` (default `GET`), `headers`, `body`, `timeout` (seconds)   |
| `shell`  | Runs a script with `/bin/sh`.                   | `script`, `is_path`, `args`, `env`, `workdir`, `timeout`                  |
| `docker` | Runs `docker run` through the host's CLI.       | `image`, `command`, `env`, `volumes`, `workdir`, `auto_remove`, `timeout` |

Docker jobs need the `docker` command, and access to its daemon, on the machine that runs OneOff.

A job can also carry:

- `priority`, 1 to 10 (default 5). When several jobs are due at once, the higher priority starts
  first.
- `project_id` and `tag_ids`, to group and filter jobs.
- `timezone`, stored with the job. `scheduled_at` is what decides when it runs.

OneOff can send webhooks on job events (`job.created`, `job.started`, `job.completed`,
`job.failed`, `job.cancelled`) and serves Prometheus metrics at `/metrics`.

## Configuration

Everything is an environment variable; there is no config file.

| Variable             | Default       | Meaning                                                          |
| -------------------- | ------------- | ---------------------------------------------------------------- |
| `PORT`               | `8080`        | Port to listen on.                                               |
| `HOST`               | `localhost`   | Address to bind. Set `0.0.0.0` to reach it from other machines.  |
| `DB_PATH`            | `./oneoff.db` | SQLite database file.                                            |
| `WORKERS_COUNT`      | `0`           | Jobs that run at once. `0` means half the CPU cores, at least 1. |
| `LOG_LEVEL`          | `info`        | `debug`, `info`, `warn` or `error`.                              |
| `LOG_RETENTION_DAYS` | `90`          | How long execution logs are kept.                                |
| `AUTH_ENABLED`       | `false`       | Require an API key on `/api/*` (see the warning below).          |
| `METRICS_ENABLED`    | `true`        | Serve Prometheus metrics at `/metrics`.                          |
| `ENVIRONMENT`        | `production`  | A label in the startup log line. Nothing else reads it.          |

`./oneoff migrate` applies the migrations without starting the server (`--direction down` rolls
them back). It reads `./migrations` too.

## API

The UI uses the same JSON API. Responses wrap the payload in `{"data": ...}`; errors are
`{"error": "..."}`.

| Method                   | Path                                      | What it does                      |
| ------------------------ | ----------------------------------------- | --------------------------------- |
| `GET`, `POST`            | `/api/jobs`                               | List jobs, create one.            |
| `GET`, `PATCH`, `DELETE` | `/api/jobs/{id}`                          | Read, update, delete a job.       |
| `POST`                   | `/api/jobs/{id}/execute`                  | Run a job now.                    |
| `POST`                   | `/api/jobs/{id}/clone`                    | Copy a job.                       |
| `POST`                   | `/api/jobs/{id}/cancel`                   | Cancel a scheduled or running job |
| `GET`                    | `/api/executions`, `/api/executions/{id}` | Past runs: output, exit code.     |
| `GET`, `POST`            | `/api/projects`, `/api/tags`              | List, create.                     |
| `GET`, `PATCH`, `DELETE` | `/api/projects/{id}`, `/api/tags/{id}`    | Read, update, delete.             |
| `GET`                    | `/api/system/status`                      | Counters and queue depth.         |
| `GET`                    | `/api/workers/status`                     | Worker pool state.                |
| `GET`                    | `/api/job-types`                          | `http`, `shell`, `docker`.        |
| `GET`                    | `/health`, `/metrics`                     | Liveness (`OK`), Prometheus.      |

There are matching routes for `/api/webhooks` (plus `/test`, `/deliveries` and
`/api/webhook-events`), `/api/chains` (plus `/execute`), `/api/api-keys` (plus `/revoke` and
`/rotate`) and `/api/system/config`. The router is in `internal/server/server.go`.

A chain is an ordered list of jobs. Executing it sets every job in it to run now; it does not wait
for one job to finish before the next one starts.

## Before you expose it

- OneOff listens on `localhost` by default. With `AUTH_ENABLED=false` the API has no login, so
  anyone who can reach the port can create a shell job and run it as the user that started
  OneOff. Keep it on localhost, or behind a reverse proxy that authenticates.
- `AUTH_ENABLED=true` makes `/api/*` require `Authorization: Bearer <key>` (`GET` needs the `read`
  scope, other methods `write`). The endpoint that creates keys is behind the same check and
  nothing creates a first key, so in the current release this setting locks you out of the API.
  The UI sends no key either.
- The server answers every origin (`Access-Control-Allow-Origin: *`).

## Verify the download

Each release has a keyless [cosign](https://docs.sigstore.dev/cosign/system_config/installation/)
signature over `checksums.txt`, which lists the hash of every archive and SPDX SBOM. The signature
is `checksums.txt.sigstore.json`. Verify the list, then the download:

```sh
cosign verify-blob --bundle checksums.txt.sigstore.json \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp 'https://github.com/meysam81/oneoff/\.github/workflows/ci\.yml@.*' \
  checksums.txt
sha256sum --ignore-missing -c checksums.txt
```

Releases up to v1.1.1 have a `.sig` and a `.pem` per binary instead.

## When to use it, and when not to

OneOff fits when you have a handful of calls, scripts or containers to fire at a known moment and
want to see afterwards whether they worked. It is not a queue: jobs are rows in one SQLite file on
one machine. It has no recurring schedules and no dependency ordering between jobs, and a failed
job is not rescheduled (an HTTP job does retry its request up to 3 times, 2 seconds apart, within
the same run). For recurring work, use `cron` or a systemd timer; for retries and dependencies,
use a task queue (Celery, for example) or a workflow engine (Airflow, for example).

## Contributing and security

Bug reports and fixes are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) covers building from source
and how the code is laid out. Please report vulnerabilities privately, as
[SECURITY.md](SECURITY.md) describes. The project site is [tryoneoff.com](https://tryoneoff.com/).

## License

[Apache-2.0](LICENSE).

---

If OneOff saved you from setting up a queue for one webhook, a
[star](https://github.com/meysam81/oneoff) helps other people find it. If you want to back the
work, you can [sponsor it](https://github.com/sponsors/meysam81).
