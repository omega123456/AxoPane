import { chromium, type FullConfig, type Page } from '@playwright/test'

const WARMUP_TIMEOUT_MS = 10_000

function isUsableBaseUrl(baseURL: unknown): baseURL is string {
  return typeof baseURL === 'string' && baseURL.length > 0
}

async function warmUpPage(page: Page, baseURL: string) {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded', timeout: WARMUP_TIMEOUT_MS })
  await page.getByRole('region', { name: 'Left pane' }).waitFor({ timeout: WARMUP_TIMEOUT_MS })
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
    await warmUpPage(page, baseURL).catch(() => undefined)
    await page.close()
  } finally {
    await browser.close()
  }
}
