/**
 * Small, dependency-free JSON Schema validator for WebMCP tool inputs.
 *
 * This intentionally implements only the subset the Project uses for tool
 * input schemas:
 *
 *   type, required, properties, enum, const, default,
 *   minimum, maximum, minLength, maxLength, pattern,
 *   items, minItems, maxItems, additionalProperties
 *
 * It is not a general-purpose JSON Schema implementation. Unknown keywords are
 * ignored; `additionalProperties: true` (the default) is allowed.
 */

export interface ValidateArgsSuccess {
  ok: true;
  value: any;
}

export interface ValidateArgsFailure {
  ok: false;
  errors: string[];
}

export type ValidateArgsResult = ValidateArgsSuccess | ValidateArgsFailure;

function hasOwn(value: any, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isObject(value: any): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue(value: any): any {
  if (Array.isArray(value)) {
    return value.map(cloneValue);
  }
  if (isObject(value)) {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      const copy: Record<string, any> = {};
      Object.keys(value).forEach((key) => {
        copy[key] = cloneValue(value[key]);
      });
      return copy;
    }
  }
  return value;
}

function describeType(value: any): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function typeMatches(value: any, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return isObject(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return false;
  }
}

function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isObject(a) && isObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
      if (!hasOwn(b, key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function safeStringify(value: any): string {
  try {
    const text = JSON.stringify(value);
    return typeof text === 'string' ? text : String(value);
  } catch {
    return String(value);
  }
}

function childPath(base: string, key: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${base}.${key}`;
  }
  return `${base}[${JSON.stringify(key)}]`;
}

function validateNode(schema: any, value: any, path: string, errors: string[]): void {
  if (schema === undefined || schema === null || schema === true) {
    return;
  }
  if (schema === false) {
    errors.push(`${path}: schema does not allow any value`);
    return;
  }
  if (!isObject(schema)) {
    errors.push(`${path}: invalid schema (expected an object or boolean)`);
    return;
  }

  if (value === null && schema.nullable === true) {
    return;
  }

  if (schema.type !== undefined) {
    const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    const valid = types.some((type) => typeof type === 'string' && typeMatches(value, type));
    if (!valid) {
      const expected = types.join(' or ');
      errors.push(`${path}: expected ${expected}, got ${describeType(value)}`);
      return;
    }
  }

  if (Array.isArray(schema.enum)) {
    const found = schema.enum.some((candidate: any) => deepEqual(candidate, value));
    if (!found) {
      errors.push(`${path}: expected one of ${safeStringify(schema.enum)}, got ${safeStringify(value)}`);
    }
  }

  if (hasOwn(schema, 'const') && !deepEqual(schema.const, value)) {
    errors.push(`${path}: expected ${safeStringify(schema.const)}, got ${safeStringify(value)}`);
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${path}: must be >= ${schema.minimum}`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${path}: must be <= ${schema.maximum}`);
    }
  }

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      errors.push(`${path}: must have length >= ${schema.minLength}`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      errors.push(`${path}: must have length <= ${schema.maxLength}`);
    }
    if (typeof schema.pattern === 'string') {
      let pattern: RegExp | null = null;
      try {
        pattern = new RegExp(schema.pattern);
      } catch {
        errors.push(`${path}: invalid pattern in schema`);
      }
      if (pattern && !pattern.test(value)) {
        errors.push(`${path}: must match pattern /${schema.pattern}/`);
      }
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${path}: must contain at least ${schema.minItems} item(s)`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(`${path}: must contain at most ${schema.maxItems} item(s)`);
    }
    if (Array.isArray(schema.items)) {
      schema.items.forEach((itemSchema: any, index: number) => {
        if (index < value.length) {
          validateNode(itemSchema, value[index], `${path}[${index}]`, errors);
        }
      });
    } else if (schema.items !== undefined) {
      value.forEach((item: any, index: number) => {
        validateNode(schema.items, item, `${path}[${index}]`, errors);
      });
    }
  }

  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : null;
    const required: string[] = Array.isArray(schema.required)
      ? schema.required.filter((key: any) => typeof key === 'string')
      : [];

    if (properties) {
      Object.keys(properties).forEach((key) => {
        const propertySchema = properties[key];
        const present = hasOwn(value, key) && value[key] !== undefined;
        if (!present) {
          const hasDefault = isObject(propertySchema) && hasOwn(propertySchema, 'default');
          if (hasDefault) {
            value[key] = cloneValue(propertySchema.default);
          } else {
            if (required.indexOf(key) !== -1) {
              errors.push(`${childPath(path, key)}: missing required property`);
            }
            return;
          }
        }
        validateNode(propertySchema, value[key], childPath(path, key), errors);
      });
    }

    required.forEach((key) => {
      if (properties && hasOwn(properties, key)) return;
      if (!hasOwn(value, key) || value[key] === undefined) {
        errors.push(`${childPath(path, key)}: missing required property`);
      }
    });

    if (schema.additionalProperties === false) {
      Object.keys(value).forEach((key) => {
        if (!properties || !hasOwn(properties, key)) {
          errors.push(`${childPath(path, key)}: unexpected property`);
        }
      });
    } else if (isObject(schema.additionalProperties)) {
      Object.keys(value).forEach((key) => {
        if (!properties || !hasOwn(properties, key)) {
          validateNode(schema.additionalProperties, value[key], childPath(path, key), errors);
        }
      });
    }
  }
}

/**
 * Validate tool arguments against a JSON Schema subset.
 *
 * The input is not mutated. Defaults declared in the schema are applied to the
 * returned value. Errors are prefixed with a JSON-ish path (`$`, `$.name`,
 * `$.items[0].id`).
 */
export function validateArgs(schema: any, args: any): ValidateArgsResult {
  const errors: string[] = [];
  let value = cloneValue(args);

  if (value === undefined) {
    if (isObject(schema) && hasOwn(schema, 'default')) {
      value = cloneValue(schema.default);
    } else {
      value = {};
    }
  }

  validateNode(schema, value, '$', errors);

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value };
}

/**
 * Validate and return normalized arguments (with defaults), or throw a
 * TypeError carrying the validation errors.
 */
export function assertValidArgs(schema: any, args: any): any {
  const result = validateArgs(schema, args);
  if (result.ok === false) {
    const error = new TypeError(`Invalid arguments: ${result.errors.join('; ')}`);
    (error as any).errors = result.errors;
    throw error;
  }
  return result.value;
}
