const RULE_MESSAGE_ID = 'assertTheFullValue'
const RULE_MESSAGE =
  'Assert the full value instead of only its length or call count; move expected data to a fixture file'
const EXPECT_FUNCTION_NAME = 'expect'
const NEGATION_MODIFIER = 'not'
const LENGTH_PROPERTY = 'length'
const EMPTY_COUNT = 0
const COUNT_MATCHER_NAMES = new Set([
  'toHaveLength',
  'toHaveCount',
  'toHaveBeenCalledTimes',
  'toHaveBeenCalledOnce',
  'toHaveReturnedTimes',
  'toHaveReturnedOnce',
])
const EXACT_MATCHER_NAMES = new Set([
  'toHaveLength',
  'toHaveCount',
  'toHaveBeenCalledTimes',
  'toHaveReturnedTimes',
  'toBe',
  'toEqual',
  'toStrictEqual',
])

function isNamedMember(node) {
  return node.type === 'MemberExpression' && !node.computed
}

function isExpectReference(callee) {
  if (callee.type === 'Identifier') {
    return callee.name === EXPECT_FUNCTION_NAME
  }
  if (isNamedMember(callee)) {
    return isExpectReference(callee.object)
  }
  return false
}

function isExpectCall(node) {
  return node.type === 'CallExpression' && isExpectReference(node.callee)
}

function modifierChainOf(matcherCallee) {
  const modifierNames = []
  let receiver = matcherCallee.object
  while (isNamedMember(receiver)) {
    modifierNames.push(receiver.property.name)
    receiver = receiver.object
  }
  return { modifierNames, receiver }
}

function describeAssertion(call) {
  if (!isNamedMember(call.callee)) {
    return null
  }
  const modifierChain = modifierChainOf(call.callee)
  if (!isExpectCall(modifierChain.receiver)) {
    return null
  }
  return {
    matcherName: call.callee.property.name,
    negated: modifierChain.modifierNames.includes(NEGATION_MODIFIER),
    subject: modifierChain.receiver.arguments[0],
    expected: call.arguments[0],
  }
}

function isLengthProperty(subject) {
  if (!subject) {
    return false
  }
  return isNamedMember(subject) && subject.property.name === LENGTH_PROPERTY
}

function isCountOnlyAssertion(assertion) {
  if (COUNT_MATCHER_NAMES.has(assertion.matcherName)) {
    return true
  }
  return isLengthProperty(assertion.subject)
}

function isZeroLiteral(node) {
  if (!node) {
    return false
  }
  return node.type === 'Literal' && node.value === EMPTY_COUNT
}

function isEmptinessAssertion(assertion) {
  if (assertion.negated) {
    return false
  }
  if (!EXACT_MATCHER_NAMES.has(assertion.matcherName)) {
    return false
  }
  return isZeroLiteral(assertion.expected)
}

function checkAssertion(context, call) {
  const assertion = describeAssertion(call)
  if (!assertion) {
    return
  }
  if (!isCountOnlyAssertion(assertion)) {
    return
  }
  if (isEmptinessAssertion(assertion)) {
    return
  }
  context.report({ node: call, messageId: RULE_MESSAGE_ID })
}

export const noCountOnlyAssertionsRule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Forbid assertions that check only a length or call count instead of the full value',
    },
    schema: [],
    messages: { [RULE_MESSAGE_ID]: RULE_MESSAGE },
  },
  create(context) {
    return {
      CallExpression: (call) => checkAssertion(context, call),
    }
  },
}
