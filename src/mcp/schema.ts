/** Builders for tool input schemas, and the check that applies them. */
export type Schema = Record<string, any>;

export const string = (description: string, maxLength?: number): Schema => ({ type: 'string', description, ...(maxLength ? { maxLength } : {}) });
export const number = (description: string, minimum?: number, maximum?: number): Schema => ({ type: 'number', description, ...(minimum === undefined ? {} : { minimum }), ...(maximum === undefined ? {} : { maximum }) });
export const integer = (description: string, minimum: number, maximum: number, fallback?: number): Schema => ({ type: 'integer', description, minimum, maximum, ...(fallback === undefined ? {} : { default: fallback }) });
export const flag = (description: string): Schema => ({ type: 'boolean', description });
export const list = (items: unknown, description: string, maxItems?: number): Schema => ({ type: 'array', items, description, ...(maxItems ? { maxItems } : {}) });
export const oneOf = (values: readonly string[], description: string): Schema => ({ type: 'string', enum: values, description });
export const object = (properties: Record<string, Schema>, required: string[] = [], description?: string): Schema =>
  ({ type: 'object', ...(description ? { description } : {}), properties, ...(required.length ? { required } : {}), additionalProperties: false });
export const dateText = (description: string): Schema => ({ type: 'string', description: `${description} (YYYY-MM-DD)`, format: 'date' });

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/** Returns the first problem, or null. Covers only the keywords the builders above produce. */
export function problemWith(value: unknown, schema: Schema, path = ''): string | null {
  const name = path || 'arguments';
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${name} must be an object`;
      const input = value as Record<string, unknown>;
      for (const key of schema.required || []) if (input[key] === undefined) return `${path ? `${path}.` : ''}${key} is required`;
      for (const [key, item] of Object.entries(input)) {
        if (item === undefined) continue;
        const at = `${path ? `${path}.` : ''}${key}`;
        if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) return `${at} is not a known field. Use: ${Object.keys(schema.properties).join(', ')}`;
        const problem = problemWith(item, schema.properties[key], at);
        if (problem) return problem;
      }
      return null;
    }
    case 'array': {
      if (!Array.isArray(value)) return `${name} must be a list`;
      if (schema.maxItems && value.length > schema.maxItems) return `${name} can have at most ${schema.maxItems} items`;
      for (const [index, item] of value.entries()) {
        const problem = problemWith(item, schema.items, `${name}[${index}]`);
        if (problem) return problem;
      }
      return null;
    }
    case 'string':
      if (typeof value !== 'string' || !value.trim()) return `${name} must be text`;
      if (schema.maxLength && value.length > schema.maxLength) return `${name} is longer than ${schema.maxLength} characters`;
      if (schema.enum && !schema.enum.includes(value)) return `${name} must be one of: ${schema.enum.join(', ')}`;
      if (schema.format === 'date' && !isDate(value)) return `${name} must be a real date as YYYY-MM-DD`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${name} must be true or false`;
    default: {
      if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))) return `${name} must be ${schema.type === 'integer' ? 'a whole number' : 'a number'}`;
      const { minimum = -Infinity, maximum = Infinity } = schema;
      return value < minimum || value > maximum ? `${name} must be from ${minimum} to ${maximum}` : null;
    }
  }
}
