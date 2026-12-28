// Checks a value against the JSON Schema keywords our tool schemas use. Test helper, no dependency.
const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
export function schemaProblem(value, schema, path = '$') {
  const types = schema.type === undefined ? [] : [schema.type].flat();
  const actual = typeOf(value);
  if (types.length && !types.some(type => type === actual || (type === 'integer' && Number.isInteger(value)))) return `${path} is ${actual}, not ${types.join('/')}`;
  if (schema.enum && !schema.enum.includes(value)) return `${path} is not one of ${schema.enum}`;
  if (actual === 'object') {
    for (const key of schema.required || []) if (value[key] === undefined) return `${path}.${key} is missing`;
    for (const [key, item] of Object.entries(schema.properties || {})) {
      const problem = value[key] === undefined ? null : schemaProblem(value[key], item, `${path}.${key}`);
      if (problem) return problem;
    }
  }
  if (actual === 'array' && schema.items) for (const [index, item] of value.entries()) {
    const problem = schemaProblem(item, schema.items, `${path}[${index}]`);
    if (problem) return problem;
  }
  return null;
}
