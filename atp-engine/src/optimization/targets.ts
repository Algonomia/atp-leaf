const QUARTILE_KEYS = ['atp_benchmark_first_quartil', 'atp_benchmark_third_quartil'] as const;
export const TARGET_KEYS = ['atp_benchmark_target_below', 'atp_benchmark_target_in', 'atp_benchmark_target_above'] as const;

/** Whether the rule's targets are optimized: it has both quartiles. */
export function isOptimizedRule(rule: Record<string, unknown>): boolean {
    return QUARTILE_KEYS.every(key => Object.hasOwn(rule, key));
}

/**
 * Copies of the rules where each rule with both quartiles, in order, gets the next three parameters as its
 * below, in and above targets. Rules without quartiles keep theirs. The input is unchanged.
 */
export function updateRulesWithParameters<T extends Record<string, unknown>>(parameters: number[], rules: T[]): T[] {
    const optimizedCount = rules.filter(isOptimizedRule).length;
    if (parameters.length !== TARGET_KEYS.length * optimizedCount) {
        throw new RangeError(`${parameters.length} targets for ${optimizedCount} rules with quartiles `
            + `(${TARGET_KEYS.length} targets each)`);
    }
    let paramIndex = 0;
    return rules.map(rule => {
        if (!isOptimizedRule(rule)) {
            return rule;
        }
        const updated: Record<string, unknown> = {...rule};
        for (const key of TARGET_KEYS) {
            updated[key] = parameters[paramIndex++];
        }
        return updated as T;
    });
}
