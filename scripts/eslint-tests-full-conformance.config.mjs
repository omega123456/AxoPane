import baseConfig, { TEST_CONFORMANCE_RULE_SCOPES, TEST_FILES } from '../eslint.config.js'

function appliedToEveryTestFile(ruleScope) {
  return { ...ruleScope, files: TEST_FILES }
}

export default [...baseConfig, ...TEST_CONFORMANCE_RULE_SCOPES.map(appliedToEveryTestFile)]
