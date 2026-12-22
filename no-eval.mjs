// Emscripten'in bağlayıcı kodu, iki işlevi metinden `new Function` ile üretir; bunun için sayfada 'unsafe-eval' izni gerekirdi.
// Derlemede bu ikisi aynı işi yapan sıradan işlevlerle değiştirilir. Paket güncellenip kod değişirse derleme hata verir.
import { readFileSync } from 'node:fs';

function createJsInvoker(argTypes, isMethod, returns) {
  const stack = usesDestructorStack(argTypes), n = argTypes.length - 2, first = isMethod ? 1 : 2;
  return function (humanName, throwError, invoker, fn, runDestructors, fromRetWire, toThisWire, ...rest) {
    const toWire = rest.slice(0, n), dtors = rest.slice(n);
    return function (...args) {
      const destructors = stack ? [] : null, wired = isMethod ? [toThisWire(destructors, this)] : [];
      for (let i = 0; i < n; i++) wired.push((0, toWire[i])(destructors, args[i]));
      const rv = invoker(fn, ...wired);
      if (stack) runDestructors(destructors);
      else for (let i = first, k = 0; i < argTypes.length; i++) if (argTypes[i].destructorFunction !== null) (0, dtors[k++])(wired[i - first]);
      if (returns) return fromRetWire(rv);
    };
  };
}

// __emval_create_invoker içindeki değişkenleri kullanır (kind, argFromPtr, retType, toReturnWire, GenericWireTypeSize)
const METHOD_CALLER = `var invokerFunction = function (handle, methodName, destructorsRef, args) {
  var target = kind === 3 ? null : Emval.toValue(handle), v = argFromPtr.map((read, i) => read(args + i * GenericWireTypeSize)), r;
  if (kind === 0) r = target(...v);
  else if (kind === 1) r = target[getStringOrSymbol(methodName)](...v);
  else if (kind === 2) r = new target(...v);
  else r = v.at(-1);
  if (!retType.isVoid) return emval_returnValue(toReturnWire, destructorsRef, r);
};`;

export function removeEval(js) {
  const swap = (from, to, code) => {
    const a = js.indexOf(from), b = js.indexOf(to, a);
    if (a < 0 || b < 0 || js.indexOf(from, a + 1) >= 0) throw new Error(`libredwg-web değişmiş, no-eval.mjs güncellenmeli: ${from}`);
    js = js.slice(0, a) + code + js.slice(b);
  };
  swap('function createJsInvoker(', 'function craftInvokerFunction(', createJsInvoker.toString());
  swap('var captures={toValue:Emval.toValue};', 'var functionName=`methodCaller<(', METHOD_CALLER);
  if (/\bFunction\(|\beval\(/.test(js)) throw new Error('libredwg-web metinden kod üretiyor; no-eval.mjs güncellenmeli.');
  return js;
}

export const noEval = {
  name: 'no-eval',
  setup(b) { b.onLoad({ filter: /[\\/]wasm[\\/]libredwg-web\.js$/ }, ({ path }) => ({ contents: removeEval(readFileSync(path, 'utf8')), loader: 'js' })); },
};
