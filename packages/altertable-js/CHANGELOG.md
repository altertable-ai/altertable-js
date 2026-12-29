# Changelog

## [1.7.0](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.6.0...altertable-js-v1.7.0) (2026-12-29)


### Features

* **core:** send a stable insert_id so retried events are not counted twice ([#263](https://github.com/altertable-ai/altertable-js/issues/263)) ([0e29d0f](https://github.com/altertable-ai/altertable-js/commit/0e29d0f17d7364eab7d6c10a3c9a5f877db55830))
* **react-native:** add typed funnels to useAltertable() ([29553fa](https://github.com/altertable-ai/altertable-js/commit/29553fa1ec851f0f9b716a6a014f745345dde951))


### Bug Fixes

* prevent lost events and simplify the SDK internals ([#260](https://github.com/altertable-ai/altertable-js/issues/260)) ([7d4b2bf](https://github.com/altertable-ai/altertable-js/commit/7d4b2bf1ef399a74f68c0f21bf19128874381999))
* print dev warnings in apps' development builds ([29553fa](https://github.com/altertable-ai/altertable-js/commit/29553fa1ec851f0f9b716a6a014f745345dde951))

## [1.6.0](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.5.0...altertable-js-v1.6.0) (2026-11-09)

### Miscellaneous Chores

- **altertable-js:** Synchronize altertable-sdk versions

## [1.5.0](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.4.0...altertable-js-v1.5.0) (2026-11-03)

### Features

- **analytics:** add restricted audience measurement ([71411b4](https://github.com/altertable-ai/altertable-js/commit/71411b443691ec531f4698702a7721f518042c64))

## [Unreleased]

### Chores

- Patch parse5, semver, glob, uuid, and the compatible Kysely branch in the repository development lockfile without changing direct dependency pins or published SDK dependencies.

### Tests

- Reconcile the pinned v0.14.0 analytics spec with existing audience and environment-deprecation behavior, using shared fixtures through the public client and real HTTP delivery.

### Features

- Add `mode: 'audience'` for audience measurement without browser persistence,
  identification calls, URL queries, or credentialed browser requests. Each event requests backend audience processing through `mode`.
  The SDK does not persist or transmit client identity fields. Consent
  requirements remain separate from the selected collection mode.

## [1.4.0](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.3.1...altertable-js-v1.4.0) (2026-10-19)

### Features

- Select the environment from the API key. The `environment` option is deprecated and ignored for routing. ([#215](https://github.com/altertable-ai/altertable-js/pull/215))
- Migrate saved identity, consent, and unsent events to API-key-scoped storage.

## [1.3.1](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.3.0...altertable-js-v1.3.1) (2026-10-19)

### Bug Fixes

- **core:** avoid browser integrations in React Native runtimes ([#208](https://github.com/altertable-ai/altertable-js/issues/208)) ([c3a9e71](https://github.com/altertable-ai/altertable-js/commit/c3a9e71ff1edf573f90cbb9b6ea4b2dfa6397771))
- **storage:** preserve source data after rejected migration writes ([#210](https://github.com/altertable-ai/altertable-js/issues/210)) ([44999e5](https://github.com/altertable-ai/altertable-js/commit/44999e59a21e76bc76a6130546d26208d5f40d6b))

## [1.3.0](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.2.0...altertable-js-v1.3.0) (2026-09-23)

### Features

- **js:** forward PostHog events through Altertable ([29ba658](https://github.com/altertable-ai/altertable-js/commit/29ba658af90ecc57aff1c320c29dd22c2a21ca52))

## [1.2.0](https://github.com/altertable-ai/altertable-js/compare/altertable-js-v1.1.0...altertable-js-v1.2.0) (2026-07-15)

### Features

- **core:** add transformEvent for track payload customization ([b3985f0](https://github.com/altertable-ai/altertable-js/commit/b3985f05488bbb88c5543f4e1e4c88dab9d76bc5))

## [1.1.0] - 2026-06-30

- Batch events before sending, with HTTP retries and unload flush so events are not lost when the tab closes ([#125](https://github.com/altertable-ai/altertable-js/pull/125))
- Offline support: persist queued events to storage and replay when connectivity returns ([#137](https://github.com/altertable-ai/altertable-js/pull/137))

## [1.0.7] - 2026-01-12

- `identify()` logs warnings instead of throwing when called with invalid arguments ([#115](https://github.com/altertable-ai/altertable-js/pull/115))

## [1.0.6] - 2026-01-08

- Release packaging only for this package (version bump).

## [1.0.5] - 2026-01-08

- Queue commands (`track`, `page`, `identify`, etc.) if they run before `init()` finishes, then flush after initialization ([#112](https://github.com/altertable-ai/altertable-js/pull/112))

## [1.0.4] - 2025-12-31

- Rename the anonymous identity field from `visitorId` to `anonymousId` in public types and payloads ([#110](https://github.com/altertable-ai/altertable-js/pull/110))

## [1.0.3] - 2025-12-16

- Release packaging only for this package (version bump).

## [1.0.2] - 2025-12-16

- `identify()` is idempotent when called again with the same user ID ([#99](https://github.com/altertable-ai/altertable-js/pull/99), [#100](https://github.com/altertable-ai/altertable-js/pull/100))
- Invariant messages from the SDK are shown in production builds, not only in development ([#101](https://github.com/altertable-ai/altertable-js/pull/101))

## [1.0.1] - 2025-12-09

- Fix `isIdentified` being wrong immediately after `init()` ([#94](https://github.com/altertable-ai/altertable-js/pull/94))
- Treat “identified” as derived state from stored identity instead of a separate persisted flag ([#95](https://github.com/altertable-ai/altertable-js/pull/95))

## [1.0.0] - 2025-12-01

- **Breaking:** Rework identity flow and add `alias()` to link a new user ID to the current identity ([#89](https://github.com/altertable-ai/altertable-js/pull/89))
- Grant tracking consent by default (`consentGranted: true`) ([#86](https://github.com/altertable-ai/altertable-js/pull/86))
- Handle the API error when the configured environment does not exist ([#84](https://github.com/altertable-ai/altertable-js/pull/84))
- Add JSDoc to public APIs ([#87](https://github.com/altertable-ai/altertable-js/pull/87))

## [0.5.7] - 2025-08-18

- Release packaging only for this package (version bump).

## [0.5.6] - 2025-07-29

- Attach the current page URL to `track()` payloads when it is not passed explicitly ([#79](https://github.com/altertable-ai/altertable-js/pull/79))

## [0.5.5] - 2025-07-15

- Centralize HTTP sending in a `Requester` abstraction ([#73](https://github.com/altertable-ai/altertable-js/pull/73))
- Log identify-related lifecycle details when debug logging is enabled ([#74](https://github.com/altertable-ai/altertable-js/pull/74))
- Improve default configuration shape and internal context naming ([#69](https://github.com/altertable-ai/altertable-js/pull/69), [#70](https://github.com/altertable-ai/altertable-js/pull/70))

## [0.5.4] - 2025-07-11

- Add a package `exports` map for clearer ESM/CJS resolution ([#67](https://github.com/altertable-ai/altertable-js/pull/67))

## [0.5.3] - 2025-07-07

- Fix implicit auto-capture when recording page views ([#65](https://github.com/altertable-ai/altertable-js/pull/65))

## [0.5.2] - 2025-07-04

- Surface invariant failures (for example missing API key) even when `init()` has not been called yet ([#62](https://github.com/altertable-ai/altertable-js/pull/62))

## [0.5.1] - 2025-07-04

- Align event naming with the Object Action framework ([#59](https://github.com/altertable-ai/altertable-js/pull/59))
- Generate storage keys per environment so data does not collide across environments ([#58](https://github.com/altertable-ai/altertable-js/pull/58))

## [0.5.0] - 2025-07-03

- Add user identification and session handling (anonymous ID, session ID, persistence) ([#49](https://github.com/altertable-ai/altertable-js/pull/49))
- Add tracking consent controls ([#54](https://github.com/altertable-ai/altertable-js/pull/54))
- Support migrating persisted data when storage keys change ([#52](https://github.com/altertable-ai/altertable-js/pull/52))
- Add `configure()` for runtime settings ([#42](https://github.com/altertable-ai/altertable-js/pull/42))
- Add debug logging helpers ([#41](https://github.com/altertable-ai/altertable-js/pull/41))
- Add a persistence layer for client state ([#45](https://github.com/altertable-ai/altertable-js/pull/45))
- Allow `identify()` with an empty traits object ([#55](https://github.com/altertable-ai/altertable-js/pull/55))
- Include a timestamp on event payloads ([#46](https://github.com/altertable-ai/altertable-js/pull/46))
- Set viewport to `null` in context when it cannot be read ([#48](https://github.com/altertable-ai/altertable-js/pull/48))
- Make event `properties` optional; add logger, dev-only code paths, and shared constants ([#33](https://github.com/altertable-ai/altertable-js/pull/33)–[#44](https://github.com/altertable-ai/altertable-js/pull/44))

## [0.4.0] - 2025-06-27

- Update the core client and entry points to match the standardized React integration shipped as `@altertable/altertable-react` ([#30](https://github.com/altertable-ai/altertable-js/pull/30))

## [0.3.0] - 2025-06-26

- Initial published package layout under the current package name ([#26](https://github.com/altertable-ai/altertable-js/pull/26), [#28](https://github.com/altertable-ai/altertable-js/pull/28))

[1.1.0]: https://github.com/altertable-ai/altertable-js/compare/v1.0.7...v1.1.0
[1.0.7]: https://github.com/altertable-ai/altertable-js/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/altertable-ai/altertable-js/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/altertable-ai/altertable-js/compare/v1.0.3...v1.0.5
[1.0.4]: https://github.com/altertable-ai/altertable-js/commit/dbe32b9
[1.0.3]: https://github.com/altertable-ai/altertable-js/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/altertable-ai/altertable-js/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/altertable-ai/altertable-js/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/altertable-ai/altertable-js/compare/v0.5.7...v1.0.0
[0.5.7]: https://github.com/altertable-ai/altertable-js/compare/v0.5.6...v0.5.7
[0.5.6]: https://github.com/altertable-ai/altertable-js/compare/v0.5.5...v0.5.6
[0.5.5]: https://github.com/altertable-ai/altertable-js/compare/v0.5.4...v0.5.5
[0.5.4]: https://github.com/altertable-ai/altertable-js/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/altertable-ai/altertable-js/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/altertable-ai/altertable-js/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/altertable-ai/altertable-js/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/altertable-ai/altertable-js/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/altertable-ai/altertable-js/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/altertable-ai/altertable-js/commits/v0.3.0
