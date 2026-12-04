const RULE_MESSAGE_ID = 'splitTheFunction'
const RULE_MESSAGE =
  'This function has {{lineCount}} lines (maximum {{maximum}}); split it into named helpers or separate tests'
const DEFAULT_MAXIMUM_LINES = 60
const DESCRIBE_NAME = 'describe'
const FUNCTION_NODE_SELECTOR = 'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression'

function isBlank(text) {
  return text.trim() === ''
}

function textBeforeComment(lineText, comment, lineNumber) {
  const startsOnThisLine = comment.loc.start.line === lineNumber
  return startsOnThisLine ? lineText.slice(0, comment.loc.start.column) : ''
}

function textAfterComment(lineText, comment, lineNumber) {
  const endsOnThisLine = comment.loc.end.line === lineNumber
  return endsOnThisLine ? lineText.slice(comment.loc.end.column) : ''
}

function lineNumbersSpannedBy(node) {
  const firstLineNumber = node.loc.start.line
  const spannedLineCount = node.loc.end.line - firstLineNumber + 1
  return Array.from({ length: spannedLineCount }, (_unused, offset) => firstLineNumber + offset)
}

function calleeNames(callee) {
  if (callee.type === 'Identifier') {
    return [callee.name]
  }
  if (callee.type === 'CallExpression') {
    return calleeNames(callee.callee)
  }
  if (callee.type === 'MemberExpression') {
    return [...calleeNames(callee.object), callee.property.name]
  }
  return []
}

function isDescribeCallback(functionNode) {
  const parent = functionNode.parent
  if (parent.type !== 'CallExpression') {
    return false
  }
  if (!parent.arguments.includes(functionNode)) {
    return false
  }
  return calleeNames(parent.callee).includes(DESCRIBE_NAME)
}

class CodeLineCounter {
  constructor(sourceCode) {
    this.lines = sourceCode.lines
    this.commentOnlyLineNumbers = new Set()
    for (const comment of sourceCode.getAllComments()) {
      this.recordCommentOnlyLines(comment)
    }
  }

  recordCommentOnlyLines(comment) {
    for (const lineNumber of lineNumbersSpannedBy(comment)) {
      this.recordLineIfOnlyComment(comment, lineNumber)
    }
  }

  recordLineIfOnlyComment(comment, lineNumber) {
    const lineText = this.lineText(lineNumber)
    const hasCodeBefore = !isBlank(textBeforeComment(lineText, comment, lineNumber))
    const hasCodeAfter = !isBlank(textAfterComment(lineText, comment, lineNumber))
    if (hasCodeBefore || hasCodeAfter) {
      return
    }
    this.commentOnlyLineNumbers.add(lineNumber)
  }

  isCodeLine(lineNumber) {
    if (this.commentOnlyLineNumbers.has(lineNumber)) {
      return false
    }
    return !isBlank(this.lineText(lineNumber))
  }

  lineText(lineNumber) {
    return this.lines[lineNumber - 1]
  }

  countCodeLines(node) {
    const codeLineNumbers = lineNumbersSpannedBy(node).filter((lineNumber) =>
      this.isCodeLine(lineNumber),
    )
    return codeLineNumbers.length
  }
}

class FunctionLengthChecker {
  constructor(context) {
    this.context = context
    this.maximum = context.options[0].max
    this.lineCounter = new CodeLineCounter(context.sourceCode)
  }

  check(functionNode) {
    if (isDescribeCallback(functionNode)) {
      return
    }
    const lineCount = this.lineCounter.countCodeLines(functionNode)
    if (lineCount <= this.maximum) {
      return
    }
    this.context.report({
      node: functionNode,
      messageId: RULE_MESSAGE_ID,
      data: { lineCount: lineCount, maximum: this.maximum },
    })
  }
}

export const testFunctionLengthRule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Limit test bodies, hooks and helpers to a maximum line count while exempting describe callbacks',
    },
    schema: [
      {
        type: 'object',
        properties: { max: { type: 'integer', minimum: 1 } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ max: DEFAULT_MAXIMUM_LINES }],
    messages: { [RULE_MESSAGE_ID]: RULE_MESSAGE },
  },
  create(context) {
    const checker = new FunctionLengthChecker(context)
    return {
      [FUNCTION_NODE_SELECTOR]: (functionNode) => checker.check(functionNode),
    }
  },
}
