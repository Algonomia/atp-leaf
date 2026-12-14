import {defineConfig} from "vitest/config";

// The parity gate (test/golden): separate from `npm test`, which stays fast.
// `npm run test:golden:coverage` shows which engine code no golden input reaches.
export default defineConfig({
    test: {
        include: ["test/golden/**/*.golden.ts"],
        testTimeout: 600_000,
        coverage: {
            provider: "v8",
            include: ["src/**/*.ts"],
            exclude: ["src/**/*.spec.ts"],
            reporter: ["text-summary", "html"],
            reportsDirectory: "coverage/golden",
        },
    },
});
