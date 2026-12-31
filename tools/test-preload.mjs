// --import runs in both the test runner and its workers. Only workers own Chrome.
if (process.env.NODE_TEST_CONTEXT && process.env.FOLTIDE_BROWSER_POOL === '1') {
  const { closeSharedBrowser } = await import('./browser.mjs')
  const { after } = await import('node:test')
  // Runs even on failed tests. Playwright retains its own signal and exit handlers.
  after(closeSharedBrowser)
}
