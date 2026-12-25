# Review guide

Weather app: Nuxt 4, Vue 3 and TypeScript, with Nitro routes in `server/` that call free, keyless APIs (Open-Meteo and Environment Canada GeoMet). Merging to `main` deploys to production. CI runs typecheck and build only; there are no automated tests, so read behaviour changes carefully.

## Severity

Report **medium and above**.

- **High**: security, privacy or a broken deploy. For example: a secret or a user's precise location logged or exposed; unvalidated input reaching an upstream URL; a weakened origin check or Content-Security-Policy; a change that stops the build, install or server start; a new required environment variable that the deploy doesn't supply.
- **Medium**: wrong behaviour a user would see in realistic use. For example: the wrong hours for a selected day or a city in another timezone; one city's weather under another's name; a missing or wrong weather alert; the whole page failing because an optional source is down; cached data read in an old shape; extra upstream requests that would hit rate limits.

No nits. Put any style, lint, comment or doc-wording problems together in one short lower-priority note at the end, or leave them out.

## Reporting bar

- Name the input or sequence of events that triggers the issue and the wrong behaviour that results. State the impact and suggest a concrete fix.
- If it depends on something you could not verify, say what you assumed.
- Skip naming preferences, speculative refactors, and code the change doesn't touch or affect.
- Finding nothing is an acceptable result.

## Repo rules

Security and upstream APIs:

- Query parameters are untrusted. Validate or encode them before they go into an upstream URL.
- API routes call `enforceOrigin`. It limits casual cross-site use and is not authentication.
- Upstream responses can be missing fields, empty or slow. Air quality and alerts are optional; their failure must not fail the weather request.
- Flag anything that multiplies upstream requests: added retries, lost caching, finer cache keys.
- Never log request bodies, headers, user info or precise locations.
- The CSP is off in development, so a new external resource or browser-side API call can work locally and fail in production.

Data correctness:

- Open-Meteo returns local timestamps without a timezone. Check conversions using the UTC offset, day boundaries and the "Now" hour.
- The 24 hourly entries from the current hour are `hourly`; the rest are `forecast`.
- A change to the shape or meaning of `WeatherData` must bump `CACHE_VERSION`.
- Server and client share the types in `types/weather.ts`.
- Units are metric.

Client and conventions:

- Code that touches `localStorage` or `window` must only run on the client. Clean up timers and event listeners.
- Don't bind the scroll-driven tint in the `WeatherApp` template; it re-renders the whole component.
- Use pnpm. No API keys. Question new dependencies that a small helper could replace.

## Documentation

A behaviour change updates the affected docs (`README.md`, `infra/README.md`, this file) in the same PR, and the local `CLAUDE.md` too. Also check code comments, `.env.template` and `infra/env.example`. New environment variables, routes, scripts, scheduled work or manual `infra/` steps must be documented.

## Past incidents

Each line is something that broke and was fixed, and what to check so it doesn't return.

- Choosing a day showed the wrong hours for cities in other timezones: match days on the city's local date, never the browser's.
- An air-quality outage took down the forecast, and missing readings were copied or shown as "Good": optional data stays optional, and absent values stay `null`.
- A slow or hung upstream held up the page: fetch sources in parallel, each with a total time budget.
- Retries in both browser and server multiplied calls during rate limiting: don't retry 429s or stack retry layers.
- A late response could appear under a different city's name: guard async results against a newer selection.
- Scrolling the hourly list re-rendered the whole page: keep per-frame updates out of the template.
- Coordinates reached upstream URLs unvalidated: parse and range-check them first.
- A restart during deploy raced the old process for its port: check process stop and start ordering.
- An unpinned CI tool version fell back to an old release without the needed command: pin versions in workflows.
- An edit to `pnpm-workspace.yaml` removed a key and left its list entries orphaned: check the YAML structure after pruning entries.
- Upstream error messages carried the request URL, so coordinates reached the logs: log the status and error name, never `err.message`, for upstream calls.
- A failed alerts lookup was cached and shown as "no alerts": keep "unknown" distinct from "none".
- A slow, older city search replaced newer suggestions, and Enter could pick a result for earlier text: tie results to the request and the text that produced them.
- City search had no time limit and retried rate-limit responses: every upstream call needs a time budget and must not retry 429s.
- A network failure told users to check an API key the app doesn't use: keep user-facing errors accurate.
