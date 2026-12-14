import {defineConfig} from "vitest/config";

export default defineConfig({
    test: {
        include: ["src/**/*.spec.ts", "test/**/*.spec.ts"],
        // The optimization specs start worker threads and run real searches.
        testTimeout: 120_000,
    },
});
