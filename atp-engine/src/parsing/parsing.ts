// Reads a typed value from an input object, converting it when it can.

/** A TypeScript enum object (with numeric values, which have a reverse mapping). */
type TEnumObject = Record<string, string | number>;
type TParsedType = 'string' | 'number' | 'boolean' | 'any' | DateConstructor | TEnumObject;
type TParsed<K extends TParsedType> =
    K extends 'string' ? string
        : K extends 'number' ? number
            : K extends 'boolean' ? boolean
                : K extends DateConstructor ? Date
                    : K extends TEnumObject ? K[keyof K]
                        : unknown;

function wrongType(key: string, type: TParsedType, cause: unknown): Error {
    return new Error(`Wrong type for key "${key}", should be: ${String(type)}`, {cause});
}

function isNumericEnum(type: TEnumObject): boolean {
    const values = Object.values(type);
    return values.slice(values.length / 2).every(value => typeof value === 'number');
}

function convert(key: string, jsonObject: Record<string, unknown>, type: TParsedType, isArray: boolean): unknown {
    let value = jsonObject[key];
    if (value === undefined) {
        return undefined;
    }
    if (value === null) {
        return null;
    }
    if (isArray) {
        const values: unknown[] = Array.isArray(value) ? value : [value];
        return values.map(item => convert('key', {key: item}, type, false));
    }
    if (Array.isArray(value)) {
        if (value.length > 1) {
            throw new Error(`Wrong type for key "${key}", is an array but should not be.`);
        }
        value = value[0];
    }
    if (typeof type !== 'function') {
        if (typeof value !== type) {
            try {
                if (type === 'number') {
                    const converted = Number(value);
                    if (isNaN(converted)) {
                        throw new Error('not a number');
                    }
                    return converted;
                }
                if (type === 'boolean') {
                    return Boolean(JSON.parse(typeof value === 'string' ? value.toLowerCase() : value as string));
                }
                if (typeof type === 'object' && isNumericEnum(type)) {
                    const converted = Number(value);
                    if (isNaN(converted)) {
                        throw new Error('not a number');
                    }
                    return converted;
                }
                if (type === 'string') {
                    return String(value);
                }
            } catch (e) {
                throw wrongType(key, type, e);
            }
        }
    } else if (!(value instanceof type)) {
        try {
            if (type === Date) {
                let dateValue = value;
                if (!isNaN(Number(dateValue))) {
                    dateValue = Number(dateValue);
                }
                const date = new Date(dateValue as string | number);
                if (isNaN(date.getTime())) {
                    throw new Error('not a date');
                }
                return date;
            }
        } catch (e) {
            throw wrongType(key, type, e);
        }
    }
    return value;
}

/** The value of `key` converted to `type`; undefined when the key is absent, null when the value is null. */
export function getValueFromKeyIfTypeCompatible<K extends TParsedType>(key: string, jsonObject: Record<string, unknown>,
                                                                      type: K, isArray = false): TParsed<K> | undefined | null {
    return convert(key, jsonObject, type, isArray) as TParsed<K> | undefined | null;
}

/** Like getValueFromKeyIfTypeCompatible, but a missing key is an error (unless a default value is given). */
export function getValueFromKeyIfTypeCompatibleMandatory<K extends TParsedType>(key: string, jsonObject: Record<string, unknown>,
                                                                               type: K, isArray = false,
                                                                               defaultValue?: TParsed<K>): TParsed<K> {
    if (jsonObject === null || jsonObject === undefined) {
        // The message the former jsonObject.hasOwnProperty(key) call gave.
        throw new TypeError(`Cannot read properties of ${String(jsonObject)} (reading 'hasOwnProperty')`);
    }
    if (!Object.hasOwn(jsonObject, key)) {
        if (defaultValue !== undefined) {
            return defaultValue;
        }
        throw new Error(`Missing key "${key}" in input`);
    }
    return convert(key, jsonObject, type, isArray) as TParsed<K>;
}
