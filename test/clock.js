// Time that goes by in the extension's worker without being waited for: its Date.now() runs `ms` ahead from now on, and its timers run as they do. For what the
// product waits out by the clock (nobody has come to a tab for 15 s, a session has been idle for minutes). Put it back with unskip() before the test ends.
export const skip = (sw, ms) => sw.evaluate(ms => { globalThis.realNow ??= Date.now; Date.now = () => globalThis.realNow() + ms; }, ms);
export const unskip = sw => sw.evaluate(() => { if (globalThis.realNow) Date.now = globalThis.realNow; });
