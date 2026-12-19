import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/**/*.spec.ts'],
        // A fixture may run tsc twice, each with a 15s timeout.
        testTimeout: 35_000,
        coverage: {
            provider: 'v8',
            // Public exports load built JS. V8 maps it back to src via tsc source maps.
            include: ['dist/**/*.js'],
            reporter: [['text', { skipFull: false }], 'html', 'json-summary']
        }
    }
});
