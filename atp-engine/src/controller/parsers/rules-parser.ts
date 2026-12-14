import type {IRules} from '../../interfaces/rules.interface.ts';
import {rulesInterfaceSchema} from '../../interfaces/rules.interface.zod.ts';

/** Validates and converts each rule; unknown keys (segmentations, ids...) are kept. */
export function rulesParser(jsonData: Record<string, unknown>[]): IRules[] {
    return jsonData.map(entry => rulesInterfaceSchema.loose().parse(entry));
}
