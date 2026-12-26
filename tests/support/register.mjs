// Points the backend's Firebase imports at the in-memory fakes.
import { register } from "node:module";

const fake = new URL("./fake-firebase.mjs", import.meta.url).href;
const hooks = `export async function resolve(specifier, context, next) {
  if (/^firebase-(admin|functions)\\//.test(specifier)) return { url: ${JSON.stringify(fake)}, shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
