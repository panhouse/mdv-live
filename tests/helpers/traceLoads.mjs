// Used with `node --import ./tests/helpers/traceLoads.mjs`: appends every
// module URL the process loads to the file named by MDV_TRACE_FILE.
import { register } from 'node:module';

const hooks = `
import { appendFileSync } from 'node:fs';
let file;
export function initialize(data) { file = data.file; }
export async function resolve(specifier, context, next) {
  const r = await next(specifier, context);
  appendFileSync(file, r.url + '\\n');
  return r;
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`, {
  data: { file: process.env.MDV_TRACE_FILE },
});
