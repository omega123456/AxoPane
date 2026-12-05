import { joinLines, lintWithLocalRules } from './local-rule-lint'
import { EXPECTED_FUNCTION_LENGTH_LINES } from './eslint-test-function-length.expected'

const RULE_ID = 'local/test-function-length'
const SHORT_LIMIT = 3
const DEFAULT_LIMIT = 60
const FUNCTION_WRAPPER_LINES = 2

function lintWithLimit(source: string, maximum: number) {
  return lintWithLocalRules({ [RULE_ID]: ['error', { max: maximum }] }, source)
}

function reportedLines(source: string) {
  return lintWithLimit(source, SHORT_LIMIT).map((message) => {
    expect(message.ruleId).toBe(RULE_ID)
    return message.line
  })
}

function functionWithStatements(statementCount: number) {
  const statements = Array.from({ length: statementCount }, () => '  step()')
  return joinLines('function helper() {', ...statements, '}')
}

describe('test-function-length rule', () => {
  it('reports test bodies, hooks and helpers over the limit', () => {
    const source = joinLines(
      'it("opens", () => {',
      '  open()',
      '  close()',
      '})',
      'beforeEach(function () {',
      '  reset()',
      '  seed()',
      '})',
      'function seedRows() {',
      '  first()',
      '  second()',
      '}',
      'test("fits", () => {',
      '  open()',
      '})',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_FUNCTION_LENGTH_LINES.overLimitDeclarations)
  })

  it('exempts describe callbacks but still checks the tests inside them', () => {
    const source = joinLines(
      'describe("suite", () => {',
      '  it("long", () => {',
      '    open()',
      '    close()',
      '  })',
      '})',
      'describe.each([1, 2])("table %s", () => {',
      '  first()',
      '  second()',
      '})',
      'test.describe.serial("playwright suite", () => {',
      '  first()',
      '  second()',
      '})',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_FUNCTION_LENGTH_LINES.nestedInsideDescribe)
  })

  it('counts functions that are called directly or passed to other callees', () => {
    const source = joinLines(
      '(function () {',
      '  first()',
      '  second()',
      '})();',
      ';(runner || describe)("suite", () => {',
      '  first()',
      '  second()',
      '})',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_FUNCTION_LENGTH_LINES.directOrNonDescribeCallees)
  })

  it('skips blank and comment-only lines but counts code next to comments', () => {
    const source = joinLines(
      'function commented() {',
      '',
      '  // narration',
      '  /* first line',
      '     second line */',
      '  step()',
      '}',
      'function mixed() {',
      '  step() // trailing',
      '  /* leading */ step()',
      '}',
    )

    expect(reportedLines(source)).toEqual(EXPECTED_FUNCTION_LENGTH_LINES.mixedCommentAndCode)
  })

  it('names the line count and the limit in the message', () => {
    const [message] = lintWithLimit(functionWithStatements(SHORT_LIMIT), SHORT_LIMIT)

    expect(message.message).toBe(
      'This function has 5 lines (maximum 3); split it into named helpers or separate tests',
    )
  })

  it('defaults to a 60 line limit', () => {
    const fittingStatementCount = DEFAULT_LIMIT - FUNCTION_WRAPPER_LINES
    const fitting = functionWithStatements(fittingStatementCount)
    const overflowing = functionWithStatements(fittingStatementCount + 1)

    expect(lintWithLocalRules({ [RULE_ID]: 'error' }, fitting)).toEqual([])
    expect(
      lintWithLocalRules({ [RULE_ID]: 'error' }, overflowing).map((message) => message.line),
    ).toEqual([1])
  })
})
