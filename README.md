# SRP Remake

## Docs

- Race rules, one entry each: `docs/features.md`; how moves are computed: `docs/movement-spec.md`
- Multiplayer: `docs/multiplayer-spec.md` (see its Status section)
- Bots (levels, seeded personalities, benchmark): `docs/bot-system.md`, `docs/bot-lookahead-spec.md`
- Strategy readouts and game feel (stint, pit advice, toasts, sound): `docs/strategy-and-feel.md`
- Backend local stack: `docs/backend-local-stack.md`

## Development

1. Install deps: `npm install`
2. Run dev server: `npm run dev`
3. Run tests: `npm test`
4. Validate track: `npm run validate:track`
5. Coverage: `npm run test:coverage`
6. Backend stack (containers): `npm run backend:up`
