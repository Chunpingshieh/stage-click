// Drives headless Chrome over the DevTools protocol: open tabs, run JS in them.
export async function connect(port) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(list.webSocketDebuggerUrl);
  await new Promise((ok) => (ws.onopen = ok));
  let id = 0;
  const waiting = new Map();
  const events = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    else if (m.method) events.push(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    const i = ++id;
    waiting.set(i, (m) => (m.error ? fail(new Error(JSON.stringify(m.error))) : ok(m.result)));
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  // own: a separate browser profile (its own localStorage), like another phone
  async function tab(url, own = false) {
    const ctx = own ? await send("Target.createBrowserContext", { disposeOnDetach: true }) : {};
    const { targetId } = await send("Target.createTarget", { url: "about:blank", ...ctx });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Runtime.enable", {}, sessionId);
    await send("Page.enable", {}, sessionId);
    const t = {
      sessionId,
      logs: [],
      async eval(expr) {
        const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      async go(u) { await send("Page.navigate", { url: u }, sessionId); await new Promise((r) => setTimeout(r, 1500)); },
    };
    if (url) await t.go(url);
    return t;
  }
  return { send, tab, events, close: () => ws.close() };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
