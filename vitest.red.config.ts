import { defineConfig } from 'vitest/config';

// Born-red tests (failing first, on purpose). Their files end in .red.ts, which
// the default config's include globs do not match, so no CI job runs them.
// Run by hand: npm run test:red. The build turns them green by renaming each
// *.red.ts to *.test.ts in the same PR as the code (a pure rename).
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/security/born-red/**/*.red.ts'],
  },
});
