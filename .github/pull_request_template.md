## What and why

<!-- What does this change do, and why? Link the ADRs it implements or touches. -->

## ADRs

- [ ] I updated every ADR whose sentences this change makes untrue (or none apply)
- [ ] Deviations from the product brief are stated in the ADR Decision text and its Changelog
- [ ] Any new dependency has a line in ADR-0017

## Tests

- [ ] `npm run typecheck && npm test` pass locally
- [ ] Integration tests added or updated where SSH, SFTP, tmux or the database are involved (`npm run test:integration`)
- [ ] E2E tests added or updated for user-visible changes (`npm run test:e2e`)

## Security notes

- [ ] No secrets, file contents or terminal data are logged or stored
- [ ] No shell string is built by concatenation (`shQuote` / `exec(argv)` only)
- [ ] Every new path input goes through `resolvePath`
- [ ] No third-party origin is added
- [ ] New state-changing routes have CSRF checks; dangerous ones need sudo mode; security-relevant actions are audited

<!-- Describe any security impact or residual risk here. -->
