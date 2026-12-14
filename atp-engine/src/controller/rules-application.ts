import type {IRules} from '../interfaces/rules.interface.ts';

function filterObject(obj: IRules): IRules {
    const ret: IRules = {};
    Object.keys(obj)
        .filter(key => obj[key] !== undefined)
        .forEach(key => {
            ret[key] = obj[key];
        });
    return ret;
}

/** Merges, in order, the rules in scope and valid at `date` (later rules override earlier ones). */
export function rulesApplication(rules: IRules[], date?: Date | null): IRules | undefined {
    const applicableRules = rules.filter(rule => {
        if (rule.atp_in_scope === false) {
            return false;
        } else if (date) {
            if (rule.atp_date_inf && date < rule.atp_date_inf) {
                return false;
            } else if (rule.atp_date_sup && date > rule.atp_date_sup) {
                return false;
            }
        }
        return true;
    });
    return applicableRules.length > 0 ? applicableRules.reduce((a, b) => Object.assign({}, filterObject(a), b)) : undefined;
}
