import { screen, waitFor, within } from '@testing-library/react'

export const LEFT_PANE_LABEL = 'Left pane'
export const RIGHT_PANE_LABEL = 'Right pane'

export function getRowInPane(paneLabel: string, text: string) {
  const pane = screen.getByLabelText(paneLabel)
  return within(pane)
    .getAllByRole('row')
    .find((row) => row.textContent?.includes(text))
}

export function requireRowInPane(paneLabel: string, text: string) {
  const row = getRowInPane(paneLabel, text)
  if (!row) {
    throw new Error(`No row containing "${text}" in ${paneLabel}`)
  }
  return row
}

export async function waitForRowInPane(paneLabel: string, text: string) {
  await waitFor(() => {
    expect(getRowInPane(paneLabel, text)).toBeTruthy()
  })
}
