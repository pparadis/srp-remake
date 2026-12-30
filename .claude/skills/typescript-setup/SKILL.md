---
name: typescript-setup
description: TypeScript setup guide: type checking and the tsconfig files, type-aware lint, the two TypeScript versions, Prettier, must() and typed imports. Read before changing tsconfig*.json, eslint.config.js, a TypeScript or lint dependency, adding a root .ts file, or fixing a type-check error.
---

# TypeScript setup

- The reference is the [Google TypeScript style guide](https://google.github.io/styleguide/tsguide.html); a local clone
  is at `/home/pascal/code/styleguide/tsguide.html` (`git pull --ff-only` before reading). It is enforced by
  typescript-eslint with a curated rule set in `eslint.config.js` (not a preset): `npm run lint` must stay at 0 errors,
  and a new rule goes in only once its violations are 0.
- Every `.ts` file is type checked (#318): `npm run build` covers `src` and `tools/diagrams`, `npm run backend:build`
  covers `backend/src`, and `npm run typecheck` (in CI) covers the rest with Node types: `tools/` and the root configs
  (`tools/tsconfig.json`), `e2e/` (`e2e/tsconfig.json`) and `backend/test/` (its own `tsconfig.json`). Game code gets
  no Node types, so `process` in `src` stays a build error. A new root `.ts` file is matched by `*.config.ts` or added to
  `tools/tsconfig.json`.
- Type-aware rules run on `src/**`, `backend/**`, `tools/**` and `e2e/**`, not on the root configs (no `tsconfig.json`
  above them includes them).
- Two TypeScripts in the root package (#306): the build runs 7.1 (the alias `@typescript/native`, called by path
  because both packages ship a `tsc`); `typescript` stays 6.0 because typescript-eslint needs it next to its opt-in
  7.1 backend (`EXPERIMENTAL_backend: 'tsgo'` in `eslint.config.js`). Dependabot skips the alias: bump 7.1 by hand.
  VS Code uses its own TypeScript or the workspace's 6.0: for 7's diagnostics, install the "TypeScript 7" extension.
- Single quotes (#74) and the rest of the layout are Prettier's (`.prettierrc.json`): lint-staged runs it on every
  staged file and CI runs `npm run format:check`. The one-off reformat commit is in `.git-blame-ignore-revs`
  (`git config blame.ignoreRevsFile .git-blame-ignore-revs`).
- `must(value, 'what')` (`src/game/must.ts`) is for a lookup that cannot miss: DOM parts, `map.get(id)` of an id just
  read, `array[i]` under `noUncheckedIndexedAccess`. Keep `what` a constant in a hot loop (the route search runs for
  every bot decision). A JSON import is typed by `parseTrack` (`src/validation/track_schema.ts`), a Phaser internal by a
  type guard (`isFrameLimit`), not `as unknown as`.
