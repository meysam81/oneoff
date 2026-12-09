# Contributing

Thanks for looking. OneOff is a small project with one maintainer, so a little coordination saves
both of us time.

- **Bugs:** open an issue with what you did, what you expected and what happened. A fix is welcome
  as a pull request.
- **Features:** open an issue first. Not every idea fits, and it is better to find out before you
  write the code.

## Build and run

You need Go (the version in [go.mod](go.mod)), [Bun](https://bun.sh) and, to build with the same
flags as a release, nothing else: releases are built with `CGO_ENABLED=0`. A plain `go build` uses
cgo and needs a C compiler.

```sh
bun install
bun run build                 # the Vue UI, into internal/server/dist (embedded in the binary)
go build -o oneoff .
./oneoff                      # on :8080; run it from the repo root, it reads ./migrations
```

The UI is embedded with `go:embed`, so `internal/server/dist` has to exist before `go build`: run
the UI build first.

For development, run the two halves separately:

```sh
air                           # rebuilds and restarts the Go server on change (.air.toml)
bun start                     # Vite dev server on :3000, proxying to the API
```

`just setup`, `just dev`, `just dev-frontend`, `just build` and `just test` wrap these (see the
[Justfile](Justfile)). The [Makefile](Makefile) does the same with `npm`; the project uses Bun, so
prefer the Justfile.

## Layout

```text
main.go             CLI: serve (the default) and migrate
internal/config/    environment variables
internal/domain/    models, job config structs, errors
internal/handler/   HTTP handlers
internal/server/    router, middleware, embedded UI
internal/service/   business logic
internal/repository/  SQLite access and migrations runner
internal/jobs/      the http, shell and docker executors
internal/worker/    worker pool that picks due jobs
internal/metrics/   Prometheus collector
migrations/         SQL migrations, read from disk at start-up
src/                Vue 3 UI (Naive UI, Pinia)
landing-page/       the project site (Astro), deployed to GitHub Pages
```

The handler, service and repository layers are separate packages; a new endpoint usually touches
all three and the route table in `internal/server/server.go`. A new job type is an executor in
`internal/jobs/` registered in `registry.go`.

## Pull requests

- Keep a pull request to one change.
- Run `go vet ./...` and `golangci-lint run` before you push; CI runs `golangci-lint`, then
  `go test -race ./...` and a build. There are no Go tests yet, so a test that comes with your
  change is welcome.
- The repo has [pre-commit](https://pre-commit.com) hooks (`.pre-commit-config.yaml`: gofmt,
  golangci-lint, prettier, actionlint and others). `pre-commit run --all-files` runs them.
- Write commit messages as [Conventional Commits](https://www.conventionalcommits.org)
  (`fix: ...`, `feat: ...`): a commit-msg hook checks them, and releases and the changelog are
  generated from them.

## License

By contributing you agree that your contribution is licensed under the
[Apache License 2.0](LICENSE), the license of this project.
