// Mutation testing: the oracle of the test migration to MSW (see docs/MUTATION_TESTING.md)
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
	packageManager: 'pnpm',
	testRunner: 'vitest',
	// With pnpm the default '@stryker-mutator/*' lookup starts from core's folder in the store and misses the runner
	plugins: ['@stryker-mutator/vitest-runner'],
	vitest: { configFile: 'vitest.config.ts' },
	// The Vitest runner records which tests cover each mutant and runs only those
	coverageAnalysis: 'perTest',
	// Production code only. Every exclusion is listed: nothing else under src/ is skipped.
	mutate: [
		'src/**/*.{ts,tsx}',
		// Tests, and everything inside __tests__/ (helpers.ts, mocks.ts, setupTests.ts)
		'!src/**/__tests__/**',
		'!src/**/*.{test,spec}.{ts,tsx}',
		// Mocks and setups outside __tests__/ (today only src/setupTests.ts)
		'!src/**/mocks.ts',
		'!src/**/setupTests.ts',
		// MSW handlers and server of the test migration (none yet). Listed in qa/test-guard.mjs: what a migration PR may add
		// must not be mutated, or it would move the oracle. qa/test-guard.test.mjs checks that both lists agree.
		'!src/mocks/**',
		// Type declarations (src/test-globals.d.ts, src/vite-env.d.ts)
		'!src/**/*.d.ts',
		// Hand-run smoke script with a fake repository, imported by nothing
		'!src/features/pokemon-list/domain/smokeTest.ts'
	],
	// A mutant times out after (net time of its tests × timeoutFactor) + timeoutMS (+ Stryker's overhead). Timeouts count as
	// detected (a mutant can make a hook loop on renders, for example), so they must not depend on how loaded the machine is.
	// Measured on the M1: the net time of the same 240 tests went from 8.1 s to 19.4 s between two runs (2.4×), and a run
	// with a busy machine turned 90 mutants into timeouts. The defaults (1.5 and 5000) leave no room for that; a real infinite
	// loop pays the margin once, so a wide one is cheap.
	timeoutFactor: 3,
	timeoutMS: 15000,
	reporters: ['clear-text', 'progress', 'html', 'json'],
	// Ignored by git, like coverage/
	htmlReporter: { fileName: 'reports/mutation/mutation.html' },
	jsonReporter: { fileName: 'reports/mutation/mutation.json' },
	tempDirName: '.stryker-tmp'
}
