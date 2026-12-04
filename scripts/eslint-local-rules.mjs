import { namedConditionsRule } from './eslint-named-conditions.mjs'
import { noCountOnlyAssertionsRule } from './eslint-no-count-only-assertions.mjs'
import { testFunctionLengthRule } from './eslint-test-function-length.mjs'

export const localRulesPlugin = {
  rules: {
    'named-conditions': namedConditionsRule,
    'no-count-only-assertions': noCountOnlyAssertionsRule,
    'test-function-length': testFunctionLengthRule,
  },
}
