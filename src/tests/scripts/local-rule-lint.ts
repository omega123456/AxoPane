import { Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { localRulesPlugin } from '../../../scripts/eslint-local-rules.mjs'

const VIRTUAL_FILE_NAME = 'local-rule-fixture.ts'
const LINE_SEPARATOR = '\n'

export function joinLines(...sourceLines: string[]) {
  return sourceLines.join(LINE_SEPARATOR)
}

export function lintWithLocalRules(rules: Linter.RulesRecord, source: string) {
  const config: Linter.Config[] = [
    {
      files: ['**/*.ts'],
      plugins: { local: localRulesPlugin },
      languageOptions: { parser: tseslint.parser },
      rules: rules,
    },
  ]
  const linter = new Linter({ configType: 'flat' })
  return linter.verify(source, config, { filename: VIRTUAL_FILE_NAME })
}
