import { chromium, type FullConfig } from '@playwright/test'

const WARMUP_TIMEOUT_MS = 10_000

function isUsableBaseUrl(baseURL: unknown): baseURL is string {
  return typeof baseURL === 'string' && baseURL.length > 0
}

export default async function globalSetup(config: FullConfig) {
  const project = config.projects[0]
  const baseURL = project?.use?.baseURL

  if (!isUsableBaseUrl(baseURL)) {
    return
  }

  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    try {
      await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: WARMUP_TIMEOUT_MS })
      await page.getByRole('region', { name: 'Left pane' }).waitFor({ timeout: WARMUP_TIMEOUT_MS })
    } catch {
      // Best-effort warmup only. Playwright's webServer readiness and the specs
      // themselves provide the real pass/fail signal.
    }
    await page.close()
  } finally {
    await browser.close()
  }
}
