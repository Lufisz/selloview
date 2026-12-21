# Contributing to Selloview

Thanks for helping. Selloview is deliberately small, so the bar is "would a new developer understand
this in one read?" more than "is this clever?".

## Before you start

- For anything bigger than a small fix, open an issue first and describe the problem you want to
  solve. A short discussion saves a rejected pull request.
- Read [AGENTS.md](AGENTS.md) for coding conventions and [SECURITY.md](SECURITY.md) for the trust
  boundaries. Both apply to human and AI-assisted contributions alike.
- [docs/architecture.md](docs/architecture.md) shows how the code fits together and where a change
  belongs; [docs/README.md](docs/README.md) indexes the rest.

## Set up

Requires Node.js 22.16 or later.

```sh
npm ci --ignore-scripts
npm start          # sample dashboard on http://127.0.0.1:4317
npm run check      # syntax and formatting
npm test           # all tests
```

To run the full app locally (`npm run start:server`), follow [docs/self-hosting.md](docs/self-hosting.md) with
`SELLOVIEW_ORIGIN=http://127.0.0.1:4330` and a database path outside the project.

## What a good pull request looks like

- One change, explained in a sentence or two: what was wrong, what you changed, how you checked it.
- Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/):
  `fix(tv): fit the pairing screen on any TV`, `docs: explain the setup`, `chore(deps): update Prettier`.
  Use `feat`, `fix`, `docs`, `refactor`, `test` or `chore`, and an optional scope such as `tv`, `owner`,
  `demo` or `shopify`.
- Every pull request into `main` needs the CI checks to pass and an approval from a code owner
  ([.github/CODEOWNERS](.github/CODEOWNERS)). Pushing new commits dismisses earlier approvals.
- Plain code: descriptive names, ordinary loops and branches, readable multi-line templates.
  Reuse the existing helpers in `public/shared/ui.js`, `public/shared/board.js`, the CSS tokens at the top of
  `public/shared/styles.css` and the board styles in `public/shared/board.css` instead of adding
  near-copies.
- No new dependency, framework or build step unless the issue agreed on it.
- Tests with **synthetic data only**. Never paste real store data, screenshots of a real store or
  credentials into code, tests or issues.
- `npm run format`, `npm run check` and `npm test` pass, and the checklist "Before calling a change
  done" in [AGENTS.md](AGENTS.md) holds. CI runs the same checks on the lowest supported Node.js and
  the current LTS, plus the browser QA in `tests/qa/` on the sample board.
- For visual changes, a before and after screenshot at desktop and phone width, using the sample
  dashboard.

## Rules that are not up for debate

- Shopify access stays read-only and server-side. No token fields in the browser, no
  client-controlled queries, no new scopes without an issue explaining why.
- Every route authorizes on the server. Hiding a button is not authorization.
- Escape all external text before rendering it. Validate numbers before drawing charts.
- Unavailable is not zero, stale is not live. Never fill gaps with invented figures.
- The TV receives display data only: no owner details, store domain or admin links.

## Licence of contributions

Selloview is licensed under AGPL-3.0. By opening a pull request you agree that your contribution is
licensed under the same terms.

## Reporting bugs

Include what you did, what you expected and what happened, your Node.js version and browser or TV
model. Remove store names, order numbers and amounts from logs and screenshots first.
