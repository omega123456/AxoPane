import { joinLines, lintWithLocalRules } from './local-rule-lint'
import { EXPECTED_COUNT_ONLY_LINES } from './eslint-no-count-only-assertions.expected'

const RULE_ID = 'local/no-count-only-assertions'

function reportedLines(source: string) {
  const messages = lintWithLocalRules({ [RULE_ID]: 'error' }, source)
  return messages.map((message) => {
    expect(message.ruleId).toBe(RULE_ID)
    return message.line
  })
}

describe('no-count-only-assertions rule', () => {
  it('reports every count matcher given a non-zero count', () => {
    const source = joinLines(
      'expect(rows).toHaveLength(2)',
      'expect(locator).toHaveCount(3)',
      'expect(onOpen).toHaveBeenCalledTimes(2)',
      'expect(onOpen).toHaveBeenCalledOnce()',
      'expect(compute).toHaveReturnedTimes(4)',
      'expect(compute).toHaveReturnedOnce()',
      'expect(rows).toHaveLength()',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_COUNT_ONLY_LINES.nonZeroMatchers)
  })

  it('reports assertions on a length property with any matcher', () => {
    const source = joinLines(
      'expect(rows.length).toBe(2)',
      'expect(rows.length).toEqual(2)',
      'expect(rows.length).toBeGreaterThan(0)',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_COUNT_ONLY_LINES.lengthPropertyAssertions)
  })

  it('allows exact zero counts because they state the full value', () => {
    const source = joinLines(
      'expect(rows).toHaveLength(0)',
      'expect(locator).toHaveCount(0)',
      'expect(onOpen).toHaveBeenCalledTimes(0)',
      'expect(compute).toHaveReturnedTimes(0)',
      'expect(rows.length).toBe(0)',
      'expect(rows.length).toStrictEqual(0)',
    )

    expect(reportedLines(source)).toEqual([])
  })

  it('reports negated zero counts because they only prove non-emptiness', () => {
    const source = joinLines('expect(rows).not.toHaveLength(0)', 'expect(rows.length).not.toBe(0)')

    expect(reportedLines(source)).toEqual(EXPECTED_COUNT_ONLY_LINES.negatedZeroCounts)
  })

  it('follows modifiers and expect variants to the asserted subject', () => {
    const source = joinLines(
      'async function check() {',
      '  await expect(load()).resolves.toHaveLength(2)',
      '  expect.soft(rows).toHaveLength(2)',
      '  await expect.poll(() => rows).toHaveLength(2)',
      '}',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_COUNT_ONLY_LINES.modifiersAndVariants)
  })

  it('ignores full-value assertions and calls that are not expect chains', () => {
    const source = joinLines(
      'expect(rows).toEqual(["a", "b"])',
      'expect(entry.size).toBe(3)',
      'expect(rows["length"]).toBe(2)',
      'expect().toBe(2)',
      'rows.toHaveLength(2)',
      'wrapper.expect(rows).toHaveLength(2)',
      'expect(rows)[matcher](2)',
      'run(rows)',
    )

    expect(reportedLines(source)).toEqual([])
  })

  it('ignores expect chains that hang off this', () => {
    const source = joinLines(
      'class Checker {',
      '  expect(value: unknown) { return { toHaveLength: (count: number) => count } }',
      '  check() { this.expect([]).toHaveLength(2) }',
      '}',
    )

    expect(reportedLines(source)).toEqual([])
  })
})
